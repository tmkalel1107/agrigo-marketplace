const mongoose = require('mongoose');
const { Refund, Order, Payment, PaymentAuditLog } = require('../models');
const { HttpError } = require('../utils/errors');
const { getGateway } = require('../config/razorpay');
const { notify } = require('./notify');
const settlementService = require('./settlementService');

/**
 * Initiates a refund for an order or specific item.
 * Validates against captured amount minus prior refunds.
 * Calls gateway.createRefund, sets Refund status to 'processing'
 * and sets order.paymentStatus to 'refund_pending'.
 */
async function createRefund({
  orderId,
  paymentId,
  itemId,
  amountPaise,
  reason = 'buyer_cancelled',
  requestedBy = 'system',
  idempotencyKey,
}) {
  if (!orderId) throw new HttpError(400, 'orderId is required');

  const order = await Order.findById(orderId);
  if (!order) throw new HttpError(404, 'Order not found');

  // Idempotency check if idempotencyKey is supplied
  if (idempotencyKey) {
    const existing = await Refund.findOne(mongoose.trusted({ idempotencyKey }));
    if (existing) {
      return existing;
    }
  }

  // Find captured payment
  const paymentQuery = paymentId
    ? { _id: paymentId, order: order._id }
    : { order: order._id, status: 'captured' };

  const payment = await Payment.findOne(mongoose.trusted(paymentQuery)).sort({ createdAt: -1 });

  if (!payment) {
    // If order was never captured or no captured payment exists, refund cannot be dispatched to gateway
    throw new HttpError(400, 'No captured payment found for this order');
  }

  // Calculate prior non-failed refunds
  const priorRefunds = await Refund.find(
    mongoose.trusted({
      order: order._id,
      status: { $in: ['processing', 'processed'] },
    })
  );

  const priorRefundedPaise = priorRefunds.reduce((sum, r) => sum + (Number(r.amountPaise) || 0), 0);
  const capturedAmountPaise = Number(payment.amountPaise) || Math.round(Number(order.totalAmount) * 100);
  const maxRefundablePaise = Math.max(0, capturedAmountPaise - priorRefundedPaise);

  let targetPaise = amountPaise;

  if (targetPaise === undefined || targetPaise === null) {
    if (itemId) {
      const it = order.items.id ? order.items.id(itemId) : order.items.find((i) => String(i._id) === String(itemId));
      if (!it) throw new HttpError(404, 'Order item not found');
      targetPaise = Math.round(Number(it.lineTotal || (it.pricePerKg * it.quantityKg)) * 100);
    } else {
      targetPaise = maxRefundablePaise;
    }
  }

  targetPaise = Math.round(Number(targetPaise));

  if (targetPaise <= 0) {
    throw new HttpError(400, 'Refund amount must be greater than zero');
  }

  if (targetPaise > maxRefundablePaise) {
    throw new HttpError(400, `Refund amount (${targetPaise} paise) exceeds available refundable balance (${maxRefundablePaise} paise)`);
  }

  const generatedKey = idempotencyKey || `ref_${order._id.toString()}_${itemId ? itemId.toString() : 'all'}_${Date.now()}`;
  const gateway = getGateway();

  let gwRefund = null;
  if (gateway && typeof gateway.createRefund === 'function') {
    try {
      gwRefund = await gateway.createRefund(payment.gatewayPaymentId, {
        amountPaise: targetPaise,
        receipt: `rcpt_${order._id.toString().slice(-8)}_${generatedKey.slice(-8)}`,
        notes: {
          orderId: order._id.toString(),
          reason: String(reason),
          itemId: itemId ? String(itemId) : '',
        },
      });
    } catch (err) {
      // If gateway is configured and returned an actual rejection
      if (gateway.isConfigured && gateway.isConfigured()) {
        throw new HttpError(502, `Payment gateway refund failed: ${err.message}`);
      }
      // In test or unconfigured mode, fallback gracefully
      gwRefund = { id: `fake_rfnd_${Date.now()}` };
    }
  }

  const refund = await Refund.create({
    order: order._id,
    payment: payment._id,
    buyer: order.buyer,
    itemId: itemId || null,
    amountPaise: targetPaise,
    currency: payment.currency || 'INR',
    status: 'processing',
    reason,
    gatewayRefundId: gwRefund?.id || null,
    requestedBy: typeof requestedBy === 'object' ? requestedBy.id || 'admin' : requestedBy,
    idempotencyKey: generatedKey,
  });

  // Transition order paymentStatus to refund_pending
  await Order.updateOne(
    { _id: order._id },
    { $set: { paymentStatus: 'refund_pending' } }
  );

  await PaymentAuditLog.create({
    actor: requestedBy,
    action: 'refund_created',
    order: order._id,
    payment: payment._id,
    meta: {
      refundId: refund._id,
      gatewayRefundId: refund.gatewayRefundId,
      amountPaise: targetPaise,
      reason,
    },
  });

  notify(order.buyer, 'Refund in progress', `A refund of ₹${(targetPaise / 100).toFixed(2)} is being processed for order #${order._id.toString()}.`).catch(() => {});

  return refund;
}

/**
 * Transition Refund to 'processed' authoritatively from webhook or fetch.
 * Flips order to 'refunded' or 'partially_refunded'.
 * Creates ledger adjustment row via settlementService.
 * Strictly idempotent: multiple calls have no second effect.
 */
