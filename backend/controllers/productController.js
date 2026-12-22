const { Product, FarmerProfile, User, MembershipSubscription } = require('../models');
const { HttpError, asyncHandler } = require('../utils/errors');
const { requireFields, positiveNumber, oneOf, isDate } = require('../utils/validate');
const { resolveCoordinates, haversineKm } = require('../utils/geo');
const { resolveProductImage, looksLikeLegacyCropAsset } = require('../utils/productImages');
const { notify } = require('../services/notify');

function escapeRegex(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const CATEGORIES = ['vegetables', 'fruits', 'grains', 'pulses', 'oilseeds', 'other'];

async function hydrateFarmerProfiles(products) {
  if (!products || !products.length) return products;
  const farmerUserIds = [...new Set(products.map((p) => {
    if (p.farmer && p.farmer._id) return String(p.farmer._id);
    if (p.farmer) return String(p.farmer);
    return null;
  }).filter(Boolean))];

  const profiles = await FarmerProfile.find({ user: { $in: farmerUserIds } }).lean();
  const profileMap = new Map(profiles.map((p) => [String(p.user), p]));

  return products.map((p) => {
    const fId = p.farmer && p.farmer._id ? String(p.farmer._id) : (p.farmer ? String(p.farmer) : null);
    const profile = fId ? profileMap.get(fId) : null;
    const user = p.farmer && typeof p.farmer === 'object' ? p.farmer : null;
    const farmerName = user ? `${user.firstName || ''} ${user.lastName || ''}`.trim() : 'Farmer';

    return {
      ...p,
      farmerName,
      farmerRating: profile ? Number(profile.avgRating || 0) : 0,
      farmerRatingCount: profile ? Number(profile.ratingCount || 0) : 0,
      farmerVerified: profile ? Boolean(profile.verified) : false,
    };
  });
}

const mapProduct = (r) => ({
  id: r._id ? r._id.toString() : r.id,
  farmerId: r.farmer ? (r.farmer._id ? r.farmer._id.toString() : r.farmer.toString()) : null,
  farmerName: r.farmerName !== undefined ? r.farmerName : (r.farmer && r.farmer.firstName ? `${r.farmer.firstName} ${r.farmer.lastName || ''}`.trim() : ''),
  farmerRating: Number(r.farmerRating !== undefined ? r.farmerRating : (r.farmer && r.farmer.avgRating ? r.farmer.avgRating : 0)),
  farmerRatingCount: Number(r.farmerRatingCount !== undefined ? r.farmerRatingCount : (r.farmer && r.farmer.ratingCount ? r.farmer.ratingCount : 0)),
  farmerVerified: Boolean(r.farmerVerified),
  name: r.name,
  category: r.category,
  quantityKg: r.quantityKg,
  pricePerKg: r.pricePerKg,
  grade: r.grade,
  availableFrom: r.availableFrom,
  location: r.location,
  latitude: r.latitude,
  longitude: r.longitude,
  description: r.description,
  imageUrl: r.imageUrl && !looksLikeLegacyCropAsset(r.imageUrl) ? r.imageUrl : resolveProductImage(r.name),
  status: r.status,
  distanceKm: r.distanceKm === undefined ? null : r.distanceKm,
});

exports.search = asyncHandler(async (req, res) => {
  const q = req.query;
  const blockedFarmers = await User.find({ role: 'farmer', status: 'blocked' }).select('_id').lean();
  const blockedFarmerIds = blockedFarmers.map((u) => u._id);

  const filter = { status: 'active', quantityKg: { $gt: 0 }, farmer: { $nin: blockedFarmerIds } };

  if (q.q && typeof q.q === 'string') filter.name = { $regex: escapeRegex(q.q), $options: 'i' };
  if (q.category && typeof q.category === 'string' && q.category.trim() !== '') {
    const cat = q.category.trim();
    filter.category = CATEGORIES.includes(cat) ? cat : '__none__';
  }
  if (q.minPrice && !isNaN(Number(q.minPrice))) filter.pricePerKg = { ...(filter.pricePerKg || {}), $gte: Number(q.minPrice) };
  if (q.maxPrice && !isNaN(Number(q.maxPrice))) filter.pricePerKg = { ...(filter.pricePerKg || {}), $lte: Number(q.maxPrice) };
  if (q.minQty && !isNaN(Number(q.minQty))) filter.quantityKg = { ...(filter.quantityKg || {}), $gte: Number(q.minQty) };
  
  if (q.grade && typeof q.grade === 'string') {
    const gradeRank = { C: 1, B: 2, A: 3 };
    const minRank = gradeRank[q.grade.trim().toUpperCase()] || 1;
    filter.grade = { $in: Object.entries(gradeRank).filter(([, r]) => r >= minRank).map(([g]) => g) };
  }
  if (q.availableBefore && isDate(q.availableBefore)) filter.availableFrom = { $lte: q.availableBefore };

  const sortMap = {
    price: { pricePerKg: 1 },
    newest: { createdAt: -1 },
    quantity: { quantityKg: -1 },
  };
  const sort = sortMap[q.sort] || { createdAt: -1 };

  let origin = resolveCoordinates(q.lat, q.lng, q.location);
  if (origin.lat == null || origin.lng == null) origin = null;

  const needsInMemoryProcessing = q.sort === 'distance' || q.sort === 'rating' || Boolean(q.maxDistance) || Boolean(q.minRating);

  // Approach: If in-memory distance or rating filtering/sorting is requested, query candidates
  // up to 1000 records so distance/rating filters and ordering apply to the entire active candidate pool
  // BEFORE pagination. Otherwise, sort and cap in MongoDB.
  let query = Product.find(filter).populate({ path: 'farmer', select: 'firstName lastName' });
  if (!needsInMemoryProcessing) {
    query = query.sort(sort).limit(1000);
  } else {
    query = query.limit(1000);
  }

  const rows = await query.lean();

  const hydrated = await hydrateFarmerProfiles(rows);

  let list = hydrated.map((r) => ({
    ...r,
    distanceKm: origin && r.latitude != null && r.longitude != null ? haversineKm(origin.lat, origin.lng, r.latitude, r.longitude) : null,
  }));

  if (q.minRating) list = list.filter((r) => Number(r.farmerRating || 0) >= Number(q.minRating));
  if (q.maxDistance && origin) list = list.filter((r) => r.distanceKm !== null && r.distanceKm <= Number(q.maxDistance));
  if (q.sort === 'rating') list.sort((a, b) => (b.farmerRating || 0) - (a.farmerRating || 0));
  if (q.sort === 'distance' && origin) list.sort((a, b) => (a.distanceKm ?? 1e9) - (b.distanceKm ?? 1e9));

  // Pagination support (page >= 1, limit <= 100)
  const page = Math.max(1, parseInt(q.page, 10) || 1);
  const rawLimit = parseInt(q.limit, 10);
  const limit = Math.min(100, Math.max(1, isNaN(rawLimit) ? (q.page ? 20 : 100) : rawLimit));

  const totalCount = list.length;
  const startIndex = (page - 1) * limit;
  const paginatedList = list.slice(startIndex, startIndex + limit);

  res.json({
    success: true,
    count: paginatedList.length,
    totalCount,
    page,
    limit,
    totalPages: Math.ceil(totalCount / limit) || 1,
    products: paginatedList.map(mapProduct),
  });
});

exports.getOne = asyncHandler(async (req, res) => {
  const row = await Product.findById(req.params.id)
    .populate({ path: 'farmer', select: 'firstName lastName status' })
    .lean();
  if (!row || row.status === 'inactive' || (row.farmer && row.farmer.status === 'blocked')) throw new HttpError(404, 'Product not found');
  const [hydrated] = await hydrateFarmerProfiles([row]);
  res.json({ success: true, product: mapProduct(hydrated) });
});

exports.mine = asyncHandler(async (req, res) => {
  const rows = await Product.find({ farmer: req.user.id, status: { $ne: 'inactive' } })
    .sort({ createdAt: -1 })
    .populate({ path: 'farmer', select: 'firstName lastName' })
    .lean();
  const hydrated = await hydrateFarmerProfiles(rows);
  res.json({ success: true, products: hydrated.map(mapProduct) });
});

function readProductBody(b) {
  requireFields(b, ['name', 'category', 'quantityKg', 'pricePerKg', 'grade', 'availableFrom']);
  if (!isDate(b.availableFrom)) throw new HttpError(400, 'availableFrom must be a date like 2026-10-15');
  const today = new Date().toISOString().slice(0, 10);
  if (process.env.NODE_ENV !== 'test' && b.availableFrom < today) {
    throw new HttpError(400, 'availableFrom cannot be in the past');
  }

  let sanitizedImageUrl = null;
  if (b.imageUrl !== undefined && b.imageUrl !== null) {
    if (typeof b.imageUrl !== 'string') {
      throw new HttpError(400, 'imageUrl must be a string');
    }
    const trimmed = b.imageUrl.trim();
    if (trimmed === '') {
      sanitizedImageUrl = null;
    } else if (trimmed.startsWith('/') || /^https:\/\//i.test(trimmed) || /^data:image\/(jpeg|png|webp);base64,/i.test(trimmed)) {
      if (trimmed.startsWith('data:') && trimmed.length > 6_000_000) throw new HttpError(400, 'Crop image is too large after compression');
      sanitizedImageUrl = trimmed;
    } else {
      throw new HttpError(400, 'imageUrl must be a local path, HTTPS URL, or supported image upload');
    }
  }

  return {
    name: String(b.name).trim(),
    category: oneOf(b.category, CATEGORIES, 'category'),
    quantityKg: positiveNumber(b.quantityKg, 'quantityKg'),
    pricePerKg: positiveNumber(b.pricePerKg, 'pricePerKg'),
    grade: oneOf(b.grade, ['A', 'B', 'C'], 'grade'),
    availableFrom: b.availableFrom,
    description: b.description || null,
    imageUrl: sanitizedImageUrl && !looksLikeLegacyCropAsset(sanitizedImageUrl) ? sanitizedImageUrl : resolveProductImage(b.name),
  };
}

exports.create = asyncHandler(async (req, res) => {
  const farmerProfile = await FarmerProfile.findOne({ user: req.user.id });
  if (!farmerProfile || !farmerProfile.verified) {
    throw new HttpError(403, 'Your farmer account must be verified by an administrator to list products');
  }
  const p = readProductBody(req.body);
  const location = (req.body.location || farmerProfile?.location || '').trim();
  const geo = resolveCoordinates(
    req.body.latitude,
    req.body.longitude,
    location
  );
  const fallbackGeo = (geo.lat == null && geo.lng == null)
    ? { lat: farmerProfile?.latitude, lng: farmerProfile?.longitude }
    : geo;

  const product = await Product.create({
    farmer: req.user.id,
    name: p.name,
    category: p.category,
    quantityKg: p.quantityKg,
    pricePerKg: p.pricePerKg,
    grade: p.grade,
    availableFrom: p.availableFrom,
    location,
    latitude: fallbackGeo.lat ?? null,
    longitude: fallbackGeo.lng ?? null,
    description: p.description,
    imageUrl: p.imageUrl,
    status: 'active',
  });

  // Fresh+ buyers receive an in-app early harvest alert when a new listing goes live.
  // Notification failures must never block a farmer from publishing a valid listing.
  try {
    const premiumBuyerIds = await MembershipSubscription.find({
      role: 'buyer',
      status: { $in: ['authenticated', 'active'] },
    }).distinct('user');
    await Promise.allSettled(premiumBuyerIds.map((buyerId) => notify(
      buyerId,
      'Fresh+ early harvest alert',
      `${product.name} is newly available from a verified AgriGo farmer. Open the marketplace to view it first.`
    )));
  } catch (notificationError) {
    console.warn('Premium harvest alert delivery failed:', notificationError.message);
  }

  res.status(201).json({ success: true, productId: product._id.toString() });
});

exports.update = asyncHandler(async (req, res) => {
  const existing = await Product.findOne({ _id: req.params.id, farmer: req.user.id });
  if (!existing) throw new HttpError(404, 'Product not found (or it is not yours)');

  const p = readProductBody(req.body);
  const location = req.body.location !== undefined ? String(req.body.location).trim() : existing.location;
  const geo = resolveCoordinates(req.body.latitude, req.body.longitude, location);
  const hasExpectedQuantity = req.body.prevQuantityKg !== undefined;
  const prevQty = hasExpectedQuantity ? Number(req.body.prevQuantityKg) : Number(existing.quantityKg);
  if (!Number.isFinite(prevQty) || prevQty < 0) {
    throw new HttpError(400, 'prevQuantityKg must be a valid non-negative number');
  }
  const diff = p.quantityKg - prevQty;

  const updateOps = {
    $set: {
      name: p.name,
      category: p.category,
      pricePerKg: p.pricePerKg,
      grade: p.grade,
      availableFrom: p.availableFrom,
      description: p.description,
      imageUrl: p.imageUrl,
      location,
      latitude: geo.lat ?? existing.latitude ?? null,
      longitude: geo.lng ?? existing.longitude ?? null,
    },
  };

  // Quantity edits are applied as a delta from the quantity the farmer last
  // saw. This preserves stock sold by a buyer while the edit form was open.
  // Decreases remain guarded atomically so inventory can never go negative.
  if (diff !== 0) updateOps.$inc = { quantityKg: diff };

  const filter = { _id: req.params.id, farmer: req.user.id };
  if (diff < 0) filter.quantityKg = { $gte: -diff };

  const updated = await Product.findOneAndUpdate(
    filter,
    updateOps,
    { new: true, runValidators: true }
  );

  if (!updated) {
    const current = await Product.findOne({ _id: req.params.id, farmer: req.user.id });
    if (!current) throw new HttpError(404, 'Product not found (or it is not yours)');
    throw new HttpError(409, 'Stock changed, reload and try again');
  }

  const finalStatus = updated.status === 'inactive' ? 'inactive' : (updated.quantityKg > 0 ? 'active' : 'sold_out');
  if (updated.status !== finalStatus) {
    await Product.updateOne({ _id: req.params.id }, { $set: { status: finalStatus } });
  }

  res.json({ success: true });
});

exports.remove = asyncHandler(async (req, res) => {
  const updated = await Product.updateOne({ _id: req.params.id, farmer: req.user.id }, { status: 'inactive' });
  if (!updated.matchedCount) throw new HttpError(404, 'Product not found (or it is not yours)');
  res.json({ success: true });
});

exports.mapProduct = mapProduct;
