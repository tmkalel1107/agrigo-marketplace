const mongoose = require('mongoose');
const { Product, User, InventoryReservation, Order, Requirement, MatchPlan, InventoryOperation } = require('../models');
const { HttpError } = require('../utils/errors');

const DEFAULT_TTL_MINUTES = parseInt(process.env.PAYMENT_RESERVATION_TTL_MINUTES || '15', 10);

let transactionsSupported = null;

async function checkTransactionSupport() {
  if (transactionsSupported !== null) return transactionsSupported;
  try {
    const session = await mongoose.startSession();
    try {
      session.startTransaction();
      await session.abortTransaction();
      transactionsSupported = true;
    } catch (e) {
      transactionsSupported = false;
    } finally {
      session.endSession();
    }
  } catch (e) {
    transactionsSupported = false;
  }
  return transactionsSupported;
}

async function withTransaction(workFn, fallbackFn) {
  const supported = await checkTransactionSupport();
  if (supported) {
    const session = await mongoose.startSession();
    try {
      let result;
      await session.withTransaction(async () => {
        result = await workFn(session);
      });
      return result;
    } finally {
      session.endSession();
    }
  } else {
    return fallbackFn ? fallbackFn() : workFn(null);
  }
}

/**
 * Reserve inventory for an order attempt.
 * 1) Creates reservation journal in 'reserving' status.
 * 2) Conditionally decrements Product.quantityKg for each item using unique operation ID.
 * 3) If any item fails, cleanly rolls back all previously decremented items and rethrows.
 * 4) Atomically activates the journal with expiresAt.
 */
async function reserve(items, buyerId, ttlMinutes = DEFAULT_TTL_MINUTES) {
  if (!items || !items.length) {
    throw new HttpError(400, 'Add at least one item');
  }

  // Pre-validate products & seller statuses
  const journalItems = [];
  for (const it of items) {
    const qty = Number(it.quantityKg);
    if (!Number.isFinite(qty) || !(qty > 0)) {
      throw new HttpError(400, 'Quantity must be a positive finite number');
    }
    const prodId = String(it.productId);
    const prodRecord = await Product.findById(prodId).select('farmer status name quantityKg pricePerKg location').lean();
    if (!prodRecord) throw new HttpError(404, 'Product not found');
    if (prodRecord.status !== 'active') throw new HttpError(409, `Product "${prodRecord.name}" is no longer available`);
    if (prodRecord.quantityKg < qty) {
      throw new HttpError(409, `Insufficient stock for "${prodRecord.name}". Only ${prodRecord.quantityKg} kg remains.`);
    }

    const farmerUser = await User.findById(prodRecord.farmer).select('status').lean();
    if (farmerUser && farmerUser.status === 'blocked') {
      throw new HttpError(400, `Product "${prodRecord.name}" is unavailable from this seller`);
    }

    journalItems.push({
      product: prodRecord._id,
      farmer: prodRecord.farmer,
      quantityKg: qty,
      decremented: false,
      restored: false,
    });
  }

  // 1. Create journal
  const reservation = await InventoryReservation.create({
    buyer: buyerId,
    items: journalItems,
    status: 'reserving',
  });

  // 2. Decrement items
  try {
    for (const item of reservation.items) {
      const operationId = `reserve_${reservation._id.toString()}_${item._id.toString()}`;

      let op = await InventoryOperation.findOne({ operationId });
      if (!op) {
        try {
          op = await InventoryOperation.create({
            operationId,
            type: 'reserve',
            reservation: reservation._id,
            itemId: item._id,
            product: item.product,
            farmer: item.farmer,
            quantityKg: item.quantityKg,
            direction: 'decrement',
            status: 'pending',
            reason: 'order_reservation',
          });
        } catch (err) {
          if (err.code === 11000) {
            op = await InventoryOperation.findOne({ operationId });
          } else {
            throw err;
          }
        }
      }

      const updatedProduct = await Product.findOneAndUpdate(
        {
          _id: item.product,
          status: 'active',
          quantityKg: mongoose.trusted({ $gte: item.quantityKg }),
          appliedOperations: { $ne: operationId },
        },
        {
          $inc: { quantityKg: -item.quantityKg },
          $push: { appliedOperations: { $each: [operationId], $slice: -200 } },
        },
        { new: true }
      );

      if (!updatedProduct) {
        // Check if this was already decremented by a previous attempt of the same operation
        const alreadyApplied = await Product.findOne({ _id: item.product, appliedOperations: operationId });
        if (alreadyApplied) {
          await InventoryOperation.updateOne({ operationId }, { $set: { status: 'applied', appliedAt: new Date() } });
          await InventoryReservation.updateOne(
            { _id: reservation._id, 'items._id': item._id },
            { $set: { 'items.$.decremented': true, updatedAt: new Date() } }
          );
          continue;
        }

        const p = await Product.findById(item.product).lean();
        throw new HttpError(409, `Insufficient stock for "${p ? p.name : 'product'}". Only ${p ? p.quantityKg : 0} kg remains.`);
      }

      if (updatedProduct.quantityKg === 0) {
        await Product.updateOne({ _id: item.product }, { $set: { status: 'sold_out' } });
      }

      await InventoryOperation.updateOne(
        { operationId },
        { $set: { status: 'applied', appliedAt: new Date() } }
      );

      await InventoryReservation.updateOne(
        { _id: reservation._id, 'items._id': item._id },
        { $set: { 'items.$.decremented': true, updatedAt: new Date() } }
      );
    }

    // 4. Mark active
    const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);
    const activeReservation = await InventoryReservation.findOneAndUpdate(
      { _id: reservation._id, status: 'reserving' },
      { $set: { status: 'active', expiresAt, updatedAt: new Date() } },
      { new: true }
    );

    return activeReservation || InventoryReservation.findById(reservation._id);
  } catch (err) {
    // 3. Rollback any decremented items
    await release(reservation._id, 'reservation_failed');
    throw err;
  }
}

