const env = require('../config/env');
const { getRedisClient, isRedisAvailable } = require('../config/redis');
const cacheKeys = require('../utils/cacheKeys');

// Bounded in-memory TTL fallback cache when Redis is unavailable
const MAX_LOCAL_CACHE_KEYS = 2000;
const localMemoryCache = new Map();

const patternToRegExp = (pattern) => {
  const escaped = String(pattern)
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`);
};

const getLocal = (key) => {
  const entry = localMemoryCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt > 0 && entry.expiresAt <= Date.now()) {
    localMemoryCache.delete(key);
    return null;
  }
  return entry.value;
};

const setLocal = (key, value, ttlSeconds) => {
  if (localMemoryCache.size >= MAX_LOCAL_CACHE_KEYS) {
    const now = Date.now();
    for (const [k, entry] of localMemoryCache.entries()) {
      if (entry.expiresAt > 0 && entry.expiresAt <= now) {
        localMemoryCache.delete(k);
      }
    }
    if (localMemoryCache.size >= MAX_LOCAL_CACHE_KEYS) {
      const oldestKey = localMemoryCache.keys().next().value;
      if (oldestKey !== undefined) {
        localMemoryCache.delete(oldestKey);
      }
    }
  }

  localMemoryCache.set(key, {
    value,
    expiresAt: ttlSeconds > 0 ? Date.now() + ttlSeconds * 1000 : 0,
  });
};

const get = async (key) => {
  if (isRedisAvailable()) {
    try {
      const redis = getRedisClient();
      const raw = await redis.get(key);
      return raw ? JSON.parse(raw) : null;
    } catch (err) {
      console.warn(`[Cache] GET failed for ${key}: ${err.message}`);
    }
  }
  return getLocal(key);
};

const set = async (key, value, ttlSeconds = 60) => {
  setLocal(key, value, ttlSeconds);

  if (!isRedisAvailable()) return true;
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
  if (keys.length === 0) return 0;
  let localDeleted = 0;
  for (const key of keys) {
    if (localMemoryCache.delete(key)) {
      localDeleted += 1;
    }
  }

  if (!isRedisAvailable()) return localDeleted;
  try {
    const redis = getRedisClient();
    return await redis.del(...keys);
  } catch (err) {
    console.warn(`[Cache] DEL failed: ${err.message}`);
    return localDeleted;
  }
};

const delByPattern = async (pattern) => {
  const regex = patternToRegExp(pattern);
  let localDeleted = 0;
  for (const key of localMemoryCache.keys()) {
    if (regex.test(key)) {
      localMemoryCache.delete(key);
      localDeleted += 1;
    }
  }

  if (!isRedisAvailable()) return localDeleted;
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
    return localDeleted;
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
