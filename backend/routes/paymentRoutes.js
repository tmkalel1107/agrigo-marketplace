const express = require('express');
const crypto = require('crypto');
const router = express.Router();

const { auth, requireRole } = require('../middleware/auth');
const { HttpError, asyncHandler } = require('../utils/errors');
const paymentService = require('../services/paymentService');
const refundService = require('../services/refundService');
const membershipService = require('../services/membershipService');
const { getGateway } = require('../config/razorpay');
const { Payment, ProcessedWebhook, PaymentAuditLog, Refund } = require('../models');

// Simple rate limiter for payment creation (20 req / min per user/ip)
const creationRateMap = new Map();
function rateLimitPaymentCreation(req, res, next) {
  const key = (req.user && req.user.id) || req.ip || 'anon';
  const now = Date.now();

  // Prune expired records to prevent unbounded map growth
  if (creationRateMap.size > 500) {
    for (const [k, v] of creationRateMap.entries()) {
      if (now > v.resetTime) creationRateMap.delete(k);
    }
  }

  const record = creationRateMap.get(key) || { count: 0, resetTime: now + 60000 };

  if (now > record.resetTime) {
    record.count = 1;
    record.resetTime = now + 60000;
  } else {
    record.count += 1;
  }
  creationRateMap.set(key, record);

  if (record.count > 20) {
    return res.status(429).json({ success: false, message: 'Too many payment requests. Please wait a minute.' });
  }
  next();
}

function validateWebhookPaymentAmount(payment, gatewayPayment) {
  if (!gatewayPayment || gatewayPayment.amount === undefined || gatewayPayment.amount === null) {
    throw new HttpError(400, 'Webhook payment amount is missing');
  }
  if (Number(gatewayPayment.amount) !== Number(payment.amountPaise)) {
    throw new HttpError(400, `Webhook amount mismatch: expected ${payment.amountPaise}, got ${gatewayPayment.amount}`);
  }
  if (gatewayPayment.currency && payment.currency && gatewayPayment.currency !== payment.currency) {
    throw new HttpError(400, `Webhook currency mismatch: expected ${payment.currency}, got ${gatewayPayment.currency}`);
  }
}

/**
 * POST /api/orders/:id/payments
 * Initiate payment order with the gateway
 */
router.post('/orders/:id/payments', auth, requireRole('buyer', 'company'), rateLimitPaymentCreation, asyncHandler(async (req, res) => {
  const idempotencyKey = req.body && req.body.idempotencyKey;
  if (!idempotencyKey) throw new HttpError(400, 'idempotencyKey is required');

  const result = await paymentService.createPaymentForOrder(req.user, req.params.id, idempotencyKey);
  res.status(201).json({ success: true, ...result });
}));

/**
 * POST /api/payments/verify
 * Server-side signature & gateway state verification
 */
router.post('/payments/verify', auth, requireRole('buyer', 'company'), asyncHandler(async (req, res) => {
  const { orderId, razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};
  const result = await paymentService.verifyCheckout({
    userId: req.user.id,
    orderId,
    razorpay_order_id,
    razorpay_payment_id,
    razorpay_signature,
  });
  res.json({ success: true, ...result });
}));

/**
 * GET /api/orders/:id/payment-status
 * Authoritative payment status with self-healing
 */
router.get('/orders/:id/payment-status', auth, asyncHandler(async (req, res) => {
  const status = await paymentService.getAuthoritativePaymentStatus(req.params.id, req.user);
  res.json({ success: true, ...status });
}));

/**
 * Webhook handler logic
 */
