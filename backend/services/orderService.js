const { HttpError } = require('../utils/errors');
const { Product, Order, Delivery, Requirement, MatchPlan, Payment } = require('../models');
const { notify } = require('./notify');
const inventoryService = require('./inventoryService');

async function createOrder({ buyerId, orderType, requirementId = null, matchPlanId = null, planId = null, deliveryAddress, deliveryLat = null, deliveryLng = null, items }) {
  if (!items || !items.length) throw new HttpError(400, 'Add at least one item');
  if (items.length > 50) throw new HttpError(400, 'Orders cannot exceed 50 items');

  for (const it of items) {
    if (!it || typeof it !== 'object') throw new HttpError(400, 'Each item must be an object');
    const qty = Number(it.quantityKg);
    if (!it.productId) throw new HttpError(400, 'Each item must specify a productId');
    if (!Number.isFinite(qty) || !(qty > 0)) throw new HttpError(400, 'Quantity must be a positive finite number');
  }

  const reqDoc = requirementId ? await Requirement.findById(requirementId).select('maxPricePerKg').lean() : null;

  // 1. Fetch live products and calculate totals in paise and rupees
  const lines = [];
  let totalRupees = 0;
  let totalPaise = 0;

  for (const it of items) {
    const qty = Number(it.quantityKg);
    const prodId = String(it.productId);
    const prod = await Product.findById(prodId).select('farmer pricePerKg name location').lean();
    if (!prod) throw new HttpError(404, 'Product not found');

    if (reqDoc && reqDoc.maxPricePerKg && prod.pricePerKg > reqDoc.maxPricePerKg) {
      throw new HttpError(409, `Product "${prod.name}" price (INR ${prod.pricePerKg}/kg) exceeds maximum allowed price of INR ${reqDoc.maxPricePerKg}/kg`);
    }

    const lineTotal = Math.round(qty * prod.pricePerKg * 100) / 100;
    const lineTotalPaise = Math.round(qty * prod.pricePerKg * 100);
    const pricePerKgPaise = Math.round(prod.pricePerKg * 100);
    totalRupees += lineTotal;
    totalPaise += lineTotalPaise;

    lines.push({
      product: prod._id,
      farmer: prod.farmer,
      quantityKg: qty,
      pricePerKg: prod.pricePerKg,
      pricePerKgPaise,
      lineTotal,
      subtotalPaise: lineTotalPaise,
      farmerStatus: 'pending',
      restocked: false,
    });
  }

  // 2. Atomically reserve inventory via inventoryService
  const ttlMinutes = parseInt(process.env.PAYMENT_RESERVATION_TTL_MINUTES || '15', 10);
  const reservation = await inventoryService.reserve(items, buyerId, ttlMinutes);

  // 3. Create order with status 'awaiting_payment'
  let createdOrder = null;
  try {
    const order = new Order({
      buyer: buyerId,
      orderType,
      requirement: requirementId || null,
      matchPlan: matchPlanId || null,
      planId: planId || (matchPlanId ? matchPlanId.toString() : null),
      totalAmount: totalRupees,
      originalTotalPaise: totalPaise,
      reservation: reservation._id,
      paymentDueBy: reservation.expiresAt,
      deliveryAddress,
      deliveryLat,
      deliveryLng,
      items: lines,
      status: 'awaiting_payment',
      paymentStatus: 'pending',
    });
    await order.save();
    createdOrder = order;

    // Link order to reservation
    await inventoryService.InventoryReservation?.updateOne
      ? await inventoryService.InventoryReservation.updateOne({ _id: reservation._id }, { $set: { order: order._id } })
      : null;
    const { InventoryReservation } = require('../models');
    await InventoryReservation.updateOne({ _id: reservation._id }, { $set: { order: order._id } });

    return {
      orderId: order._id.toString(),
      total: totalRupees,
      totalAmount: totalRupees,
      originalTotalPaise: totalPaise,
      paymentDueBy: reservation.expiresAt,
      reservationId: reservation._id.toString(),
      status: 'awaiting_payment',
    };
  } catch (err) {
    if (createdOrder) {
      await Order.deleteOne({ _id: createdOrder._id }).catch(() => {});
    }
    await inventoryService.release(reservation._id, 'order_creation_failed').catch(() => {});
    throw err;
  }
}

/**
 * Called on payment capture (and simulated pay in dev/tests).
 * Commits reservation, transitions awaiting_payment -> pending, creates delivery legs, notifies farmers.
 */
