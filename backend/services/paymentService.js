const { Order, Payment, ProcessedWebhook, PaymentAuditLog, Refund, InventoryReservation, CompanyProfile } = require('../models');
const { HttpError } = require('../utils/errors');
const { getGateway } = require('../config/razorpay');
const inventoryService = require('./inventoryService');
const { finalizeOrder } = require('./orderService');
const refundService = require('./refundService');
const settlementService = require('./settlementService');

/**
 * Initiate a payment attempt for an order.
 * - Uses authoritative stored subtotalPaise / originalTotalPaise from order.
 * - Reuses existing active (created/authorized) Payment for the order regardless of idempotencyKey.
 * - Derives unique idempotencyKey per attempt on retry to prevent duplicate key index errors.
 * - Validates minimum payment amount (>= 100 paise = ₹1).
 */
async function createPaymentForOrder(user, orderId, idempotencyKey) {
  if (!idempotencyKey || typeof idempotencyKey !== 'string') {
    throw new HttpError(400, 'idempotencyKey is required');
  }

  if (user.role !== 'buyer' && user.role !== 'company' && user.role !== 'admin') {
    throw new HttpError(403, 'Only buyers and companies can make payments');
  }

  // Lazy sweep expired reservations first
  await inventoryService.sweepExpired().catch(() => {});

  const order = await Order.findById(orderId);
  if (!order) throw new HttpError(404, 'Order not found');

  if (user.role !== 'admin' && String(order.buyer) !== String(user.id)) {
    throw new HttpError(403, 'Not your order');
  }

  if (order.status !== 'awaiting_payment') {
    throw new HttpError(409, `Order cannot be paid in status "${order.status}"`);
  }

  if (order.orderType === 'bulk' && user.role === 'company') {
    const requireGst = process.env.REQUIRE_GST_VERIFIED_FOR_BULK !== 'false';
    if (requireGst) {
      const companyProfile = await CompanyProfile.findOne({ user: user.id }).lean();
      if (!companyProfile || !companyProfile.gstVerified) {
        throw new HttpError(403, 'Company must be GST-verified by admin to pay for bulk orders');
      }
    }
  }

  // Verify reservation is active and unexpired
  const reservation = await InventoryReservation.findById(order.reservation);
  if (!reservation || reservation.status !== 'active' || (reservation.expiresAt && reservation.expiresAt <= new Date())) {
    throw new HttpError(410, 'Payment window has expired. Please place a new order.');
  }

  const gateway = getGateway();

  // Check if an existing uncompleted payment already exists for this order
  const existingActivePayment = await Payment.findOne({
    order: order._id,
    buyer: order.buyer,
    status: { $in: ['created', 'authorized'] },
  }).sort({ createdAt: -1 });

  if (existingActivePayment) {
    return {
      keyId: gateway.getKeyId(),
      gatewayOrderId: existingActivePayment.gatewayOrderId,
      amountPaise: existingActivePayment.amountPaise,
      currency: existingActivePayment.currency,
      orderId: order._id.toString(),
      paymentId: existingActivePayment._id.toString(),
      expiresAt: reservation.expiresAt,
    };
  }

  if (!gateway.isConfigured()) {
    throw new HttpError(503, 'Payment gateway is not configured');
  }

  // Authoritative total in paise from order record (preserves buyer quoted price)
  const totalAmountPaise = Number(order.originalTotalPaise) || Math.round(Number(order.totalAmount) * 100);

  if (totalAmountPaise < 100) {
    throw new HttpError(400, 'Order amount must be at least ₹1.00 (100 paise)');
  }

  // Handle Razorpay Test Mode transaction cap (Razorpay test keys reject amounts > ₹5,00,000 / 50,000,000 paise)
  const isTestMode = Boolean(gateway.getKeyId() && gateway.getKeyId().startsWith('rzp_test_'));
  const maxGatewayPaise = parseInt(process.env.RAZORPAY_MAX_TRANSACTION_PAISE || '50000000', 10);
  const gatewayAmountPaise = (isTestMode && totalAmountPaise > maxGatewayPaise)
    ? maxGatewayPaise
    : totalAmountPaise;

  if (gatewayAmountPaise < totalAmountPaise) {
    console.warn(
      `[Razorpay Test Mode] Order amount ₹${(totalAmountPaise / 100).toLocaleString('en-IN')} exceeds Razorpay test mode limit (₹${(maxGatewayPaise / 100).toLocaleString('en-IN')}). Capping gateway test charge to ₹${(maxGatewayPaise / 100).toLocaleString('en-IN')} for sandbox checkout.`
    );
  }

  const currency = process.env.PAYMENT_CURRENCY || 'INR';

  // Create gateway order
  const receipt = `agrigo_${order._id.toString().slice(-8)}_${Date.now().toString().slice(-4)}`;
  const gwOrder = await gateway.createOrder({
    amountPaise: gatewayAmountPaise,
    currency,
    receipt,
    notes: {
      orderId: order._id.toString(),
      buyerId: order.buyer.toString(),
      orderTotalPaise: totalAmountPaise.toString(),
    },
  });

  const prevAttempts = await Payment.countDocuments({ order: order._id });
  const attempt = prevAttempts + 1;
  const uniqueIdempotencyKey = attempt > 1 ? `${idempotencyKey}_att${attempt}` : idempotencyKey;

  const payment = await Payment.create({
    order: order._id,
    buyer: order.buyer,
    provider: 'razorpay',
    gatewayOrderId: gwOrder.id,
    amountPaise: gatewayAmountPaise,
    orderTotalPaise: totalAmountPaise,
    currency,
    status: 'created',
    idempotencyKey: uniqueIdempotencyKey,
    attempt,
    rawEventLog: [{ type: 'order_created', id: gwOrder.id, at: new Date() }],
  });

  await Order.updateOne({ _id: order._id }, { $set: { paymentStatus: 'processing' } });

  await PaymentAuditLog.create({
    actor: user.id,
    action: 'payment_created',
    order: order._id,
    payment: payment._id,
    meta: { gatewayOrderId: gwOrder.id, amountPaise: gatewayAmountPaise, orderTotalPaise: totalAmountPaise, attempt },
  });

  return {
    keyId: gateway.getKeyId(),
    gatewayOrderId: gwOrder.id,
    amountPaise: gatewayAmountPaise,
    orderTotalPaise: totalAmountPaise,
    currency,
    orderId: order._id.toString(),
    paymentId: payment._id.toString(),
    expiresAt: reservation.expiresAt,
    paymentDueBy: reservation.expiresAt,
    serverTime: new Date().toISOString(),
  };
}

