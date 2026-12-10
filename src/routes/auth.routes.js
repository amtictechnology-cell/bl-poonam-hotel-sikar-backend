const express = require('express');
const authController = require('../controllers/auth.controller');
const { authenticate } = require('../middlewares/auth.middleware');
const { authLimiter } = require('../middlewares/rateLimiter.middleware');
const validateRequest = require('../middlewares/validate.middleware');
const { loginValidator } = require('../validators/auth.validator');

const router = express.Router();

router.post('/login', authLimiter, loginValidator, validateRequest, authController.login);
router.get('/me', authenticate, authController.getMe);
router.post('/logout', authenticate, authController.logout);

module.exports = router;
