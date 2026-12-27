/**
 * Express app factory (CommonJS) - no DB connection, no listen().
 * Safe to require from Supertest tests.
 */
const express = require('express');
const path = require('path');
const fs = require('fs');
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
  app.use((req, res, next) => {
    const host = req.headers.host;
    const sameOrigin = host ? [`http://${host}`, `https://${host}`] : [];
    return cors({
      origin: (origin, cb) => {
        if (!origin || allowedOrigins.includes(origin) || sameOrigin.includes(origin)) return cb(null, true);
        const err = new Error('Origin not allowed');
        err.statusCode = 403;
        return cb(err);
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    })(req, res, next);
  });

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

  // Single-origin production deploy (Railway): if client/dist was built, serve
  // the SPA from the same backend URL so REST + `wss://` share one origin.
  const clientDist = path.resolve(__dirname, '../../../client/dist');
  if (process.env.NODE_ENV !== 'test' && fs.existsSync(clientDist)) {
    app.use(express.static(clientDist, {
      index: false,
      setHeaders: (res, filePath) => {
        // Service worker, HTML shell and pre-paint theme script must never be
        // served from a stale HTTP cache after a deploy.
        if (/(?:^|\/)(?:sw\.js|index\.html|theme-init\.js)$/.test(filePath)) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/ws/')) return next();
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      return res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  app.use(errorHandler);

  return app;
}

const app = createApp();
module.exports = { app, createApp };
