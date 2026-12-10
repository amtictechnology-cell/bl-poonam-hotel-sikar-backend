const express = require('express');
const driverController = require('../controllers/driver.controller');
const { authenticate } = require('../middlewares/auth.middleware');
const validateRequest = require('../middlewares/validate.middleware');
const {
  createDriverValidator,
  updateDriverValidator,
  driverIdParamValidator,
  listDriversValidator,
  recentDriversValidator,
} = require('../validators/driver.validator');

const router = express.Router();

router.use(authenticate);

router.post('/', createDriverValidator, validateRequest, driverController.createDriver);
router.get('/', listDriversValidator, validateRequest, driverController.getDrivers);
router.get('/next-serial', driverController.getNextSerialPreview);
router.get('/recent', recentDriversValidator, validateRequest, driverController.getRecentDrivers);
router.get('/:id', driverIdParamValidator, validateRequest, driverController.getDriverById);
router.put('/:id', updateDriverValidator, validateRequest, driverController.updateDriver);
router.delete('/:id', driverIdParamValidator, validateRequest, driverController.deleteDriver);

module.exports = router;
