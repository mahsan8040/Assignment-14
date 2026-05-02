const express = require('express');
const mongoose = require('mongoose');
const dotenv = require('dotenv');
const productRoutes = require('./routes/productRoutes');
const authRoutes = require('./routes/authRoutes');
const userRoutes = require('./routes/userRoutes');
const seedProducts = require('./seed');

dotenv.config();

const app = express();

// Track MongoDB connection state so routes can return 503 when unavailable
let isMongoConnected = false;
let seeded = false;

app.use(express.json());
app.use('/auth', authRoutes);
app.use('/api/products', productRoutes);
app.use('/api/users', userRoutes);

app.get('/', (req, res) => {
  res.status(200).json({ message: 'Product API is running' });
});

app.get('/health', (req, res) => {
  if (isMongoConnected) {
    return res.status(200).json({ status: 'ok', mongo: 'connected' });
  }
  return res.status(503).json({ status: 'degraded', mongo: 'disconnected' });
});

const PORT = process.env.PORT || 5000;
const MONGO_URI = process.env.MONGO_URI;

if (!MONGO_URI) {
  console.error('MONGO_URI is missing in .env — MongoDB connection will not be attempted');
}

// Exponential backoff retry for MongoDB connection.
// Delays: 5s, 10s, 20s, 40s … capped at 5 minutes.
const connectWithRetry = (attempt = 1) => {
  if (!MONGO_URI) return;

  const MAX_DELAY_MS = 5 * 60 * 1000; // 5 minutes
  const BASE_DELAY_MS = 5000;          // 5 seconds

  console.log(`MongoDB connection attempt ${attempt}…`);

  mongoose
    .connect(MONGO_URI, { serverSelectionTimeoutMS: 5000 })
    .then(() => {
      isMongoConnected = true;
      console.log('MongoDB connected');

      // Seed only once across retries
      if (!seeded) {
        seeded = true;
        seedProducts();
      }
    })
    .catch((error) => {
      isMongoConnected = false;
      const delay = Math.min(BASE_DELAY_MS * Math.pow(2, attempt - 1), MAX_DELAY_MS);
      console.error(
        `MongoDB connection failed (attempt ${attempt}): ${error.message}. Retrying in ${delay / 1000}s…`
      );
      setTimeout(() => connectWithRetry(attempt + 1), delay);
    });
};

// Handle disconnection events and re-trigger retry loop
mongoose.connection.on('disconnected', () => {
  if (isMongoConnected) {
    isMongoConnected = false;
    console.warn('MongoDB disconnected — starting reconnect loop…');
    connectWithRetry();
  }
});

// Start the server immediately — MongoDB connection happens in the background
const server = app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
  connectWithRetry();
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use`);
  } else {
    console.error('Server failed to start:', error.message);
  }
  process.exit(1);
});