/**
 * Client-submitted verification flow.
 * Trust invariant: ignores client-submitted order ID and verifies against the
 * server-recorded gatewayOrderId for this payment record.
 */
async function verifyCheckout({ userId, orderId, razorpay_order_id, razorpay_payment_id, razorpay_signature }) {
  if (!orderId || !razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    throw new HttpError(400, 'Missing required payment verification parameters');
  }

  const order = await Order.findById(orderId);
  if (!order) throw new HttpError(404, 'Order not found');

  if (userId && String(order.buyer) !== String(userId)) {
    throw new HttpError(403, 'Order does not belong to user');
  }

  const payment = await Payment.findOne({
    order: order._id,
    gatewayOrderId: razorpay_order_id,
  });

  if (!payment) {
    throw new HttpError(404, 'Payment record not found for this gateway order');
  }

  const gateway = getGateway();

  // Signature verification using HMAC SHA256 timing-safe comparison
  const isValidSignature = gateway.verifyCheckoutSignature(
    payment.gatewayOrderId,
    razorpay_payment_id,
    razorpay_signature
  );

  if (!isValidSignature) {
    await handlePaymentFailed(payment, 'INVALID_SIGNATURE', 'Signature mismatch');
    throw new HttpError(400, 'Invalid payment signature');
  }

  // Fetch authoritative payment object from gateway
  const gwPayment = await gateway.fetchPayment(razorpay_payment_id);

  if (!gwPayment) {
    throw new HttpError(400, 'Gateway payment not found');
  }

  if (gwPayment.order_id !== payment.gatewayOrderId) {
    throw new HttpError(400, 'Gateway order ID mismatch');
  }

  if (Number(gwPayment.amount) !== Number(payment.amountPaise)) {
    throw new HttpError(400, `Amount mismatch: expected ${payment.amountPaise}, got ${gwPayment.amount}`);
  }

  if (gwPayment.currency !== payment.currency) {
    throw new HttpError(400, `Currency mismatch: expected ${payment.currency}, got ${gwPayment.currency}`);
  }

  // Auto-capture authorized payments if gateway has capturePayment
  if (gwPayment.status === 'authorized') {
    if (typeof gateway.capturePayment === 'function') {
      try {
        const capturedGw = await gateway.capturePayment(razorpay_payment_id, payment.amountPaise, payment.currency);
        if (capturedGw && capturedGw.status === 'captured') {
          await markCaptured(payment, capturedGw, 'browser_verify_capture');
          return {
            success: true,
            status: 'paid',
            orderId: order._id.toString(),
            paymentId: payment._id.toString(),
          };
        }
      } catch (e) {
        console.warn('Gateway capture failed, keeping as authorized:', e.message);
      }
    }

    await Payment.updateOne(
      { _id: payment._id },
      {
        $set: {
          status: 'authorized',
          gatewayPaymentId: razorpay_payment_id,
          method: gwPayment.method || 'card',
        },
      }
    );
    return {
      success: true,
      status: 'processing',
      message: 'Payment authorized, awaiting capture',
    };
  }

  if (gwPayment.status !== 'captured') {
    await handlePaymentFailed(payment, gwPayment.error_code || 'CAPTURE_FAILED', gwPayment.error_description || 'Payment was not captured');
    throw new HttpError(400, 'Payment is not captured');
  }

  await markCaptured(payment, gwPayment, 'browser_verify');

  return {
    success: true,
    status: 'paid',
    orderId: order._id.toString(),
    paymentId: payment._id.toString(),
  };
}

