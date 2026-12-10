const http = require('http');
const mongoose = require('mongoose');
const env = require('./config/env');
const connectDB = require('./config/db');
const { initRedis, closeRedis } = require('./config/redis');
const { ensureInitialSeed } = require('./seeders/seedInitialData');
const { initSocket } = require('./services/socket.service');
const app = require('./app');

let server = null;

const startServer = async () => {
  try {
    await connectDB();

    // Seed branches, default Owner/Staff accounts, and sync global serial counters
    const seedSummary = await ensureInitialSeed();
    console.log(
      `[Bootstrap] Branches ready (${seedSummary.branches.map((b) => b.name).join(', ')}), global counters synced.`
    );

    // Initialize Redis (non-blocking; gracefully falls back to MongoDB if Redis is unavailable)
    initRedis();

    // Create HTTP server & bind Socket.IO
    server = http.createServer(app);
    initSocket(server);

    server.listen(env.port, () => {
      console.log(
        `[Server] BL Poonam Hotel POS Backend running on port ${env.port} (${env.nodeEnv})`
      );
    });
  } catch (error) {
    console.error('[Server] Startup failed:', error.message);
    process.exit(1);
  }
};

const gracefulShutdown = async (signal) => {
  console.log(`\n[Server] Received ${signal}. Shutting down gracefully...`);
  try {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await closeRedis();
    await mongoose.connection.close();
    console.log('[Server] Cleanup complete. Exiting.');
    process.exit(0);
  } catch (err) {
    console.error('[Server] Error during shutdown:', err.message);
    process.exit(1);
  }
};

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

startServer();
