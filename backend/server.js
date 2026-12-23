require('dotenv').config();
const path = require('path');
const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const { connectDB } = require('./config/db');
const { notFound, errorHandler } = require('./middleware/errorHandler');

// Global process error shielding
process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception thrown:', err);
  process.exit(1);
});

if (!process.env.JWT_SECRET) {
  console.error('JWT_SECRET is missing. Copy .env.example to .env and fill it in.');
  process.exit(1);
}

if (process.env.NODE_ENV === 'production') {
  if (process.env.JWT_SECRET.length < 32 || process.env.JWT_SECRET.includes('change_in_production')) {
    console.error('FATAL: In NODE_ENV=production, JWT_SECRET must be at least 32 characters and cannot contain "change_in_production".');
    process.exit(1);
  }
     
}

const app = express();

// Only trust proxy if explicitly configured (avoids client-spoofed X-Forwarded-For rate-limit bypass)
const tp = (process.env.TRUST_PROXY || '').trim().toLowerCase();
if (!tp || tp === 'false' || tp === '0') {
  app.set('trust proxy', false);
} else if (tp === 'true') {
  app.set('trust proxy', true);
} else {
  app.set('trust proxy', isNaN(Number(tp)) ? process.env.TRUST_PROXY : Number(tp));
}

// Security Headers & CSP
const isProd = process.env.NODE_ENV === 'production';
// Capacitor Android serves the bundled app from https://localhost. Keep the
// native origins explicitly allowed so the APK can call the production API
// while the browser origin list remains configurable through the environment.
const nativeAppOrigins = ['https://localhost', 'http://localhost', 'capacitor://localhost', 'ionic://localhost'];
const configuredOrigins = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
  : null;
const allowedOrigins = configuredOrigins
  ? Array.from(new Set([...configuredOrigins, ...nativeAppOrigins]))
  : (isProd ? nativeAppOrigins : '*');

app.use(cors({
  origin: allowedOrigins,
  credentials: true,
}));

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (isProd) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  }
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: https:; script-src 'self' 'unsafe-inline' https://checkout.razorpay.com; frame-src https://api.razorpay.com https://checkout.razorpay.com; connect-src 'self' https://agrigo-marketplace.onrender.com https://lumberjack.razorpay.com https://api.razorpay.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com;"
  );
  next();
});

// Mount Webhook route BEFORE express.json() with raw body buffer
const { handleWebhook, router: paymentRouter } = require('./routes/paymentRoutes');
app.post('/api/payments/webhook', express.raw({ type: 'application/json' }), handleWebhook);

app.use(express.json({ limit: '8mb' }));

// Simple in-memory rate limiters with TTL pruning
const ipRateLimitMap = new Map();
const emailRateLimitMap = new Map();

function pruneMap(map) {
  const now = Date.now();
  for (const [k, record] of map.entries()) {
    if (now > record.resetTime) {
      map.delete(k);
    }
  }
}

function pruneRateLimits() {
  pruneMap(ipRateLimitMap);
  pruneMap(emailRateLimitMap);
}

// Periodic cleanup timer
setInterval(pruneRateLimits, 60000).unref();

function createIpRateLimiter(windowMs, maxRequests, message) {
  return (req, res, next) => {
    if (ipRateLimitMap.size > 5000) pruneMap(ipRateLimitMap);

    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    const clientRecord = ipRateLimitMap.get(ip) || { count: 0, resetTime: now + windowMs };

    if (now > clientRecord.resetTime) {
      clientRecord.count = 1;
      clientRecord.resetTime = now + windowMs;
    } else {
      clientRecord.count += 1;
    }
    ipRateLimitMap.set(ip, clientRecord);

    if (clientRecord.count > maxRequests) {
      return res.status(429).json({
        success: false,
        message: message || 'Too many attempts. Please try again in a few moments.',
      });
    }
    next();
  };
}