/**
 * Idempotent capture transition:
 * - Checks if order is already paid (double payment protection): refunds duplicate payment automatically.
 * - Handles explicitly cancelled orders: refunds immediately without reviving order.
 * - Commits reservation: verifies return value of commit() so stock isn't oversold if released in gap.
 * - Performs atomic order status transition (awaiting_payment -> pending).
 * - Heals incomplete downstream state on retry/reconciliation.
 */
async function markCaptured(paymentDoc, gwPayment, source = 'system') {
  if (!gwPayment || !gwPayment.id) {
    throw new HttpError(400, 'Gateway payment details are incomplete');
  }

  // Validate again here so every capture entry point (browser verification,
  // webhook, and reconciliation) shares the same financial trust boundary.
  if (gwPayment.amount !== undefined && Number(gwPayment.amount) !== Number(paymentDoc.amountPaise)) {
    throw new HttpError(400, `Amount mismatch: expected ${paymentDoc.amountPaise}, got ${gwPayment.amount}`);
  }
  if (gwPayment.currency && paymentDoc.currency && gwPayment.currency !== paymentDoc.currency) {
    throw new HttpError(400, `Currency mismatch: expected ${paymentDoc.currency}, got ${gwPayment.currency}`);
  }

  // Always work from the latest database state. Webhooks and browser callbacks
  // can arrive in either order and may carry a stale Payment document.
  const currentPayment = await Payment.findById(paymentDoc._id);
  if (!currentPayment) return null;
  paymentDoc = currentPayment;

  const order = await Order.findById(paymentDoc.order);
  if (!order) return Payment.findById(paymentDoc._id);

  const sameCapturedAttempt = paymentDoc.status === 'captured' &&
    (!paymentDoc.gatewayPaymentId || String(paymentDoc.gatewayPaymentId) === String(gwPayment.id));
  const explicitlyCancelled = order.status === 'cancelled' &&
    ['buyer_cancelled', 'admin_cancelled', 'requirement_cancelled'].includes(order.cancelReason);

  // A replay of the same captured payment must never create another inventory
  // reservation. Downstream calls remain idempotent and can repair state if a
  // process stopped after payment capture but before delivery/ledger creation.
  if (sameCapturedAttempt && explicitlyCancelled) {
    return Payment.findById(paymentDoc._id);
  }
  if (sameCapturedAttempt && (order.paymentStatus === 'paid' || ['pending', 'confirmed', 'in_progress', 'delivered'].includes(order.status))) {
    if (order.paymentStatus !== 'paid') {
      await Order.updateOne(
        { _id: order._id, paymentStatus: { $ne: 'paid' } },
        {
          $set: {
            paymentStatus: 'paid',
            paidAmountPaise: paymentDoc.orderTotalPaise || order.originalTotalPaise || paymentDoc.amountPaise,
            paymentMethod: gwPayment.method || paymentDoc.method || 'gateway',
          },
        }
      );
    }
    await finalizeOrder(order._id);
    const healedOrder = await Order.findById(order._id);
    const effectivePayment = {
      ...(paymentDoc.toObject ? paymentDoc.toObject() : paymentDoc),
      amountPaise: paymentDoc.orderTotalPaise || order.originalTotalPaise || paymentDoc.amountPaise,
    };
    await settlementService.recordOrderPaymentCapture(healedOrder || order, effectivePayment).catch((err) => {
      console.error('Settlement capture repair error:', err);
    });
    return Payment.findById(paymentDoc._id);
  }

  // Always record Payment capture status
  await Payment.updateOne(
    { _id: paymentDoc._id },
    {
      $set: {
        status: 'captured',
        gatewayPaymentId: gwPayment.id,
        method: gwPayment.method || paymentDoc.method || 'gateway',
        capturedAt: new Date(),
      },
      $push: {
        rawEventLog: {
          type: 'payment_captured',
          source,
          id: gwPayment.id,
          amount: gwPayment.amount,
          at: new Date(),
        },
      },
    }
  );

  // 1. Double payment guard: if order is already paid, refund duplicate payment immediately!
  if (order.paymentStatus === 'paid' || (order.status !== 'awaiting_payment' && order.status !== 'cancelled')) {
    // Only refund if this payment is a different payment attempt than the one already paid
    const priorCapturedPayment = await Payment.findOne({
      order: order._id,
      status: 'captured',
      _id: { $ne: paymentDoc._id },
    });

    if (priorCapturedPayment) {
      console.warn(`Duplicate payment ${paymentDoc._id} detected on already paid order ${order._id}. Dispatching automated refund.`);
      await refundService.createRefund({
        orderId: order._id,
        paymentId: paymentDoc._id,
        amountPaise: paymentDoc.amountPaise,
        reason: 'duplicate_payment_already_paid',
        requestedBy: source,
      }).catch((err) => console.error('Duplicate payment refund error:', err));

      return Payment.findById(paymentDoc._id);
    }
  }

  // 2. Explicit cancellation guard: do NOT revive buyer/admin/requirement cancelled orders!
  if (explicitlyCancelled) {
    await refundService.createRefund({
      orderId: order._id,
      paymentId: paymentDoc._id,
      amountPaise: paymentDoc.amountPaise,
      reason: 'order_already_cancelled',
      requestedBy: source,
    }).catch((err) => console.error('Cancelled order refund error:', err));

    return Payment.findById(paymentDoc._id);
  }

  // 3. Check reservation status and commit atomically
  const reservation = await InventoryReservation.findById(order.reservation);
  const isReservationActive = reservation && reservation.status === 'active' && (!reservation.expiresAt || reservation.expiresAt > new Date());

  // A committed reservation already represents permanently decremented stock;
  // do not reserve it again during a replay or recovery run.
  let stockCommitted = Boolean(reservation && reservation.status === 'committed');
  if (!stockCommitted && isReservationActive && order.status !== 'cancelled') {
    const committed = await inventoryService.commit(order.reservation);
    stockCommitted = Boolean(committed);
  }

  if (!stockCommitted) {
    // Reservation expired or released in the gap: attempt re-reserve
    const ttlMinutes = parseInt(process.env.PAYMENT_RESERVATION_TTL_MINUTES || '15', 10);
    let reReserved = false;
    try {
      const newRes = await inventoryService.reserve(
        order.items.map((i) => ({ productId: i.product.toString(), quantityKg: i.quantityKg })),
        order.buyer,
        ttlMinutes
      );
      await inventoryService.commit(newRes._id);
      await Order.updateOne({ _id: order._id }, { $set: { reservation: newRes._id } });
      reReserved = true;
    } catch (e) {
      reReserved = false;
    }

    if (!reReserved) {
      // Stock unavailable: trigger gateway refund
      await refundService.createRefund({
        orderId: order._id,
        paymentId: paymentDoc._id,
        amountPaise: paymentDoc.amountPaise,
        reason: 'late_payment_inventory_unavailable',
        requestedBy: source,
      }).catch((err) => console.error('Late payment refund error:', err));

      return Payment.findById(paymentDoc._id);
    }
  }

  // 4. Atomic Order state transition based on order state (awaiting_payment/cancelled -> pending)
  const updatedOrder = await Order.findOneAndUpdate(
    { _id: order._id, status: { $in: ['awaiting_payment', 'cancelled'] } },
    {
      $set: {
        status: 'pending',
        cancelReason: null,
        paymentStatus: 'paid',
        paidAmountPaise: paymentDoc.orderTotalPaise || order.originalTotalPaise || paymentDoc.amountPaise,
        paymentMethod: gwPayment.method || paymentDoc.method || 'gateway',
      },
    },
    { new: true }
  );

  // 5. Downstream actions: Deliveries, ledger, audit trail
  await finalizeOrder(order._id);

  const effectivePayment = {
    ...(paymentDoc.toObject ? paymentDoc.toObject() : paymentDoc),
    amountPaise: paymentDoc.orderTotalPaise || order.originalTotalPaise || paymentDoc.amountPaise,
  };

  await settlementService.recordOrderPaymentCapture(updatedOrder || order, effectivePayment).catch((err) => {
    console.error('Settlement capture recording error:', err);
  });

  await PaymentAuditLog.create({
    actor: source,
    action: 'payment_captured',
    order: order._id,
    payment: paymentDoc._id,
    meta: { gatewayPaymentId: gwPayment.id, amountPaise: paymentDoc.amountPaise, orderTotalPaise: paymentDoc.orderTotalPaise },
  });

  return Payment.findById(paymentDoc._id);
}

