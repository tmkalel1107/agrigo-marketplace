const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { HttpError } = require('../utils/errors');
const { User } = require('../models');

/** Requires "Authorization: Bearer <token>". Puts { id, role } on req.user. */
async function auth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return next(new HttpError(401, 'Please log in first'));
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    req.user = { id: payload.id, role: payload.role };

    // Enforce instant revocation and blocked status check; fail closed if DB is disconnected in runtime
    if (mongoose.connection && mongoose.connection.readyState === 1) {
      const user = await User.findById(payload.id).select('status role').lean();
      if (!user) {
        return next(new HttpError(401, 'User account no longer exists'));
      }
      if (user.status === 'blocked') {
        return next(new HttpError(403, 'This account has been blocked. Contact AgriGo support'));
      }
      req.user.role = user.role;
    } else if (process.env.NODE_ENV !== 'test' || process.env.NODE_ENV === 'production') {
      return next(new HttpError(503, 'Authentication service temporarily unavailable'));
    }

    next();
  } catch (e) {
    if (e instanceof HttpError) return next(e);
    next(new HttpError(401, 'Session expired or invalid. Please log in again'));
  }
}

/** Usage: requireRole('farmer') or requireRole('buyer', 'company') */
const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.user && req.user.role) ? next() : next(new HttpError(403, 'You are not allowed to do this'));

module.exports = { auth, requireRole };

