const crypto = require('crypto');
const { Requirement, Product, FarmerProfile, CompanyProfile, MatchPlan, User } = require('../models');
const { HttpError, asyncHandler } = require('../utils/errors');
const { requireFields, positiveNumber, oneOf, isDate } = require('../utils/validate');
const { resolveCoordinates, haversineKm } = require('../utils/geo');
const { matchRequirement } = require('../services/matching');
const { createOrder, cancelRequirement } = require('../services/orderService');

function readBoolean(value, name) {
  if (value === undefined || value === null || value === '') return false;
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  throw new HttpError(400, `${name} must be true or false`);
}

function computeQuoteHash(allocations, totalCost, allowPartial) {
  const sorted = [...(allocations || [])]
    .map((a) => ({
      productId: String(a.productId || a.product || ''),
      allocatedKg: Number(a.allocatedKg || a.quantityKg || 0),
      pricePerKg: Number(a.pricePerKg || 0),
    }))
    .sort((a, b) => a.productId.localeCompare(b.productId));

  const payload = JSON.stringify({
    allocations: sorted,
    totalCost: Math.round(Number(totalCost || 0) * 100) / 100,
    allowPartial: Boolean(allowPartial),
  });

  return crypto.createHash('sha256').update(payload).digest('hex');
}

function escapeRegex(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const mapReq = (r) => ({
  id: r._id ? r._id.toString() : r.id,
  companyId: r.company ? (r.company._id ? r.company._id.toString() : r.company.toString()) : null,
  productName: r.productName,
  quantityKg: r.quantityKg,
  maxPricePerKg: r.maxPricePerKg,
  minGrade: r.minGrade,
  neededBy: r.neededBy,
  maxDistanceKm: r.maxDistanceKm,
  deliveryLocation: r.deliveryLocation,
  notes: r.notes,
  status: r.status,
  createdAt: r.createdAt,
});

exports.create = asyncHandler(async (req, res) => {
  const b = req.body;
  requireFields(b, ['productName', 'quantityKg', 'minGrade', 'neededBy', 'deliveryLocation']);
  if (!isDate(b.neededBy)) throw new HttpError(400, 'neededBy must be a date like 2026-10-20');
  const today = new Date().toISOString().slice(0, 10);
  if (process.env.NODE_ENV !== 'test' && b.neededBy < today) {
    throw new HttpError(400, 'neededBy cannot be in the past');
  }

  if (req.user.role === 'company') {
    const cp = await CompanyProfile.findOne({ user: req.user.id });
    if (!cp || !cp.gstVerified) {
      throw new HttpError(403, 'Your company profile must be GST-verified by an administrator to post requirements');
    }
  }
  const geo = resolveCoordinates(b.latitude, b.longitude, b.deliveryLocation);
  const geocoded = Boolean(geo.lat != null && geo.lng != null);
  const row = await Requirement.create({
    company: req.user.id,
    productName: String(b.productName).trim(),
    quantityKg: positiveNumber(b.quantityKg, 'quantityKg'),
    maxPricePerKg: b.maxPricePerKg ? positiveNumber(b.maxPricePerKg, 'maxPricePerKg') : null,
    minGrade: oneOf(b.minGrade, ['A', 'B', 'C'], 'minGrade'),
    neededBy: b.neededBy,
    maxDistanceKm: b.maxDistanceKm ? Number(b.maxDistanceKm) : null,
    deliveryLocation: String(b.deliveryLocation).trim(),
    latitude: geo.lat || null,
    longitude: geo.lng || null,
    notes: b.notes || null,
    status: 'open',
  });
  res.status(201).json({
    success: true,
    requirementId: row._id.toString(),
    geocoded,
    warning: (!geocoded && b.maxDistanceKm)
      ? 'Delivery location could not be automatically geocoded. Distance filtering may exclude candidate farms until a recognized city, pincode, or coordinates are provided.'
      : undefined,
  });
});

exports.list = asyncHandler(async (req, res) => {
  const query = req.user.role === 'admin' ? {} : { company: req.user.id };
  const rows = await Requirement.find(query).sort({ createdAt: -1 }).limit(200).lean();
  res.json({ success: true, requirements: rows.map(mapReq) });
});

async function loadOwned(req) {
  const row = await Requirement.findById(req.params.id).lean();
  if (!row) throw new HttpError(404, 'Requirement not found');
  if (req.user.role !== 'admin' && String(row.company) !== String(req.user.id)) throw new HttpError(403, 'Not your requirement');
  return row;
}

exports.getOne = asyncHandler(async (req, res) => {
  res.json({ success: true, requirement: mapReq(await loadOwned(req)) });
});

async function runMatch(row) {
  const blockedFarmers = await User.find({ role: 'farmer', status: 'blocked' }).select('_id').lean();
  const blockedFarmerIds = blockedFarmers.map((u) => u._id);

  const trimmedName = String(row.productName || '').trim();
  const words = trimmedName.split(/[\s,()\-]+/).filter((w) => w.length >= 2 && !['grade', 'kg', 'of'].includes(w.toLowerCase()));
  const escapedWords = words.map(escapeRegex);
  const nameRegexParts = escapedWords.length ? escapedWords.map((w) => `(^|\\s|\\b)${w}`).join('|') : escapeRegex(trimmedName);
  const nameQuery = { $regex: nameRegexParts, $options: 'i' };

  const products = await Product.find({
    status: 'active',
    quantityKg: { $gt: 0 },
    farmer: { $nin: blockedFarmerIds },
    name: nameQuery,
  }).populate({ path: 'farmer', select: 'firstName lastName' }).lean();

  const outOfStockCount = await Product.countDocuments({
    name: nameQuery,
    $or: [{ quantityKg: { $lte: 0 } }, { status: 'sold_out' }],
  });

  const inactiveCount = await Product.countDocuments({
    name: nameQuery,
    status: 'inactive',
  });

  const farmerUserIds = [...new Set(products.map((p) => (p.farmer && p.farmer._id ? String(p.farmer._id) : String(p.farmer))).filter(Boolean))];
  const profiles = await FarmerProfile.find({ user: { $in: farmerUserIds } }).lean();
  const profileMap = new Map(profiles.map((p) => [String(p.user), p]));

  const candidates = products.map((p) => {
    const fId = p.farmer && p.farmer._id ? String(p.farmer._id) : String(p.farmer);
    const profile = profileMap.get(fId);
    const user = p.farmer && typeof p.farmer === 'object' ? p.farmer : null;
    const farmerName = user ? `${user.firstName || ''} ${user.lastName || ''}`.trim() : 'Farmer';

    return {
      productId: String(p._id),
      farmerId: fId,
      farmerName,
      name: p.name,
      availableKg: p.quantityKg,
      pricePerKg: p.pricePerKg,
      grade: p.grade,
      availableFrom: p.availableFrom,
      rating: Number(profile?.avgRating || 0),
      location: p.location,
      distanceKm: row.latitude != null && row.longitude != null && p.latitude != null && p.longitude != null
        ? haversineKm(row.latitude, row.longitude, p.latitude, p.longitude)
        : null,
    };
  });

  return matchRequirement(
    {
      productName: row.productName,
      quantityKg: row.quantityKg,
      maxPricePerKg: row.maxPricePerKg,
      minGrade: row.minGrade,
      neededBy: row.neededBy,
      maxDistanceKm: row.maxDistanceKm,
    },
    candidates,
    new Date().toISOString().slice(0, 10),
    { outOfStockCount, inactiveCount }
  );
}

exports.match = asyncHandler(async (req, res) => {
  const row = await loadOwned(req);
  const result = await runMatch(row);
  const allowPartial = readBoolean(req.body?.allowPartial ?? req.query?.allowPartial, 'allowPartial');
  const quoteHash = computeQuoteHash(result.plan.allocations, result.plan.totalCost, allowPartial);
  const quoteExpiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();

  res.json({
    success: true,
    requirement: mapReq(row),
    candidatesFound: result.candidatesFound,
    topCandidates: result.ranked.slice(0, 20),
    plan: result.plan,
    diagnostics: result.diagnostics,
    quoteHash,
    quoteExpiresAt,
  });
});

exports.confirm = asyncHandler(async (req, res) => {
  const { quoteHash } = req.body || {};
  const allowPartial = readBoolean(req.body?.allowPartial, 'allowPartial');
  if (!quoteHash) {
    throw new HttpError(400, 'quoteHash is required for confirming bulk requirements');
  }

  if (req.user.role === 'company') {
    const cp = await CompanyProfile.findOne({ user: req.user.id });
    const requireGst = process.env.REQUIRE_GST_VERIFIED_FOR_BULK !== 'false';
    if (requireGst && (!cp || !cp.gstVerified)) {
      throw new HttpError(403, 'Your company profile must be GST-verified by an administrator to confirm bulk orders');
    }
  }

  // Atomic requirement status lock to prevent concurrent double-confirm race conditions
  const query = { _id: req.params.id, status: 'open' };
  if (req.user.role !== 'admin') query.company = req.user.id;

  const row = await Requirement.findOneAndUpdate(query, { status: 'confirmed' }, { new: false }).lean();
  if (!row) {
    const existing = await Requirement.findById(req.params.id).lean();
    if (!existing) throw new HttpError(404, 'Requirement not found');
    if (req.user.role !== 'admin' && String(existing.company) !== String(req.user.id)) {
      throw new HttpError(403, 'Not your requirement');
    }
    throw new HttpError(400, `Requirement is already ${existing.status}`);
  }

  let matchPlan = null;
  try {
    const { plan } = await runMatch(row);
    if (!plan.allocations.length) throw new HttpError(409, 'No suitable farmers found right now');
    if (!plan.fulfilled && !allowPartial) {
      throw new HttpError(409, `Only ${plan.allocatedKg} of ${plan.requiredKg} kg is available. Send allowPartial=true to accept a partial supply`);
    }

    // Verify quote drift against the live market calculation
    const currentHash = computeQuoteHash(plan.allocations, plan.totalCost, allowPartial);
    if (currentHash !== quoteHash) {
      const err = new HttpError(409, 'Plan has changed due to inventory or price updates. Please review and confirm the updated quote.');
      err.newQuote = {
        plan,
        quoteHash: currentHash,
        quoteExpiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
      };
      throw err;
    }

    // Re-check requirement.maxPricePerKg against live prices at reservation time
    if (row.maxPricePerKg) {
      for (const alloc of plan.allocations) {
        if (alloc.pricePerKg > row.maxPricePerKg) {
          throw new HttpError(409, `Product "${alloc.name || row.productName}" price (INR ${alloc.pricePerKg}/kg) exceeds maximum allowed price of INR ${row.maxPricePerKg}/kg`);
        }
      }
    }

    // 1. Create persistent MatchPlan document
    matchPlan = await MatchPlan.create({
      requirement: row._id,
      company: req.user.id,
      requestedKg: plan.requiredKg || row.quantityKg,
      allocatedKg: plan.allocatedKg,
      shortfallKg: plan.shortfallKg || 0,
      fulfilled: plan.fulfilled,
      totalCost: plan.totalCost || 0,
      status: 'confirmed',
      allocations: plan.allocations.map((a) => ({
        product: a.productId,
        farmer: a.farmerId,
        farmerName: a.farmerName || '',
        productName: a.name || row.productName,
        allocatedKg: a.allocatedKg,
        pricePerKg: a.pricePerKg,
        distanceKm: a.distanceKm,
        score: a.score || 0,
        deliveryLocation: row.deliveryLocation || '',
      })),
    });

    // 2. Create Bulk Order referencing MatchPlan (all-or-nothing reservation done in createOrder)
    const order = await createOrder({
      buyerId: req.user.id,
      orderType: 'bulk',
      requirementId: row._id,
      matchPlanId: matchPlan._id,
      planId: matchPlan._id.toString(),
      deliveryAddress: row.deliveryLocation,
      deliveryLat: row.latitude,
      deliveryLng: row.longitude,
      items: plan.allocations.map((a) => ({ productId: a.productId, quantityKg: a.allocatedKg })),
    });

    res.status(201).json({
      success: true,
      ...order,
      fulfilled: plan.fulfilled,
      shortfallKg: plan.shortfallKg || 0,
      payableAmount: plan.totalCost,
      planId: matchPlan._id.toString(),
      matchPlanId: matchPlan._id.toString(),
    });
  } catch (err) {
    // Revert requirement status and cleanup orphaned MatchPlan on failure
    await Requirement.findByIdAndUpdate(row._id, { status: 'open' });
    if (matchPlan) {
      await MatchPlan.deleteOne({ _id: matchPlan._id }).catch(() => {});
    }
    throw err;
  }
});

exports.cancel = asyncHandler(async (req, res) => {
  const result = await cancelRequirement({
    requirementId: req.params.id,
    actorId: req.user.id,
    actorRole: req.user.role,
    reason: (req.body && req.body.reason) || 'requirement_cancelled',
  });
  res.json({ success: true, ...result });
});
