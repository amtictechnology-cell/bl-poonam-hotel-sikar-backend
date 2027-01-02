const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const morgan = require('morgan');
const env = require('./config/env');
const sanitizeInputs = require('./middlewares/sanitize.middleware');
const { apiLimiter } = require('./middlewares/rateLimiter.middleware');
const { notFoundHandler, errorHandler } = require('./middlewares/error.middleware');
const apiRoutes = require('./routes');

const app = express();

// Trust proxy when behind nginx / load balancer
app.set('trust proxy', 1);

// Security headers
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);

// CORS configuration for Angular frontend & multi-computer LAN access
app.use(
  cors({
    origin: env.corsOrigins.includes('*') ? true : env.corsOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Idempotency-Key'],
  })
);

// Response compression
app.use(compression());

// Body parsers (5mb limit supports compressed offer card banner images)
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));

// Express 5-safe MongoDB NoSQL injection protection
app.use(sanitizeInputs);

// Request logging
if (env.nodeEnv !== 'test') {
  app.use(morgan(env.nodeEnv === 'development' ? 'dev' : 'combined'));
}

// Rate limit on API routes
app.use('/api', apiLimiter);

// Root info endpoint
app.get('/', (req, res) => {
  res.json({
    success: true,
    message: 'BL Poonam Hotel Multi-Branch POS & Global Driver Management API',
    health: '/api/health',
  });
});

// Static serving for uploaded offer card videos (supports HTTP Range requests)
app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads')));

// Mount API v1 routes
app.use('/api', apiRoutes);

// 404 & Centralized Error Handlers
app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
