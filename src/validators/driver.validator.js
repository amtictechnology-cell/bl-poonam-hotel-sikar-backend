const { body, param, query } = require('express-validator');

const createDriverValidator = [
  body('name')
    .trim()
    .notEmpty()
    .withMessage('Driver name is required.')
    .isLength({ min: 2, max: 100 })
    .withMessage('Driver name must be between 2 and 100 characters.'),

  body('mobile')
    .trim()
    .notEmpty()
    .withMessage('Driver mobile number is required.')
    .matches(/^\d{10}$/)
    .withMessage('Driver mobile number must be exactly 10 digits (numeric only).'),

  body('carNumber')
    .optional({ nullable: true })
    .trim()
    .customSanitizer((val) => (val ? String(val).trim().toUpperCase() : ''))
    .isLength({ max: 25 })
    .withMessage('Car number cannot exceed 25 characters.'),

  body('idempotencyKey')
    .optional({ nullable: true, checkFalsy: true })
    .trim()
    .isLength({ max: 100 })
    .withMessage('idempotencyKey is too long.'),
];

const updateDriverValidator = [
  param('id').isMongoId().withMessage('Invalid driver ID.'),

  body('name')
    .optional()
    .trim()
    .notEmpty()
    .withMessage('Driver name cannot be empty.')
    .isLength({ min: 2, max: 100 })
    .withMessage('Driver name must be between 2 and 100 characters.'),

  body('mobile')
    .optional()
    .trim()
    .matches(/^\d{10}$/)
    .withMessage('Driver mobile number must be exactly 10 digits (numeric only).'),

  body('carNumber')
    .optional({ nullable: true })
    .trim()
    .customSanitizer((val) => (val ? String(val).trim().toUpperCase() : ''))
    .isLength({ max: 25 })
    .withMessage('Car number cannot exceed 25 characters.'),
];

const driverIdParamValidator = [
  param('id').isMongoId().withMessage('Invalid driver ID.'),
];

const listDriversValidator = [
  query('page').optional().isInt({ min: 1 }).withMessage('page must be a positive integer.'),
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('limit must be between 1 and 100.'),
  query('search').optional().trim().isLength({ max: 100 }),
];

const recentDriversValidator = [
  query('minutes')
    .optional()
    .isInt({ min: 1, max: 1440 })
    .withMessage('minutes must be between 1 and 1440.'),
];

module.exports = {
  createDriverValidator,
  updateDriverValidator,
  driverIdParamValidator,
  listDriversValidator,
  recentDriversValidator,
};
