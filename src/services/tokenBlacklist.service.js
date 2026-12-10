const { getRedisClient, isRedisAvailable } = require('../config/redis');
const cacheKeys = require('../utils/cacheKeys');

// Bounded local fallback when Redis is unavailable
const memoryBlacklist = new Map();

const cleanupExpiredLocalTokens = () => {
  const now = Date.now();
  for (const [jti, expMs] of memoryBlacklist.entries()) {
    if (expMs <= now) {
      memoryBlacklist.delete(jti);
    }
  }
};

const revokeToken = async (jti, expUnixSeconds) => {
  if (!jti) return;
  const nowSeconds = Math.floor(Date.now() / 1000);
  const ttlSeconds = Math.max((expUnixSeconds || nowSeconds + 3600) - nowSeconds, 1);

  memoryBlacklist.set(jti, Date.now() + ttlSeconds * 1000);
  if (memoryBlacklist.size > 5000) {
    cleanupExpiredLocalTokens();
  }

  if (isRedisAvailable()) {
    try {
      const redis = getRedisClient();
      await redis.set(cacheKeys.blacklistToken(jti), '1', 'EX', ttlSeconds);
    } catch (err) {
      console.warn(`[TokenBlacklist] Redis revoke failed: ${err.message}`);
    }
  }
};

const isTokenRevoked = async (jti) => {
  if (!jti) return false;

  const localExp = memoryBlacklist.get(jti);
  if (localExp) {
    if (localExp > Date.now()) return true;
    memoryBlacklist.delete(jti);
  }

  if (isRedisAvailable()) {
    try {
      const redis = getRedisClient();
      const val = await redis.get(cacheKeys.blacklistToken(jti));
      return val === '1';
    } catch (err) {
      console.warn(`[TokenBlacklist] Redis check failed: ${err.message}`);
    }
  }

  return false;
};

module.exports = {
  revokeToken,
  isTokenRevoked,
};
