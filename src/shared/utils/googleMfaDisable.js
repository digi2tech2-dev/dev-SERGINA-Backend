'use strict';
const { AppError } = require('../errors/AppError');
const required = (_req, _res, next) => next(new AppError(
    'Two-factor authentication is required for every account and cannot be disabled.',
    403, 'TWO_FACTOR_REQUIRED'
));
module.exports = { request: required, confirm: required };
