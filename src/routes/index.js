const express = require('express');
const mongoose = require('mongoose');
const { isRedisAvailable } = require('../config/redis');
const { HOTEL_NAME } = require('../constants/hotel');
const ApiResponse = require('../utils/ApiResponse');

const authRoutes = require('./auth.routes');
const branchRoutes = require('./branch.routes');
const driverRoutes = require('./driver.routes');
const driverEntryRoutes = require('./driverEntry.routes');
const dashboardRoutes = require('./dashboard.routes');
const reportRoutes = require('./report.routes');
const staffLoginRoutes = require('./staffLogin.routes');
const driverAppRoutes = require('./driverApp.routes');
const uiThemeRoutes = require('./uiTheme.routes');

const router = express.Router();

router.get('/health', (req, res) => {
  const mongoConnected = mongoose.connection.readyState === 1;
  return ApiResponse.send(res, mongoConnected ? 200 : 503, `${HOTEL_NAME} POS API Health`, {
    status: mongoConnected ? 'UP' : 'DEGRADED',
    mongodb: mongoConnected ? 'connected' : 'disconnected',
    redis: isRedisAvailable() ? 'connected' : 'fallback_mongodb',
    serverTime: new Date().toISOString(),
  });
});

router.use('/auth', authRoutes);
router.use('/branches', branchRoutes);
router.use('/drivers', driverRoutes);
router.use('/driver-entries', driverEntryRoutes);
router.use('/dashboard', dashboardRoutes);
router.use('/reports', reportRoutes);
router.use('/staff-logins', staffLoginRoutes);
router.use('/driver-app', driverAppRoutes);
router.use('/ui-theme', uiThemeRoutes);

module.exports = router;