/**
 * Atomic active -> committed transition on payment capture.
 * Idempotent.
 */
async function commit(reservationId) {
  if (!reservationId) return null;
  return InventoryReservation.findOneAndUpdate(
    { _id: reservationId, status: { $in: ['active', 'reserving'] } },
    { $set: { status: 'committed', updatedAt: new Date() } },
    { new: true }
  );
}

/**
 * Release reserved inventory and restore stock on Product.
 * Uses durable operation journal and idempotent product increments.
 * Each item has a restored flag and unique operation ID to guarantee no double-restore.
 */
async function release(reservationId, reason = 'cancelled') {
  if (!reservationId) return null;

  const reservation = await InventoryReservation.findById(reservationId);
  if (!reservation) return null;
  if (reservation.status === 'committed') return null;

  // Transition to 'releasing' if not already
  if (['reserving', 'active'].includes(reservation.status)) {
    await InventoryReservation.updateOne(
      { _id: reservationId, status: { $in: ['reserving', 'active'] } },
      { $set: { status: 'releasing', releaseReason: reason, updatedAt: new Date() } }
    );
  }

  for (const item of reservation.items) {
    if (item.decremented) {
      const operationId = `release_${reservation._id.toString()}_${item._id.toString()}`;

      let op = await InventoryOperation.findOne({ operationId });
      if (!op) {
        try {
          op = await InventoryOperation.create({
            operationId,
            type: 'release',
            reservation: reservation._id,
            itemId: item._id,
            product: item.product,
            farmer: item.farmer,
            quantityKg: item.quantityKg,
            direction: 'increment',
            status: 'pending',
            reason,
          });
        } catch (err) {
          if (err.code === 11000) {
            op = await InventoryOperation.findOne({ operationId });
          } else {
            throw err;
          }
        }
      }

      if (op.status !== 'applied') {
        const updatedProduct = await Product.findOneAndUpdate(
          {
            _id: item.product,
            appliedOperations: { $ne: operationId },
          },
          {
            $inc: { quantityKg: item.quantityKg },
            $push: { appliedOperations: { $each: [operationId], $slice: -200 } },
          },
          { new: true }
        );

        if (updatedProduct) {
          const nextStatus = updatedProduct.status === 'inactive' ? 'inactive' : 'active';
          if (updatedProduct.status !== nextStatus) {
            await Product.updateOne({ _id: item.product }, { $set: { status: nextStatus } });
          }
        }

        await InventoryOperation.updateOne(
          { operationId },
          { $set: { status: 'applied', appliedAt: new Date() } }
        );
      }

      await InventoryReservation.updateOne(
        { _id: reservation._id, 'items._id': item._id },
        { $set: { 'items.$.restored': true, updatedAt: new Date() } }
      );
    }
  }

  const finalized = await InventoryReservation.findOneAndUpdate(
    { _id: reservationId },
    { $set: { status: 'released', releaseReason: reason, updatedAt: new Date() } },
    { new: true }
  );

  return finalized;
}

