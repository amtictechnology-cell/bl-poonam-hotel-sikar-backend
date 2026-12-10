const crypto = require('crypto');

const hashQuery = (params) => {
  const sorted = Object.keys(params || {})
    .sort()
    .reduce((acc, key) => {
      if (params[key] !== undefined && params[key] !== null && params[key] !== '') {
        acc[key] = params[key];
      }
      return acc;
    }, {});
  return crypto.createHash('sha1').update(JSON.stringify(sorted)).digest('hex').slice(0, 16);
};

module.exports = {
  branchesList: () => 'branches:all',
  driversList: (query) => `drivers:list:${hashQuery(query)}`,
  driversListPattern: () => 'drivers:list:*',
  driverRecent: (minutes) => `drivers:recent:${minutes}`,
  driverRecentPattern: () => 'drivers:recent:*',
  driverProfile: (driverId) => `driver:profile:${driverId}`,
  driverProfilePattern: () => 'driver:profile:*',
  driverEntries: (scopeKey, query) => `entries:${scopeKey}:${hashQuery(query)}`,
  driverEntriesPattern: () => 'entries:*',
  dashboardStats: (role, branchScope, query) =>
    `dashboard:stats:${role}:${branchScope}:${hashQuery(query)}`,
  dashboardStatsPattern: () => 'dashboard:stats:*',
  blacklistToken: (jti) => `auth:blacklist:${jti}`,
};