async function handleWebhook(req, res) {
  const rawBody = req.body;
  if (!rawBody || (typeof rawBody !== 'string' && !Buffer.isBuffer(rawBody))) {
    return res.status(400).json({ success: false, message: 'Raw body required' });
  }

  const signature = req.headers['x-razorpay-signature'];
  if (!signature) {
    return res.status(400).json({ success: false, message: 'Missing webhook signature' });
  }

  const gateway = getGateway();
  const isValid = gateway.verifyWebhookSignature(rawBody, signature);
  if (!isValid) {
    return res.status(400).json({ success: false, message: 'Invalid webhook signature' });
  }

  let payload;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch (e) {
    return res.status(400).json({ success: false, message: 'Invalid JSON payload' });
  }

  const eventId = req.headers['x-razorpay-event-id'] || payload.event_id || (payload.payload?.payment?.entity?.id ? `${payload.event}_${payload.payload.payment.entity.id}` : null);

  if (eventId) {
    const existing = await ProcessedWebhook.findOne({ eventId });
    if (existing) {
      return res.status(200).json({ success: true, duplicate: true });
    }
  }

  // Process event; if an error occurs, return 500 so Razorpay retries
  try {
    const event = payload.event;
    if (event === 'payment.captured') {
      const gwPayment = payload.payload?.payment?.entity;
      if (gwPayment) {
        const payment = await Payment.findOne({
          $or: [
            { gatewayOrderId: gwPayment.order_id },
            { gatewayPaymentId: gwPayment.id },
          ],
        });
        if (payment) {
          validateWebhookPaymentAmount(payment, gwPayment);
          await paymentService.markCaptured(payment, gwPayment, 'webhook');
        }
      }
    } else if (event === 'order.paid') {
      const gwOrder = payload.payload?.order?.entity;
      const gwPayment = payload.payload?.payment?.entity;
      if (gwOrder) {
        const payment = await Payment.findOne({ gatewayOrderId: gwOrder.id });
        if (payment && gwPayment) {
          validateWebhookPaymentAmount(payment, gwPayment);
          await paymentService.markCaptured(payment, gwPayment, 'webhook');
        }
      }
    } else if (event === 'payment.authorized') {
      const gwPayment = payload.payload?.payment?.entity;
      if (gwPayment) {
        await Payment.updateOne(
          { gatewayOrderId: gwPayment.order_id, status: 'created' },
          {
            $set: {
              status: 'authorized',
              gatewayPaymentId: gwPayment.id,
              method: gwPayment.method || 'card',
            },
          }
        );
      }
    } else if (event === 'payment.failed') {
      const gwPayment = payload.payload?.payment?.entity;
      if (gwPayment) {
        const payment = await Payment.findOne({ gatewayOrderId: gwPayment.order_id });
        if (payment) {
          await paymentService.handlePaymentFailed(payment, gwPayment.error_code, gwPayment.error_description);
        }
      }
    } else if (event === 'refund.processed') {
      const gwRefund = payload.payload?.refund?.entity;
      if (gwRefund?.id) {
        await refundService.handleRefundProcessed(gwRefund.id, payload);
      }
    } else if (event === 'refund.failed') {
      const gwRefund = payload.payload?.refund?.entity;
      if (gwRefund?.id) {
        await refundService.handleRefundFailed(gwRefund.id, gwRefund.error_description || 'Refund failed at gateway');
      }
    } else if (event && event.startsWith('subscription.')) {
      const subscriptionEntity = payload.payload?.subscription?.entity;
      if (subscriptionEntity?.id) {
        await membershipService.updateFromWebhook(subscriptionEntity, event, payload);
      }
    }
  } catch (err) {
    console.error('Webhook processing error:', err);
    const status = Number(err.status);
    return res.status(status >= 400 && status < 500 ? status : 500).json({
      success: false,
      message: status >= 400 && status < 500 ? err.message : 'Webhook processing failed',
    });
  }

  // Record webhook as processed only after successful processing
  if (eventId) {
    try {
      const payloadHash = crypto.createHash('sha256').update(rawBody).digest('hex');
      await ProcessedWebhook.create({
        eventId,
        event: payload.event || 'unknown',
        receivedAt: new Date(),
        payloadHash,
      });
    } catch (err) {
      if (err.code !== 11000) {
        console.error('Webhook deduplication insert error:', err);
      }
    }
  }

  return res.status(200).json({ success: true });
}

/**
 * POST /api/admin/payments/:id/reconcile
 * Admin reconciliation route
 */
router.post('/admin/payments/:id/reconcile', auth, requireRole('admin'), asyncHandler(async (req, res) => {
  const payment = await Payment.findById(req.params.id);
  if (!payment) throw new HttpError(404, 'Payment not found');

  const gateway = getGateway();
  if (!gateway.isConfigured()) throw new HttpError(503, 'Payment gateway not configured');

  const gwPayment = payment.gatewayPaymentId
    ? await gateway.fetchPayment(payment.gatewayPaymentId)
    : (await gateway.fetchPaymentsOfOrder(payment.gatewayOrderId))?.items?.[0];

  if (!gwPayment) throw new HttpError(404, 'Gateway payment not found');

  let updated = payment;
  if (gwPayment.status === 'captured' && payment.status !== 'captured') {
    updated = await paymentService.markCaptured(payment, gwPayment, 'admin_reconcile');
  }

  await PaymentAuditLog.create({
    actor: req.user.id,
    action: 'admin_reconcile',
    order: payment.order,
    payment: payment._id,
    meta: {
      gatewayStatus: gwPayment.status,
      previousStatus: payment.status,
      newStatus: updated.status,
    },
  });

  res.json({ success: true, payment: updated });
}));

module.exports = {
  router,
  handleWebhook: asyncHandler(handleWebhook),
};