/**
 * Restock an individual order item on rejection or cancellation.
 * Durable, idempotent, guarded by operationId.
 */
async function restockOrderItem(orderId, itemId, reason = 'item_rejected') {
  if (!orderId || !itemId) return false;

  const order = await Order.findById(orderId);
  if (!order) return false;

  const targetItem = order.items.id ? order.items.id(itemId) : order.items.find((i) => String(i._id) === String(itemId));
  if (!targetItem) return false;

  const operationId = `restock_${order._id.toString()}_${targetItem._id.toString()}`;

  let op = await InventoryOperation.findOne({ operationId });
  if (!op) {
    try {
      op = await InventoryOperation.create({
        operationId,
        type: 'restock_order_item',
        order: order._id,
        itemId: targetItem._id,
        product: targetItem.product,
        farmer: targetItem.farmer,
        quantityKg: targetItem.quantityKg,
        direction: 'increment',
        status: 'pending',
        reason,
      });
    } catch (err) {
      if (err.code === 11000) {
        op = await InventoryOperation.findOne({ operationId });
      } else {
        throw err;
      }
    }
  }

  if (op.status !== 'applied') {
    const updatedProduct = await Product.findOneAndUpdate(
      {
        _id: targetItem.product,
        appliedOperations: { $ne: operationId },
      },
      {
        $inc: { quantityKg: targetItem.quantityKg },
        $push: { appliedOperations: { $each: [operationId], $slice: -200 } },
      },
      { new: true }
    );

    if (updatedProduct) {
      const nextStatus = updatedProduct.status === 'inactive' ? 'inactive' : 'active';
      if (updatedProduct.status !== nextStatus) {
        await Product.updateOne({ _id: targetItem.product }, { $set: { status: nextStatus } });
      }
    }

    await InventoryOperation.updateOne(
      { operationId },
      { $set: { status: 'applied', appliedAt: new Date() } }
    );
  }

  await Order.updateOne(
    { _id: orderId, 'items._id': itemId },
    {
      $set: {
        'items.$.restocked': true,
        'items.$.farmerStatus': 'rejected',
      },
    }
  );

  return true;
}

/**
 * Sweep incomplete operations and reservations stuck in 'reserving' or 'releasing' (crash recovery).
 * Protects active, unexpired reservations so valid payment windows are NEVER released early!
 */
