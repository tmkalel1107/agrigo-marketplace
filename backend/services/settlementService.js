const mongoose = require('mongoose');
const { FarmerLedgerEntry, Payout, PaymentAuditLog, Order } = require('../models');
const { HttpError } = require('../utils/errors');
const { notify } = require('./notify');

/**
 * Record sale and platform fee entries for each item upon payment capture.
 * Both entries are created with status: 'pending'.
 * Idempotent via unique compound index / findOneAndUpdate.
 */
async function recordOrderPaymentCapture(order, paymentDoc) {
  if (!order || !order.items || !order.items.length) return [];

  const feePercent = Number(process.env.PLATFORM_FEE_PERCENT || 0);
  const entries = [];

  for (const item of order.items) {
    if (item.farmerStatus === 'rejected') continue;

    const subtotalPaise = Math.round(Number(item.lineTotal || (item.pricePerKg * item.quantityKg)) * 100);
    const feePaise = Math.round(subtotalPaise * (feePercent / 100));

    // 1. Sale row (positive)
    const saleEntry = await FarmerLedgerEntry.findOneAndUpdate(
      mongoose.trusted({
        order: order._id,
        itemId: item._id,
        type: 'sale',
      }),
      {
        $setOnInsert: {
          farmer: item.farmer,
          order: order._id,
          itemId: item._id,
          type: 'sale',
          amountPaise: subtotalPaise,
          status: 'pending',
          availableAt: null,
          createdAt: new Date(),
        },
      },
      { upsert: true, new: true }
    );
    entries.push(saleEntry);

    // 2. Platform fee row (negative)
    const feeEntry = await FarmerLedgerEntry.findOneAndUpdate(
      mongoose.trusted({
        order: order._id,
        itemId: item._id,
        type: 'platform_fee',
      }),
      {
        $setOnInsert: {
          farmer: item.farmer,
          order: order._id,
          itemId: item._id,
          type: 'platform_fee',
          amountPaise: -feePaise,
          status: 'pending',
          availableAt: null,
          createdAt: new Date(),
        },
      },
      { upsert: true, new: true }
    );
    entries.push(feeEntry);
  }

  return entries;
}

/**
 * When a delivery or farmer items are marked delivered,
 * transition matching ledger rows from 'pending' to 'earned'
 * and set availableAt = now + PAYOUT_HOLD_DAYS.
 */
async function markFarmerItemsDelivered(orderId, farmerId) {
  const holdDays = Number(process.env.PAYOUT_HOLD_DAYS || 2);
  const availableAt = new Date(Date.now() + holdDays * 86400000);

  const filter = mongoose.trusted({
    order: orderId,
    farmer: farmerId,
    status: 'pending',
  });

  const res = await FarmerLedgerEntry.updateMany(filter, {
    $set: {
      status: 'earned',
      availableAt,
      updatedAt: new Date(),
    },
  });

  return res.modifiedCount || 0;
}

/**
 * Sweeper/cron: promotes matured 'earned' rows (where availableAt <= now) to 'payable'.
 */
async function promotePayable(now = new Date()) {
  const filter = mongoose.trusted({
    status: 'earned',
    availableAt: { $lte: now },
  });

  const res = await FarmerLedgerEntry.updateMany(filter, {
    $set: {
      status: 'payable',
      updatedAt: new Date(),
    },
  });

  return res.modifiedCount || 0;
}

/**
 * On processed refund: add negative adjustment rows for the affected farmer(s).
 */