async function handleRefundProcessed(gatewayRefundId, payload = {}) {
  if (!gatewayRefundId) return null;

  // Atomic state guard: only transition if not yet processed
  const refund = await Refund.findOneAndUpdate(
    mongoose.trusted({
      gatewayRefundId,
      status: { $ne: 'processed' },
    }),
    {
      $set: {
        status: 'processed',
        processedAt: new Date(),
        updatedAt: new Date(),
      },
    },
    { new: true }
  );

  if (!refund) {
    // Already processed or not found
    return Refund.findOne(mongoose.trusted({ gatewayRefundId }));
  }

  const order = await Order.findById(refund.order);
  if (!order) return refund;

  // Sum all processed refunds on this order
  const processedRefunds = await Refund.find(
    mongoose.trusted({
      order: order._id,
      status: 'processed',
    })
  );

  const totalProcessedPaise = processedRefunds.reduce((sum, r) => sum + (Number(r.amountPaise) || 0), 0);
  const orderPaidPaise = Number(order.paidAmountPaise) || Math.round(Number(order.totalAmount) * 100);

  const isFull = totalProcessedPaise >= orderPaidPaise;
  const newPaymentStatus = isFull ? 'refunded' : 'partially_refunded';

  await Order.updateOne(
    { _id: order._id },
    {
      $set: {
        paymentStatus: newPaymentStatus,
        refundedAmount: Math.round(totalProcessedPaise / 100),
      },
    }
  );

  // Settlement ledger adjustment
  await settlementService.recordRefundAdjustment(order, refund);

  await PaymentAuditLog.create({
    actor: 'gateway_webhook',
    action: 'refund_processed',
    order: order._id,
    payment: refund.payment,
    meta: {
      refundId: refund._id,
      gatewayRefundId,
      amountPaise: refund.amountPaise,
      totalProcessedPaise,
      newPaymentStatus,
    },
  });

  notify(order.buyer, 'Refund Processed', `Your refund of ₹${(refund.amountPaise / 100).toFixed(2)} has been credited.`).catch(() => {});

  return refund;
}

/**
 * Handle gateway refund failure:
 * - Mark Refund as 'failed'.
 * - Re-evaluate order paymentStatus: never leave as 'refunded' or 'refund_pending' if all refunds failed!
 */
async function handleRefundFailed(gatewayRefundId, failureReason = 'Gateway rejected refund') {
  if (!gatewayRefundId) return null;

  const refund = await Refund.findOneAndUpdate(
    mongoose.trusted({
      gatewayRefundId,
      status: { $ne: 'failed' },
    }),
    {
      $set: {
        status: 'failed',
        failureReason: String(failureReason),
        updatedAt: new Date(),
      },
    },
    { new: true }
  );

  if (!refund) return null;

  const order = await Order.findById(refund.order);
  if (order) {
    const activeProcessing = await Refund.countDocuments(
      mongoose.trusted({ order: order._id, status: 'processing' })
    );

    if (activeProcessing === 0) {
      // Re-evaluate based on any already processed refunds
      const processedCount = await Refund.countDocuments(
        mongoose.trusted({ order: order._id, status: 'processed' })
      );

      const restoredStatus = processedCount > 0 ? 'partially_refunded' : 'paid';
      await Order.updateOne({ _id: order._id }, { $set: { paymentStatus: restoredStatus } });
    }
  }

  await PaymentAuditLog.create({
    actor: 'gateway_webhook',
    action: 'refund_failed',
    order: refund.order,
    payment: refund.payment,
    meta: {
      refundId: refund._id,
      gatewayRefundId,
      failureReason,
    },
  });

  return refund;
}

/**
 * Admin: Retry a failed refund
 */
async function retryRefund(refundId, adminUserId) {
  const refund = await Refund.findById(refundId);
  if (!refund) throw new HttpError(404, 'Refund not found');
  if (refund.status !== 'failed') {
    throw new HttpError(400, 'Only failed refunds can be retried');
  }

  const payment = await Payment.findById(refund.payment);
  if (!payment) throw new HttpError(404, 'Payment not found');

  const gateway = getGateway();
  const retryKey = `retry_${refund._id.toString()}_${Date.now()}`;

  let gwRefund = null;
  if (gateway && typeof gateway.createRefund === 'function') {
    gwRefund = await gateway.createRefund(payment.gatewayPaymentId, {
      amountPaise: refund.amountPaise,
      receipt: `rcpt_${refund.order.toString().slice(-8)}_${retryKey.slice(-8)}`,
      notes: { orderId: refund.order.toString(), retryOf: refund._id.toString() },
    });
  }

  refund.status = 'processing';
  refund.failureReason = null;
  refund.gatewayRefundId = gwRefund?.id || `fake_rfnd_${Date.now()}`;
  refund.updatedAt = new Date();
  await refund.save();

  await Order.updateOne({ _id: refund.order }, { $set: { paymentStatus: 'refund_pending' } });

  await PaymentAuditLog.create({
    actor: adminUserId,
    action: 'refund_retried',
    order: refund.order,
    payment: refund.payment,
    meta: { refundId: refund._id, newGatewayRefundId: refund.gatewayRefundId },
  });

  return refund;
}

module.exports = {
  createRefund,
  handleRefundProcessed,
  handleRefundFailed,
  retryRefund,
};