function createEmailRateLimiter(windowMs, maxRequests, message) {
  return (req, res, next) => {
    const rawEmail = req.body && req.body.email;
    if (!rawEmail || typeof rawEmail !== 'string') return next();

    if (emailRateLimitMap.size > 5000) pruneMap(emailRateLimitMap);

    const email = rawEmail.trim().toLowerCase();
    const now = Date.now();
    const record = emailRateLimitMap.get(email) || { count: 0, resetTime: now + windowMs };

    if (now > record.resetTime) {
      record.count = 1;
      record.resetTime = now + windowMs;
    } else {
      record.count += 1;
    }
    emailRateLimitMap.set(email, record);

    if (record.count > maxRequests) {
      return res.status(429).json({
        success: false,
        message: message || 'Too many login attempts for this email. Please try again in 15 minutes.',
      });
    }
    next();
  };
}

const authIpLimiter = createIpRateLimiter(60000, 30, 'Too many login or registration attempts. Please wait 1 minute.');
const loginEmailLimiter = createEmailRateLimiter(15 * 60 * 1000, 10, 'Too many login attempts for this email. Please try again in 15 minutes.');

app.use('/api/auth/login', authIpLimiter, loginEmailLimiter);
app.use('/api/auth/register', authIpLimiter);

// ----- REST API -----
app.get('/api/health', (req, res) => {
  const dbStateMap = {
    0: 'disconnected',
    1: 'healthy',
    2: 'connecting',
    3: 'disconnecting',
  };
  const dbStatus = dbStateMap[mongoose.connection.readyState] || 'unknown';
  const isHealthy = mongoose.connection.readyState === 1;

  res.status(isHealthy ? 200 : 503).json({
    success: isHealthy,
    status: isHealthy ? 'ok' : 'degraded',
    app: 'AgriGo',
    database: dbStatus,
    time: new Date().toISOString(),
  });
});

app.use('/api/auth', require('./routes/authRoutes'));
app.use('/api/products', require('./routes/productRoutes'));
app.use('/api/membership', require('./routes/membershipRoutes'));
app.use('/api/requirements', require('./routes/requirementRoutes'));
app.use('/api/orders', require('./routes/orderRoutes'));
app.use('/api/deliveries', require('./routes/deliveryRoutes'));
app.use('/api/ratings', require('./routes/ratingRoutes'));
app.use('/api/notifications', require('./routes/notificationRoutes'));
app.use('/api/farmer', require('./routes/farmerRoutes'));
app.use('/api/admin', require('./routes/adminRoutes'));
app.use('/api', paymentRouter);
app.use('/api', notFound); // unknown /api/... URLs return JSON, not HTML

// ----- Frontend (plain HTML/CSS/JS) is served by the same server -----
app.use(express.static(path.join(__dirname, '..', 'frontend')));

app.use(errorHandler);

const PORT = process.env.PORT || 5000;

// Connect to MongoDB before starting to accept HTTP connections
connectDB().then(() => {
  const expireJob = require('./jobs/expireReservations');
  expireJob.start();
  const reconciliationService = require('./services/reconciliationService');
  reconciliationService.start();
  const server = app.listen(PORT, () => console.log(`AgriGo running -> http://localhost:${PORT}`));

  function gracefulShutdown(signal) {
    console.log(`Received ${signal}, shutting down gracefully...`);
    const forceExitTimer = setTimeout(() => {
      console.error('Graceful shutdown timed out after 10s, forcing exit.');
      process.exit(1);
    }, 10000);
    forceExitTimer.unref();

    if (server) {
      server.close(async () => {
        console.log('HTTP server closed.');
        try {
          const mongoose = require('mongoose');
          await mongoose.connection.close(false);
          console.log('MongoDB connection closed.');
        } catch (e) {
          console.error('Error closing MongoDB connection:', e);
        }
        process.exit(0);
      });
    } else {
      process.exit(0);
    }
  }

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
});
