const express = require('express');
const reportController = require('../controllers/report.controller');
const { authenticate } = require('../middlewares/auth.middleware');
const validateRequest = require('../middlewares/validate.middleware');
const { reportQueryValidator } = require('../validators/report.validator');

const router = express.Router();

router.use(authenticate);

router.get('/driver', reportQueryValidator, validateRequest, reportController.getDriverReport);
router.get('/branch', reportQueryValidator, validateRequest, reportController.getBranchReport);
router.get('/entries', reportQueryValidator, validateRequest, reportController.getEntriesReport);

module.exports = router;
