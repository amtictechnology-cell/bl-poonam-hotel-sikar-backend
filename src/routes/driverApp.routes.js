const express = require('express');
const driverAppController = require('../controllers/driverApp.controller');
const { authenticateDriver } = require('../middlewares/driverAuth.middleware');
const { authLimiter } = require('../middlewares/rateLimiter.middleware');
const validateRequest = require('../middlewares/validate.middleware');
const {
  driverLoginValidator,
  driverOverviewValidator,
} = require('../validators/driverApp.validator');

const router = express.Router();

router.post(
  '/login',
  authLimiter,
  driverLoginValidator,
  validateRequest,
  driverAppController.loginDriver
);

router.use(authenticateDriver);

router.get('/me', driverAppController.getDriverMe);
router.post('/logout', driverAppController.logoutDriver);
router.get(
  '/overview',
  driverOverviewValidator,
  validateRequest,
  driverAppController.getDriverOverview
);

module.exports = router;