async function recordRefundAdjustment(order, refundDoc) {
  if (!order || !refundDoc) return [];

  const adjustments = [];

  if (refundDoc.itemId) {
    // Specific item refund
    const item = order.items.id ? order.items.id(refundDoc.itemId) : order.items.find((i) => String(i._id) === String(refundDoc.itemId));
    const farmerId = item ? item.farmer : order.items[0]?.farmer;

    const entry = await FarmerLedgerEntry.create({
      farmer: farmerId,
      order: order._id,
      itemId: refundDoc.itemId,
      type: 'adjustment',
      amountPaise: -Math.abs(refundDoc.amountPaise),
      status: 'payable',
      availableAt: new Date(),
    });
    adjustments.push(entry);
  } else {
    // Full or bulk order refund across items
    const nonRejectedItems = (order.items || []).filter((i) => i.farmerStatus !== 'rejected');
    const itemsToUse = nonRejectedItems.length ? nonRejectedItems : order.items;

    const totalSubtotalPaise = itemsToUse.reduce(
      (sum, it) => sum + Math.round(Number(it.lineTotal || (it.pricePerKg * it.quantityKg)) * 100),
      0
    );

    let remainingRefundPaise = Math.abs(refundDoc.amountPaise);

    for (let idx = 0; idx < itemsToUse.length; idx++) {
      const it = itemsToUse[idx];
      const itSubtotalPaise = Math.round(Number(it.lineTotal || (it.pricePerKg * it.quantityKg)) * 100);

      let itemRefundShare;
      if (idx === itemsToUse.length - 1) {
        itemRefundShare = remainingRefundPaise;
      } else {
        itemRefundShare = totalSubtotalPaise > 0
          ? Math.round(refundDoc.amountPaise * (itSubtotalPaise / totalSubtotalPaise))
          : Math.round(refundDoc.amountPaise / itemsToUse.length);
      }
      remainingRefundPaise -= itemRefundShare;

      const entry = await FarmerLedgerEntry.create({
        farmer: it.farmer,
        order: order._id,
        itemId: it._id,
        type: 'adjustment',
        amountPaise: -Math.abs(itemRefundShare),
        status: 'payable',
        availableAt: new Date(),
      });
      adjustments.push(entry);
    }
  }

  return adjustments;
}

/**
 * Recomputes farmer earnings strictly from ledger rows. Never derives balances from Order.
 * Buckets: awaiting (pending), earned, payable, processing_payout, paid_out, adjustments.
 */
async function getFarmerEarnings(farmerId) {
  // 1. Promote any due earned entries first
  await promotePayable();

  const entries = await FarmerLedgerEntry.find(mongoose.trusted({ farmer: farmerId }))
    .sort({ createdAt: -1 })
    .lean();

  let awaitingPaise = 0;
  let earnedPaise = 0;
  let payablePaise = 0;
  let processingPayoutPaise = 0;
  let paidOutPaise = 0;
  let adjustmentsPaise = 0;

  for (const entry of entries) {
    const amt = Number(entry.amountPaise) || 0;

    if (entry.type === 'adjustment') {
      adjustmentsPaise += amt;
    }

    if (entry.status === 'pending') {
      awaitingPaise += amt;
    } else if (entry.status === 'earned') {
      earnedPaise += amt;
    } else if (entry.status === 'payable') {
      if (entry.payout) {
        // Linked to a processing payout
        processingPayoutPaise += amt;
      } else {
        payablePaise += amt;
      }
    } else if (entry.status === 'paid_out') {
      paidOutPaise += Math.abs(amt);
    }
  }

  // Active processing payouts can also be queried authoritatively
  const activePayouts = await Payout.find(mongoose.trusted({
    farmer: farmerId,
    status: 'processing',
  })).lean();

  const activePayoutPaise = activePayouts.reduce((sum, p) => sum + (Number(p.amountPaise) || 0), 0);

  return {
    farmerId: String(farmerId),
    balances: {
      awaitingPaise,
      awaitingRupees: awaitingPaise / 100,
      earnedPaise,
      earnedRupees: earnedPaise / 100,
      payablePaise,
      payableRupees: payablePaise / 100,
      processingPayoutPaise: activePayoutPaise || processingPayoutPaise,
      processingPayoutRupees: (activePayoutPaise || processingPayoutPaise) / 100,
      paidOutPaise,
      paidOutRupees: paidOutPaise / 100,
      adjustmentsPaise,
      adjustmentsRupees: adjustmentsPaise / 100,
      totalNetLedgerPaise: awaitingPaise + earnedPaise + payablePaise + processingPayoutPaise,
    },
    recentEntries: entries.slice(0, 50).map((e) => ({
      id: e._id.toString(),
      orderId: e.order?.toString(),
      itemId: e.itemId?.toString(),
      type: e.type,
      amountPaise: e.amountPaise,
      amountRupees: e.amountPaise / 100,
      status: e.status,
      availableAt: e.availableAt,
      payoutId: e.payout?.toString() || null,
      createdAt: e.createdAt,
    })),
  };
}

