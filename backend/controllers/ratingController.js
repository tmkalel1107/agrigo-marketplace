const mongoose = require('mongoose');
const { Rating, Order, FarmerProfile, User } = require('../models');
const { HttpError, asyncHandler } = require('../utils/errors');
const { requireFields } = require('../utils/validate');
const { notify } = require('../services/notify');

const score = (v, name) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 5) throw new HttpError(400, `${name} must be a whole number from 1 to 5`);
  return n;
};

/** POST /api/ratings - buyer/company rates a farmer after that farmer's part was delivered */
exports.create = asyncHandler(async (req, res) => {
  requireFields(req.body, ['orderId', 'farmerId', 'quality', 'communication', 'reliability']);
  const b = req.body;

  if (!mongoose.Types.ObjectId.isValid(b.farmerId)) {
    throw new HttpError(400, 'Invalid farmer ID format');
  }
  if (!mongoose.Types.ObjectId.isValid(b.orderId)) {
    throw new HttpError(400, 'Invalid order ID format');
  }

  const q = score(b.quality, 'quality');
  const c = score(b.communication, 'communication');
  const r = score(b.reliability, 'reliability');
  const overall = Math.round(((q + c + r) / 3) * 100) / 100;

  // 1. Verify order exists for buyer and contains delivered item from this specific farmer
  const order = await Order.findOne({ _id: b.orderId, buyer: req.user.id });
  if (!order) {
    throw new HttpError(404, 'Order not found (or does not belong to you)');
  }

  const deliveredItem = order.items.find(
    (it) => String(it.farmer) === String(b.farmerId) && it.farmerStatus === 'delivered'
  );
  if (!deliveredItem) {
    throw new HttpError(400, 'You can only rate a farmer after their produce in your order was delivered');
  }

  // 2. Prevent duplicate ratings (also protected by unique index)
  const existing = await Rating.findOne({
    order: b.orderId,
    farmer: b.farmerId,
    buyer: req.user.id,
  });
  if (existing) {
    throw new HttpError(409, 'You have already rated this farmer for this order');
  }

  // 3. Create rating
  await Rating.create({
    order: b.orderId,
    farmer: b.farmerId,
    buyer: req.user.id,
    quality: q,
    communication: c,
    reliability: r,
    overall,
    comment: (b.comment || '').trim().slice(0, 500) || null,
  });

  // 4. Update farmer aggregate rating in FarmerProfile
  const farmerObjId = new mongoose.Types.ObjectId(String(b.farmerId));
  const stats = await Rating.aggregate([
    { $match: { farmer: farmerObjId } },
    { $group: { _id: '$farmer', avgRating: { $avg: '$overall' }, count: { $sum: 1 } } },
  ]);

  if (stats.length) {
    const avgRating = Math.round(stats[0].avgRating * 10) / 10;
    const ratingCount = stats[0].count;
    await FarmerProfile.findOneAndUpdate(
      { user: b.farmerId },
      { $set: { avgRating, ratingCount } }
    );
  }

  // 5. Send notification to farmer (best effort)
  notify(b.farmerId, 'New rating received', `You received a ${overall}/5 star rating for order #${b.orderId}.`).catch(() => {});

  res.status(201).json({ success: true, overall });
});

/** GET /api/ratings/farmer/:id - public */
exports.forFarmer = asyncHandler(async (req, res) => {
  const farmerId = req.params.id;
  const farmer = await User.findOne({ _id: farmerId, role: 'farmer' });
  if (!farmer) throw new HttpError(404, 'Farmer not found');

  const profile = (await FarmerProfile.findOne({ user: farmerId }).lean()) || {};
  const ratings = await Rating.find({ farmer: farmerId })
    .populate('buyer', 'firstName lastName')
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();

  const formattedRatings = ratings.map((r) => ({
    quality: r.quality,
    communication: r.communication,
    reliability: r.reliability,
    overall: r.overall,
    comment: r.comment,
    createdAt: r.createdAt,
    buyerFirstName: r.buyer?.firstName || 'Buyer',
  }));

  res.json({
    success: true,
    avgRating: Number(profile.avgRating || 0),
    ratingCount: profile.ratingCount || 0,
    ratings: formattedRatings,
  });
});