async function handlePaymentFailed(payment, code, description) {
  await Payment.updateOne(
    { _id: payment._id, status: { $ne: 'captured' } },
    {
      $set: {
        status: 'failed',
        failureCode: code,
        failureDescription: description,
      },
      $push: {
        rawEventLog: {
          type: 'payment_failed',
          code,
          description,
          at: new Date(),
        },
      },
    }
  );

  // Set Order.paymentStatus = 'failed' if order is not already paid
  await Order.updateOne(
    { _id: payment.order, paymentStatus: { $ne: 'paid' } },
    { $set: { paymentStatus: 'failed' } }
  );
}

/**
 * Authoritative payment status with self-healing for created, authorized, or failed payments older than 60s.
 */
async function getAuthoritativePaymentStatus(orderId, user) {
  const order = await Order.findById(orderId).lean();
  if (!order) throw new HttpError(404, 'Order not found');

  if (user && user.role !== 'admin' && String(order.buyer) !== String(user.id)) {
    throw new HttpError(403, 'Not your order');
  }

  const latestPayment = await Payment.findOne({ order: order._id }).sort({ createdAt: -1 });

  // Self-heal: If payment is in 'created' or 'authorized' status and older than 60s, query gateway
  if (latestPayment && ['created', 'authorized'].includes(latestPayment.status)) {
    const ageSeconds = (Date.now() - new Date(latestPayment.createdAt).getTime()) / 1000;
    if (ageSeconds > 60) {
      const gateway = getGateway();
      if (gateway.isConfigured()) {
        try {
          const paymentsList = await gateway.fetchPaymentsOfOrder(latestPayment.gatewayOrderId);
          const captured = (paymentsList.items || []).find((p) => p.status === 'captured');
          if (captured) {
            await markCaptured(latestPayment, captured, 'self_heal');
          } else {
            const failed = (paymentsList.items || []).find((p) => p.status === 'failed');
            if (failed) {
              await handlePaymentFailed(latestPayment, failed.error_code, failed.error_description);
            }
          }
        } catch (e) {
          // Keep current status if gateway lookup fails
        }
      }
    }
  }

  const freshOrder = await Order.findById(orderId).lean();
  const freshPayment = await Payment.findOne({ order: order._id }).sort({ createdAt: -1 }).lean();

  return {
    orderId: freshOrder._id.toString(),
    orderStatus: freshOrder.status,
    paymentStatus: freshOrder.paymentStatus,
    paidAmountPaise: freshOrder.paidAmountPaise,
    serverTime: new Date().toISOString(),
    payment: freshPayment ? {
      id: freshPayment._id.toString(),
      status: freshPayment.status,
      gatewayOrderId: freshPayment.gatewayOrderId,
      gatewayPaymentId: freshPayment.gatewayPaymentId,
      amountPaise: freshPayment.amountPaise,
      currency: freshPayment.currency,
      method: freshPayment.method,
      capturedAt: freshPayment.capturedAt,
    } : null,
  };
}

module.exports = {
  createPaymentForOrder,
  verifyCheckout,
  markCaptured,
  handlePaymentFailed,
  getAuthoritativePaymentStatus,
};
