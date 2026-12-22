const express = require('express');
const router = express.Router();

const { auth, requireRole } = require('../middleware/auth');
const { HttpError, asyncHandler } = require('../utils/errors');
const membershipService = require('../services/membershipService');

const memberRoles = ['buyer', 'farmer', 'company'];
const requestMap = new Map();

function rateLimitMembership(req, res, next) {
  const key = req.user?.id || req.ip || 'anon';
  const now = Date.now();
  const record = requestMap.get(key) || { count: 0, resetAt: now + 60000 };
  if (now > record.resetAt) {
    record.count = 0;
    record.resetAt = now + 60000;
  }
  record.count += 1;
  requestMap.set(key, record);
  if (record.count > 10) {
    return res.status(429).json({ success: false, message: 'Too many membership requests. Please wait a minute.' });
  }
  return next();
}

router.get('/plans', auth, asyncHandler(async (req, res) => {
  res.json({ success: true, plans: await membershipService.listPlans(req.user.role) });
}));

router.get('/me', auth, asyncHandler(async (req, res) => {
  res.json({ success: true, membership: await membershipService.getMembership(req.user.id) });
}));

router.post('/subscribe', auth, requireRole(...memberRoles), rateLimitMembership, asyncHandler(async (req, res) => {
  const requestedPlan = String(req.body?.planKey || '').trim().toLowerCase();
  if (requestedPlan && requestedPlan !== req.user.role) {
    throw new HttpError(403, 'This membership plan is not available for your role');
  }
  const result = await membershipService.createSubscription(req.user);
  res.status(201).json({ success: true, ...result });
}));

router.post('/verify', auth, requireRole(...memberRoles), asyncHandler(async (req, res) => {
  const result = await membershipService.verifySubscription({
    userId: req.user.id,
    subscriptionId: req.body?.subscriptionId,
    razorpaySubscriptionId: req.body?.razorpay_subscription_id,
    razorpayPaymentId: req.body?.razorpay_payment_id,
    razorpaySignature: req.body?.razorpay_signature,
  });
  res.json({ success: true, membership: result });
}));

router.post('/cancel', auth, requireRole(...memberRoles), asyncHandler(async (req, res) => {
  const result = await membershipService.cancelSubscription({
    userId: req.user.id,
    cancelAtCycleEnd: Boolean(req.body?.cancelAtCycleEnd),
  });
  res.json({ success: true, membership: result });
}));

module.exports = router;
