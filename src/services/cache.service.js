const env = require('../config/env');
const { getRedisClient, isRedisAvailable } = require('../config/redis');
const cacheKeys = require('../utils/cacheKeys');

const get = async (key) => {
  if (!isRedisAvailable()) return null;
  try {
    const redis = getRedisClient();
    const raw = await redis.get(key);
    return raw ? JSON.parse(raw) : null;
  } catch (err) {
    console.warn(`[Cache] GET failed for ${key}: ${err.message}`);
    return null;
  }
};

const set = async (key, value, ttlSeconds = 60) => {
  if (!isRedisAvailable()) return false;
  try {
    const redis = getRedisClient();
    const payload = JSON.stringify(value);
    if (ttlSeconds > 0) {
      await redis.set(key, payload, 'EX', ttlSeconds);
    } else {
      await redis.set(key, payload);
    }
    return true;
  } catch (err) {
    console.warn(`[Cache] SET failed for ${key}: ${err.message}`);
    return false;
  }
};

const del = async (...keys) => {
  if (!isRedisAvailable() || keys.length === 0) return 0;
  try {
    const redis = getRedisClient();
    return await redis.del(...keys);
  } catch (err) {
    console.warn(`[Cache] DEL failed: ${err.message}`);
    return 0;
  }
};

const delByPattern = async (pattern) => {
  if (!isRedisAvailable()) return 0;
  try {
    const redis = getRedisClient();
    const prefix = env.redisKeyPrefix || '';
    const fullMatch = `${prefix}${pattern}`;
    let cursor = '0';
    let deletedCount = 0;

    do {
      const [nextCursor, foundKeys] = await redis.scan(cursor, 'MATCH', fullMatch, 'COUNT', 100);
      cursor = nextCursor;

      if (foundKeys && foundKeys.length > 0) {
        // Strip keyPrefix because ioredis automatically prepends keyPrefix on del()
        const unprefixedKeys = prefix
          ? foundKeys.map((k) => (k.startsWith(prefix) ? k.slice(prefix.length) : k))
          : foundKeys;

        deletedCount += await redis.del(...unprefixedKeys);
      }
    } while (cursor !== '0');

    return deletedCount;
  } catch (err) {
    console.warn(`[Cache] Pattern DEL failed for ${pattern}: ${err.message}`);
    return 0;
  }
};

const invalidateDriverCaches = async (driverId = null) => {
  const tasks = [
    delByPattern(cacheKeys.driversListPattern()),
    delByPattern(cacheKeys.driverRecentPattern()),
    delByPattern(cacheKeys.dashboardStatsPattern()),
  ];

  if (driverId) {
    tasks.push(del(cacheKeys.driverProfile(String(driverId))));
  } else {
    tasks.push(delByPattern(cacheKeys.driverProfilePattern()));
  }

  await Promise.allSettled(tasks);
};

const invalidateEntryCaches = async (driverId = null) => {
  const tasks = [
    delByPattern(cacheKeys.driverEntriesPattern()),
    delByPattern(cacheKeys.driverRecentPattern()),
    delByPattern(cacheKeys.dashboardStatsPattern()),
  ];

  if (driverId) {
    tasks.push(del(cacheKeys.driverProfile(String(driverId))));
  } else {
    tasks.push(delByPattern(cacheKeys.driverProfilePattern()));
  }

  await Promise.allSettled(tasks);
};

module.exports = {
  get,
  set,
  del,
  delByPattern,
  invalidateDriverCaches,
  invalidateEntryCaches,
};