async function finalizeOrder(orderId) {
  const order = await Order.findById(orderId);
  if (!order) return null;

  if (order.reservation) {
    await inventoryService.commit(order.reservation);
  }

  if (order.status === 'awaiting_payment') {
    order.status = 'pending';
    await order.save();
  }

  // Create delivery legs for unique farmers if not already present
  const existingDeliveries = await Delivery.find({ order: order._id }).lean();
  if (!existingDeliveries.length) {
    const productIds = order.items.map((it) => it.product);
    const products = await Product.find({ _id: { $in: productIds } }).select('farmer location').lean();
    const productMap = new Map(products.map((p) => [String(p._id), p]));

    const farmerMap = new Map();
    for (const it of order.items) {
      const p = productMap.get(String(it.product));
      if (!farmerMap.has(String(it.farmer))) {
        farmerMap.set(String(it.farmer), p ? p.location || '' : '');
      }
    }

    for (const [farmerId, pickup] of farmerMap) {
      await Delivery.create({
        order: order._id,
        farmer: farmerId,
        pickupLocation: pickup,
        deliveryLocation: order.deliveryAddress,
        status: 'pending',
      });
    }

    for (const [farmerId] of farmerMap) {
      notify(farmerId, 'New order request', `Order #${order._id.toString()} needs your produce. Please accept or reject it.`).catch(() => {});
    }
  }

  notify(order.buyer, 'Order placed', `Your order #${order._id.toString()} (INR ${order.totalAmount}) is confirmed. Waiting for farmer confirmation.`).catch(() => {});
  return order;
}

async function recomputeOrderStatus(orderId) {
  const order = await Order.findById(orderId);
  if (!order) return null;
  // Never change an order that is awaiting_payment
  if (order.status === 'awaiting_payment') return order.status;
  if (!order.items.length) return order.status;

  const live = order.items.filter((i) => i.farmerStatus !== 'rejected');
  let status = order.status;

  if (order.status !== 'cancelled') {
    if (live.length === 0) status = 'cancelled';
    else if (live.every((i) => i.farmerStatus === 'delivered')) status = 'delivered';
    else if (live.some((i) => i.farmerStatus === 'pending')) status = 'pending';
    else {
      const moving = await Delivery.countDocuments({ order: orderId, status: { $in: ['picked_up', 'in_transit', 'delivered'] } });
      status = moving > 0 ? 'in_progress' : 'confirmed';
    }
  }

  const initialTotal = order.items.reduce((sum, item) => sum + Number(item.lineTotal || 0), 0);
  const liveTotal = live.reduce((sum, item) => sum + Number(item.lineTotal || 0), 0);
  const rejectedTotal = order.items
    .filter((i) => i.farmerStatus === 'rejected')
    .reduce((sum, item) => sum + Number(item.lineTotal || 0), 0);

  let total = liveTotal;
  let paymentStatus = order.paymentStatus;

  if (status === 'cancelled') {
    total = initialTotal;
    if (order.paymentStatus === 'paid' || order.paymentStatus === 'partially_refunded') {
      const hasGatewayPayment = await Payment.exists({ order: order._id });
      if (!hasGatewayPayment) {
        paymentStatus = 'refunded';
        order.refundedAmount = initialTotal;
      }
    }
  } else if (order.paymentStatus === 'paid' || order.paymentStatus === 'partially_refunded') {
    if (rejectedTotal > 0) {
      const hasGatewayPayment = await Payment.exists({ order: order._id });
      if (!hasGatewayPayment) {
        paymentStatus = 'partially_refunded';
        order.refundedAmount = Math.round(rejectedTotal * 100) / 100;
      }
    }
  }

  order.status = status;
  order.totalAmount = total;
  order.paymentStatus = paymentStatus;
  await order.save();

  if (status === 'cancelled') {
    await Delivery.updateMany({ order: orderId }, { $set: { status: 'cancelled' } });
    if (order.requirement) {
      await Requirement.findByIdAndUpdate(order.requirement, { status: 'open' });
      await MatchPlan.updateMany({ requirement: order.requirement, status: 'confirmed' }, { status: 'cancelled' });
    }
  }
  if (status === 'delivered' && order.requirement) {
    await Requirement.findByIdAndUpdate(order.requirement, { status: 'fulfilled' });
  }
  return status;
}

const VALID_CANCEL_REASONS = [
  'buyer_cancelled',
  'admin_cancelled',
  'requirement_cancelled',
  'payment_window_expired',
  'payment_failed',
  'inventory_unavailable',
  'order_creation_failed',
  'duplicate_payment',
];