/**
 * Admin: Create payout batch for a farmer.
 * Validates all selected entries are 'payable' and not yet in a payout.
 */
async function createPayout({ farmerId, entryIds, adminUserId, note = '' }) {
  if (!farmerId) throw new HttpError(400, 'farmerId is required');
  if (!Array.isArray(entryIds) || !entryIds.length) {
    throw new HttpError(400, 'entryIds must be a non-empty array');
  }

  // Find matching available entries
  const entries = await FarmerLedgerEntry.find(mongoose.trusted({
    _id: { $in: entryIds },
    farmer: farmerId,
    status: 'payable',
    payout: null,
  }));

  if (entries.length !== entryIds.length) {
    throw new HttpError(400, 'One or more selected entries are not eligible for payout (must be payable and unassigned)');
  }

  const totalPaise = entries.reduce((sum, e) => sum + Number(e.amountPaise), 0);
  if (totalPaise <= 0) {
    throw new HttpError(400, `Payout total must be positive (computed ${totalPaise} paise)`);
  }

  const payout = await Payout.create({
    farmer: farmerId,
    amountPaise: totalPaise,
    status: 'processing',
    method: 'bank_transfer',
    note: String(note || '').trim(),
    createdBy: adminUserId || null,
    entries: entryIds,
  });

  // Atomically assign entries to this payout
  await FarmerLedgerEntry.updateMany(
    mongoose.trusted({ _id: { $in: entryIds } }),
    { $set: { payout: payout._id, updatedAt: new Date() } }
  );

  await PaymentAuditLog.create({
    actor: adminUserId || 'system',
    action: 'payout_created',
    meta: {
      payoutId: payout._id,
      farmerId,
      amountPaise: totalPaise,
      entryCount: entryIds.length,
    },
  });

  return payout;
}

/**
 * Admin: Update payout status (mark 'paid' with UTR or 'failed').
 * If 'paid' -> entries transition to 'paid_out'.
 * If 'failed' -> entries return to 'payable' with payout unlinked.
 */
async function updatePayoutStatus(payoutId, { status, utr, note, adminUserId }) {
  if (!['paid', 'failed'].includes(status)) {
    throw new HttpError(400, 'Status must be either "paid" or "failed"');
  }

  if (status === 'paid' && !utr) {
    throw new HttpError(400, 'UTR number is required to mark a payout as paid');
  }

  // Atomic state guard: must be in 'processing' status
  const payout = await Payout.findOneAndUpdate(
    mongoose.trusted({ _id: payoutId, status: 'processing' }),
    {
      $set: {
        status,
        utr: utr ? String(utr).trim() : null,
        note: note ? String(note).trim() : '',
        updatedAt: new Date(),
      },
    },
    { new: true }
  );

  if (!payout) {
    throw new HttpError(400, 'Payout record not found or is no longer in "processing" status');
  }

  if (status === 'paid') {
    await FarmerLedgerEntry.updateMany(
      mongoose.trusted({ _id: { $in: payout.entries } }),
      { $set: { status: 'paid_out', updatedAt: new Date() } }
    );

    notify(
      payout.farmer,
      'Payout Transferred',
      `Your payout of ₹${(payout.amountPaise / 100).toFixed(2)} has been sent via bank transfer (UTR: ${payout.utr}).`
    ).catch(() => {});
  } else if (status === 'failed') {
    // Return entries back to payable
    await FarmerLedgerEntry.updateMany(
      mongoose.trusted({ _id: { $in: payout.entries } }),
      { $set: { status: 'payable', payout: null, updatedAt: new Date() } }
    );

    notify(
      payout.farmer,
      'Payout Failed',
      `A payout batch of ₹${(payout.amountPaise / 100).toFixed(2)} could not be completed and was returned to your payable balance.`
    ).catch(() => {});
  }

  await PaymentAuditLog.create({
    actor: adminUserId || 'system',
    action: `payout_${status}`,
    meta: {
      payoutId: payout._id,
      farmerId: payout.farmer,
      amountPaise: payout.amountPaise,
      utr: payout.utr,
    },
  });

  return payout;
}

module.exports = {
  recordOrderPaymentCapture,
  markFarmerItemsDelivered,
  promotePayable,
  recordRefundAdjustment,
  getFarmerEarnings,
  createPayout,
  updatePayoutStatus,
};
