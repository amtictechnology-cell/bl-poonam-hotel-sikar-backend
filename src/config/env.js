const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const DEFAULT_CORS_ORIGINS = [
  'https://blpoonmhotelandrestorent.netlify.app',
  'https://blpoonamhotelsikar.duckdns.org',
  'http://localhost:4200',
  'http://127.0.0.1:4200',
];

const parseOrigins = (raw) => {
  if (raw && raw.trim() === '*') return ['*'];
  const configured = raw
    ? raw
        .split(',')
        .map((origin) => origin.trim().replace(/\/+$/, ''))
        .filter(Boolean)
    : [];
  return Array.from(new Set([...DEFAULT_CORS_ORIGINS, ...configured]));
};

const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT || '5000', 10),
  hotelTimezone: process.env.HOTEL_TIMEZONE || 'Asia/Kolkata',

  mongoUri: process.env.MONGO_URI || '',
  mongoDbName: process.env.MONGO_DB_NAME || 'bl_poonam_hotel',
  mongoMaxPoolSize: parseInt(process.env.MONGO_MAX_POOL_SIZE || '20', 10),
  mongoMinPoolSize: parseInt(process.env.MONGO_MIN_POOL_SIZE || '5', 10),

  jwtSecret: process.env.JWT_SECRET || 'bl_poonam_hotel_dev_fallback_secret_change_me',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '12h',

  authOtpMode: (process.env.AUTH_OTP_MODE || 'dynamic').toLowerCase(),
  authStaticOtp: process.env.AUTH_STATIC_OTP || '123456',
  otpExpiryMinutes: parseInt(process.env.OTP_EXPIRY_MINUTES || '5', 10),
  otpMaxAttempts: parseInt(process.env.OTP_MAX_ATTEMPTS || '5', 10),
  exposeDevOtp:
    process.env.EXPOSE_DEV_OTP !== undefined
      ? process.env.EXPOSE_DEV_OTP === 'true'
      : (process.env.NODE_ENV || 'development') !== 'production',

  redisEnabled: process.env.REDIS_ENABLED !== 'false',
  redisUrl: process.env.REDIS_URL || 'redis://127.0.0.1:6379',
  redisKeyPrefix: process.env.REDIS_KEY_PREFIX || 'blpoonam:',

  cacheTtl: {
    drivers: parseInt(process.env.CACHE_TTL_DRIVERS || '60', 10),
    driverProfile: parseInt(process.env.CACHE_TTL_DRIVER_PROFILE || '60', 10),
    recentDrivers: parseInt(process.env.CACHE_TTL_RECENT_DRIVERS || '30', 10),
    dashboard: parseInt(process.env.CACHE_TTL_DASHBOARD || '45', 10),
    branches: parseInt(process.env.CACHE_TTL_BRANCHES || '300', 10),
  },

  corsOrigins: parseOrigins(process.env.CORS_ORIGINS),
};

module.exports = env;
