/**
 * Express app factory (CommonJS) - no DB connection, no listen().
 * Safe to require from Supertest tests.
 */
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const mongoSanitize = require('express-mongo-sanitize');
const morgan = require('morgan');

const authRoutes = require('../routes/auth.routes.js');
const matchRoutes = require('../routes/match.routes.js');
const { errorHandler } = require('../middleware/errorHandler.js');

function createApp() {
  const app = express();

  app.use(helmet());

  const allowedOrigins = String(process.env.CORS_ORIGIN || 'http://localhost:5173')
    .split(',').map((o) => o.trim()).filter(Boolean);
  app.use(cors({
    origin: (origin, cb) => {
      if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
      const err = new Error('Origin not allowed');
      err.statusCode = 403;
      return cb(err);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  }));

  app.use(mongoSanitize());
  app.use(express.json({ limit: '10kb' }));
  app.use(express.urlencoded({ extended: true, limit: '10kb' }));
  app.use(morgan('dev', { skip: () => process.env.NODE_ENV === 'test' }));

  app.use('/api/', rateLimit({
    windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
    max: Number(process.env.RATE_LIMIT_MAX) || 100,
    message: { success: false, error: 'Too many requests, please try again later.' },
    standardHeaders: true,
    legacyHeaders: false,
  }));

  app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
  app.use('/api/auth', authRoutes);
  app.use('/api/matches', matchRoutes);

  app.use('/api/', (req, res) => res.status(404).json({ success: false, error: 'Not found' }));
  app.use(errorHandler);

  return app;
}

const app = createApp();
module.exports = { app, createApp };
