const mongoose = require('mongoose');
const env = require('./env');

const connectDB = async () => {
  if (!env.mongoUri) {
    throw new Error('MONGO_URI is missing in .env file.');
  }

  if (env.mongoUri.includes('<db_username>') || env.mongoUri.includes('<db_password>')) {
    throw new Error(
      'MONGO_URI still contains <db_username> or <db_password> placeholders. Update .env with your MongoDB Atlas credentials.'
    );
  }

  mongoose.set('strictQuery', true);

  const conn = await mongoose.connect(env.mongoUri, {
    dbName: env.mongoDbName,
    maxPoolSize: env.mongoMaxPoolSize,
    minPoolSize: env.mongoMinPoolSize,
    serverSelectionTimeoutMS: 10000,
    socketTimeoutMS: 45000,
  });

  console.log(`[MongoDB] Connected: ${conn.connection.host} (db: ${conn.connection.name})`);

  mongoose.connection.on('error', (err) => {
    console.error('[MongoDB] Connection error:', err.message);
  });

  mongoose.connection.on('disconnected', () => {
    console.warn('[MongoDB] Disconnected.');
  });

  return conn;
};

module.exports = connectDB;