async function cancelOrder({ orderId, actorId, actorRole, reason = 'buyer_cancelled', isRequirementCancellation = false, allowAlreadyCancelled = false }) {
  if (!orderId) throw new HttpError(400, 'orderId is required');

  const sanitizedReason = VALID_CANCEL_REASONS.includes(reason) ? reason : 'buyer_cancelled';

  const existing = await Order.findById(orderId);
  if (!existing) throw new HttpError(404, 'Order not found');

  if (actorRole !== 'admin' && String(existing.buyer) !== String(actorId)) {
    throw new HttpError(403, 'Not your order');
  }

  // Idempotency check: if already cancelled
  if (existing.status === 'cancelled') {
    if (allowAlreadyCancelled) {
      return existing;
    }
    throw new HttpError(400, 'This order can no longer be cancelled');
  }

  if (existing.status === 'delivered') {
    throw new HttpError(400, 'Delivered orders cannot be cancelled');
  }

  // Transition order to cancelled atomically
  const order = await Order.findOneAndUpdate(
    {
      _id: orderId,
      status: { $in: ['awaiting_payment', 'pending', 'confirmed', 'in_progress'] },
    },
    {
      $set: {
        status: 'cancelled',
        cancelReason: sanitizedReason,
        updatedAt: new Date(),
      },
    },
    { new: true }
  );

  if (!order) {
    const fresh = await Order.findById(orderId);
    if (fresh && fresh.status === 'cancelled' && allowAlreadyCancelled) return fresh;
    throw new HttpError(400, 'This order can no longer be cancelled');
  }

  if (order.status === 'cancelled') {
    if (existing.status === 'awaiting_payment') {
      if (order.reservation) {
        await inventoryService.release(order.reservation, sanitizedReason);
      }
      await Order.updateOne(
        { _id: order._id },
        { $set: { 'items.$[].farmerStatus': 'rejected', 'items.$[].restocked': true } }
      );
    } else {
      // Order was paid or confirmed: restock items
      for (const item of order.items) {
        if (item.farmerStatus !== 'rejected' && !item.restocked) {
          await inventoryService.restockOrderItem(order._id, item._id, sanitizedReason);
          notify(item.farmer, 'Order cancelled', `Order #${order._id.toString()} was cancelled.`).catch(() => {});
        }
      }

      if (order.paymentStatus === 'paid' || order.paymentStatus === 'partially_refunded') {
        const refundService = require('./refundService');
        await refundService.createRefund({
          orderId: order._id,
          reason: sanitizedReason,
          requestedBy: actorId,
        }).catch((err) => console.error('Cancel order refund error:', err));
      }
    }

    await Delivery.updateMany({ order: order._id }, { $set: { status: 'cancelled' } });

    if (order.requirement) {
      if (isRequirementCancellation) {
        await Requirement.findByIdAndUpdate(order.requirement, { status: 'cancelled' });
        await MatchPlan.updateMany({ requirement: order.requirement }, { status: 'cancelled' });
      } else {
        await Requirement.findByIdAndUpdate(order.requirement, { status: 'open' });
        await MatchPlan.updateMany({ requirement: order.requirement, status: 'confirmed' }, { status: 'cancelled' });
      }
    }

    if (existing.status !== 'awaiting_payment') {
      await recomputeOrderStatus(order._id);
    }
  }

  return order;
}

async function cancelRequirement({ requirementId, actorId, actorRole, reason = 'requirement_cancelled' }) {
  if (!requirementId) throw new HttpError(400, 'requirementId is required');

  const row = await Requirement.findById(requirementId);
  if (!row) throw new HttpError(404, 'Requirement not found');

  if (actorRole !== 'admin' && String(row.company) !== String(actorId)) {
    throw new HttpError(403, 'Not your requirement');
  }

  // Idempotency: if already cancelled, return existing
  if (row.status === 'cancelled') {
    return { success: true, requirement: row, idempotent: true };
  }

  if (row.status === 'fulfilled') {
    throw new HttpError(400, 'Fulfilled requirements cannot be cancelled');
  }

  if (row.status === 'open') {
    const updated = await Requirement.findOneAndUpdate(
      { _id: requirementId, status: 'open' },
      { $set: { status: 'cancelled' } },
      { new: true }
    );
    await MatchPlan.updateMany({ requirement: requirementId }, { $set: { status: 'cancelled' } });
    return { success: true, requirement: updated || row };
  }

  if (row.status === 'confirmed') {
    // Find all linked orders
    const orders = await Order.find({ requirement: row._id });

    // Check if any order is delivered / cannot be cancelled
    for (const ord of orders) {
      if (ord.status === 'delivered') {
        throw new HttpError(400, 'Requirement has already been delivered and cannot be cancelled');
      }
    }

    // Cancel all linked orders safely
    for (const ord of orders) {
      if (ord.status !== 'cancelled') {
        await cancelOrder({
          orderId: ord._id,
          actorId,
          actorRole,
          reason,
          isRequirementCancellation: true,
          allowAlreadyCancelled: true,
        });
      }
    }

    // Update Requirement status
    const updated = await Requirement.findByIdAndUpdate(
      requirementId,
      { $set: { status: 'cancelled' } },
      { new: true }
    );

    // Cancel all MatchPlans
    await MatchPlan.updateMany({ requirement: requirementId }, { $set: { status: 'cancelled' } });

    return { success: true, requirement: updated };
  }

  throw new HttpError(400, `Requirement in status "${row.status}" cannot be cancelled`);
}

module.exports = {
  createOrder,
  finalizeOrder,
  recomputeOrderStatus,
  cancelOrder,
  cancelRequirement,
};