async function recoverIncompleteOperations(reason = 'crash_recovery') {
  let count = 0;
  const now = new Date();
  const staleThreshold = new Date(Date.now() - 2 * 60 * 1000); // 2 minutes age threshold

  // 1. Recover stale reservations stuck in 'reserving' or 'releasing' older than 2 minutes
  const staleRes = await InventoryReservation.find({
    status: { $in: ['reserving', 'releasing'] },
    updatedAt: mongoose.trusted({ $lte: staleThreshold }),
  }).select('_id').lean();

  for (const r of staleRes) {
    const released = await release(r._id, reason);
    if (released) count++;
  }

  // 2. Only recover uncompleted releases in 'releasing', 'released', or expired reservations
  const uncompletedRes = await InventoryReservation.find({
    $or: [
      { status: { $in: ['releasing', 'released'] } },
      { status: 'active', expiresAt: mongoose.trusted({ $lte: now }) },
    ],
    items: { $elemMatch: { decremented: true, restored: { $ne: true } } },
  }).select('_id').lean();

  for (const r of uncompletedRes) {
    const released = await release(r._id, reason);
    if (released) count++;
  }

  // 3. Find pending InventoryOperations older than 2 minutes that never completed
  const pendingOps = await InventoryOperation.find({
    status: 'pending',
    createdAt: mongoose.trusted({ $lte: staleThreshold }),
  }).lean();

  for (const op of pendingOps) {
    if (op.type === 'release' && op.reservation) {
      await release(op.reservation, reason);
      count++;
    } else if (op.type === 'restock_order_item' && op.order && op.itemId) {
      await restockOrderItem(op.order, op.itemId, reason);
      count++;
    }
  }

  return count;
}

async function recoverStale() {
  return recoverIncompleteOperations('crash_recovery');
}

/**
 * Sweep expired 'active' reservations past expiresAt and cancel linked awaiting_payment orders.
 * Also finds awaiting_payment orders by paymentDueBy or released reservation so orders are never stranded.
 */
async function sweepExpired(now = new Date()) {
  let count = 0;

  // 1. Sweep active reservations past expiresAt
  const expiredReservations = await InventoryReservation.find({
    status: 'active',
    expiresAt: mongoose.trusted({ $lte: now }),
  }).lean();

  for (const resDoc of expiredReservations) {
    const released = await release(resDoc._id, 'payment_expired');
    if (released) count++;
  }

  // 2. Find awaiting_payment orders past paymentDueBy
  const expiredOrders = await Order.find({
    status: 'awaiting_payment',
    paymentDueBy: mongoose.trusted({ $lte: now }),
  }).lean();

  for (const ord of expiredOrders) {
    if (ord.reservation) {
      await release(ord.reservation, 'payment_expired');
    }
    const updated = await Order.findOneAndUpdate(
      { _id: ord._id, status: 'awaiting_payment' },
      { $set: { status: 'cancelled', cancelReason: 'payment_expired' } },
      { new: true }
    );
    if (updated) {
      count++;
      if (updated.requirement) {
        await Requirement.findByIdAndUpdate(updated.requirement, { status: 'open' });
        await MatchPlan.updateMany({ requirement: updated.requirement, status: 'confirmed' }, { status: 'cancelled' });
      }
    }
  }

  // 3. Find awaiting_payment orders whose linked reservation was already released
  const orphanedOrders = await Order.find({
    status: 'awaiting_payment',
    reservation: { $ne: null },
  }).lean();

  for (const ord of orphanedOrders) {
    const r = await InventoryReservation.findById(ord.reservation).select('status').lean();
    if (r && r.status === 'released') {
      const updated = await Order.findOneAndUpdate(
        { _id: ord._id, status: 'awaiting_payment' },
        { $set: { status: 'cancelled', cancelReason: 'payment_expired' } },
        { new: true }
      );
      if (updated) {
        count++;
        if (updated.requirement) {
          await Requirement.findByIdAndUpdate(updated.requirement, { status: 'open' });
          await MatchPlan.updateMany({ requirement: updated.requirement, status: 'confirmed' }, { status: 'cancelled' });
        }
      }
    }
  }

  return count;
}

module.exports = {
  reserve,
  commit,
  release,
  restockOrderItem,
  recoverStale,
  recoverIncompleteOperations,
  sweepExpired,
  checkTransactionSupport,
  withTransaction,
};
