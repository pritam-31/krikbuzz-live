/**
 * Central Error Handler - CommonJS
 */

const mongoose = require('mongoose');
const { recordError } = require('../utils/runtimeMetrics.js');

exports.errorHandler = (err, req, res, next) => {
  console.error('⚠️ Error:', err.stack || err.message);

  let statusCode = 500;
  let error = 'Internal Server Error';

  // Explicit controlled HTTP errors (e.g. CORS allow-list rejection)
  if (err.statusCode || err.status) {
    statusCode = Number(err.statusCode || err.status);
    return res.status(statusCode).json({ error: err.message });
  }

  // Mongoose validation error
  if (err.name === 'ValidationError') {
    statusCode = 400;
    const errors = Object.values(err.errors).map(el => el.message);
    const message = `Invalid input: ${errors.join('. ')}`;
    return res.status(400).json({ error: message });
  }

  // Mongoose duplicate key error
  else if (err.code === 11000) {
    statusCode = 409;
    const key = Object.keys(err.keyValue)[0] || 'field';
    const message = `${key} already exists. Please use a different value.`;
    return res.status(409).json({ error: message });
  }

  // Mongoose cast error
  else if (err.name === 'CastError') {
    statusCode = 400;
    const message = `Invalid ${err.path}: ${err.value}`;
    return res.status(400).json({ error: message });
  }

  // Default error response: never leak internal messages or stack traces.
  // The full message is kept in the process-local admin error ring instead.
  else {
    recordError('http', err);
    error = 'Internal Server Error';
  }

  res.status(statusCode).json({ error });
};