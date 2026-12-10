const { validationResult } = require('express-validator');
const ApiError = require('../utils/ApiError');

const validateRequest = (req, res, next) => {
  const result = validationResult(req);
  if (!result.isEmpty()) {
    const errors = result.array({ onlyFirstError: true }).map((err) => ({
      field: err.path || err.param,
      message: err.msg,
    }));
    return next(new ApiError(422, errors[0]?.message || 'Validation failed', errors, 'VALIDATION_ERROR'));
  }
  return next();
};

module.exports = validateRequest;
