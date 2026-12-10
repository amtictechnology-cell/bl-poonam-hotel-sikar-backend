const Redis = require('ioredis');
const env = require('./env');

let redisClient = null;
let redisAvailable = false;
let lastErrorLoggedAt = 0;

const initRedis = () => {
  if (!env.redisEnabled) {
    console.log('[Redis] Disabled via REDIS_ENABLED=false. Running in MongoDB-only mode.');
    return null;
  }

  try {
    redisClient = new Redis(env.redisUrl, {
      keyPrefix: env.redisKeyPrefix,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: 3000,
      lazyConnect: true,
      retryStrategy: (times) => {
        // Exponential backoff capped at 30 seconds so Redis reconnects if brought online later
        return Math.min(times * 1000, 30000);
      },
    });

    redisClient.on('ready', () => {
      redisAvailable = true;
      console.log('[Redis] Connected and ready.');
    });

    redisClient.on('end', () => {
      redisAvailable = false;
    });

    redisClient.on('close', () => {
      redisAvailable = false;
    });

    redisClient.on('error', (err) => {
      redisAvailable = false;
      const now = Date.now();
      if (now - lastErrorLoggedAt > 15000) {
        lastErrorLoggedAt = now;
        console.warn(`[Redis] Unavailable (${err.message}). Continuing with MongoDB fallback.`);
      }
    });

    redisClient.connect().catch(() => {
      redisAvailable = false;
    });
  } catch (err) {
    redisAvailable = false;
    console.warn(`[Redis] Initialization failed (${err.message}). Continuing with MongoDB fallback.`);
  }

  return redisClient;
};

const getRedisClient = () => redisClient;
const isRedisAvailable = () => Boolean(redisClient && redisAvailable && redisClient.status === 'ready');

const closeRedis = async () => {
  if (redisClient) {
    try {
      await redisClient.quit();
    } catch {
      redisClient.disconnect();
    }
  }
};

module.exports = {
  initRedis,
  getRedisClient,
  isRedisAvailable,
  closeRedis,
};
