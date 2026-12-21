const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const { auth, requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../utils/errors');
const settlementService = require('../services/settlementService');
const { Payout } = require('../models');

// Restrict all farmer routes to authenticated farmers
router.use(auth, requireRole('farmer'));

/**
 * GET /api/farmer/earnings
 * Six buckets: awaiting (pending), earned (on hold), payable (ready for payout),
 * processing payout, paid out, adjustments. Also includes recent ledger entries.
 */
router.get('/earnings', asyncHandler(async (req, res) => {
  const earnings = await settlementService.getFarmerEarnings(req.user.id);
  res.json({ success: true, ...earnings });
}));

/**
 * GET /api/farmer/payouts
 * History of payouts for this farmer with UTR numbers and status.
 */
router.get('/payouts', asyncHandler(async (req, res) => {
  const payouts = await Payout.find(mongoose.trusted({ farmer: req.user.id }))
    .sort({ createdAt: -1 })
    .lean();

  res.json({
    success: true,
    payouts: payouts.map((p) => ({
      id: p._id.toString(),
      amountPaise: p.amountPaise,
      amountRupees: p.amountPaise / 100,
      status: p.status,
      method: p.method,
      utr: p.utr,
      note: p.note,
      entriesCount: p.entries?.length || 0,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    })),
  });
}));

module.exports = router;
