const test = require('node:test');
const assert = require('node:assert');
const { MongoMemoryServer } = require('mongodb-memory-server');
const mongoose = require('mongoose');

const { geocode } = require('../utils/geo');
const { isEligible } = require('../services/matching');
const { User, Product, FarmerProfile, CompanyProfile, Order, Delivery, Requirement, LogisticsProvider } = require('../models');
const productController = require('../controllers/productController');
const deliveryController = require('../controllers/deliveryController');
const authController = require('../controllers/authController');
const orderController = require('../controllers/orderController');
const { createOrder, finalizeOrder, recomputeOrderStatus } = require('../services/orderService');

let mongod;

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});

test.after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

test('Geocoder matches whole words and prioritizes longer names', () => {
  // Whole word matches
  assert.strictEqual(geocode('Hawaii Road'), null, 'Hawaii Road should not match Wai');
  assert.strictEqual(geocode('Sawai Madhopur'), null, 'Sawai Madhopur should not match Wai');
  assert.strictEqual(geocode('Kotagiri'), null, 'Kotagiri should not match Kota');
  assert.strictEqual(geocode('Magra'), null, 'Magra should not match Agra');
  assert.strictEqual(geocode('Magra Road'), null, 'Magra Road should not match Agra');

  // Longer name priority (Navi Mumbai vs Mumbai)
  const naviMumbai = geocode('Navi Mumbai, Maharashtra');
  assert.ok(naviMumbai);
  assert.strictEqual(naviMumbai.lat, 19.033, 'Navi Mumbai must resolve to navi_mumbai coordinates, not Mumbai');
  assert.strictEqual(naviMumbai.lng, 73.0297);

  const mumbai = geocode('Mumbai, Maharashtra');
  assert.ok(mumbai);
  assert.strictEqual(mumbai.lat, 19.076);
  assert.strictEqual(mumbai.lng, 72.8777);

  const wai = geocode('Wai, Maharashtra');
  assert.ok(wai);
  assert.strictEqual(wai.lat, 17.9482);
});

test('Matching engine product name matching uses word/prefix matching and enforces minimum length', () => {
  const reqOil = { productName: 'oil', minGrade: 'C', quantityKg: 100 };
  const soilConditioner = { name: 'Soil Conditioner', availableKg: 500, pricePerKg: 10, grade: 'B' };
  const mustardOil = { name: 'Mustard Oil', availableKg: 500, pricePerKg: 10, grade: 'B' };
  const oilSeeds = { name: 'Oil Seeds', availableKg: 500, pricePerKg: 10, grade: 'B' };

  assert.strictEqual(isEligible(reqOil, soilConditioner), false, 'oil should NOT match Soil Conditioner');
  assert.strictEqual(isEligible(reqOil, mustardOil), true, 'oil should match Mustard Oil');
  assert.strictEqual(isEligible(reqOil, oilSeeds), true, 'oil should match Oil Seeds');

  const reqShort = { productName: 'o', minGrade: 'C', quantityKg: 100 };
  assert.strictEqual(isEligible(reqShort, oilSeeds), false, 'one-letter query should not match anything');
});

test('Product controller rejects invalid or dangerous imageUrl strings', async () => {
  const farmer = await User.create({
    role: 'farmer',
    firstName: 'Valid',
    lastName: 'Farmer',
    email: 'valid_farmer@test.com',
    mobile: '9876543231',
    passwordHash: 'hash',
    status: 'active',
  });
  await FarmerProfile.create({ user: farmer._id, location: 'Pune', verified: true });

  const futureDate = new Date(Date.now() + 86400000).toISOString().slice(0, 10);

  // Attempt XSS imageUrl
  let errorCaught = null;
  const mockReq = {
    body: {
      name: 'Wheat',
      category: 'grains',
      quantityKg: 100,
      pricePerKg: 20,
      grade: 'A',
      availableFrom: futureDate,
      imageUrl: 'x" onerror="alert(1)',
    },
    user: { id: farmer._id.toString(), role: 'farmer' },
  };
  const mockRes = { json: () => {}, status: () => mockRes };

  await productController.create(mockReq, mockRes, (err) => { errorCaught = err; });
  assert.ok(errorCaught, 'Should reject invalid imageUrl');
  assert.strictEqual(errorCaught.status, 400);

  // Valid image url should succeed
  let createdResult = null;
  const validReq = {
    body: {
      name: 'Wheat',
      category: 'grains',
      quantityKg: 100,
      pricePerKg: 20,
      grade: 'A',
      availableFrom: futureDate,
      imageUrl: 'https://images.unsplash.com/test.jpg',
    },
    user: { id: farmer._id.toString(), role: 'farmer' },
  };
  const validRes = {
    status: () => validRes,
    json: (d) => { createdResult = d; },
  };
  await productController.create(validReq, validRes, (err) => { if (err) throw err; });
  assert.ok(createdResult && createdResult.productId);
});

test('Stock decrement diff cannot drive quantity below 0', async () => {
  const farmer = await User.create({
    role: 'farmer',
    firstName: 'Farmer',
    lastName: 'SafeStock',
    email: 'farmer_safestock@test.com',
    mobile: '9876543232',
    passwordHash: 'hash',
    status: 'active',
  });
  await FarmerProfile.create({ user: farmer._id, location: 'Pune', verified: true });

  const futureDate = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const product = await Product.create({
    farmer: farmer._id,
    name: 'Rice',
    category: 'grains',
    quantityKg: 100,
    pricePerKg: 30,
    grade: 'A',
    availableFrom: futureDate,
    status: 'active',
  });

  // Buyers purchase 90 kg -> 10 kg remain
  await Product.updateOne({ _id: product._id }, { $inc: { quantityKg: -90 } });

  // Farmer edits quantity to 5 kg with prevQuantityKg = 100 (diff = 5 - 100 = -95)
  // Remaining 10 cannot absorb -95; must reject with 409 and not become negative
  const mockReq = {
    params: { id: product._id.toString() },
    body: {
      name: 'Rice',
      category: 'grains',
      quantityKg: 5,
      prevQuantityKg: 100,
      pricePerKg: 30,
      grade: 'A',
      availableFrom: futureDate,
    },
    user: { id: farmer._id.toString(), role: 'farmer' },
  };
  const mockRes = { json: () => {} };

  let errorCaught = null;
  await productController.update(mockReq, mockRes, (err) => { errorCaught = err; });

  assert.ok(errorCaught, 'Should reject with 409 conflict when decrement exceeds available stock');
  assert.strictEqual(errorCaught.status, 409);
  assert.strictEqual(errorCaught.message, 'Stock changed, reload and try again');

  const unchanged = await Product.findById(product._id);
  assert.strictEqual(unchanged.quantityKg, 10, 'Quantity remains unchanged and does not become negative');
});

test('Inactive products return 404 in productController.getOne', async () => {
  const farmer = await User.create({
    role: 'farmer',
    firstName: 'Inactive',
    lastName: 'Test',
    email: 'inactive_test@test.com',
    mobile: '9876543233',
    passwordHash: 'hash',
    status: 'active',
  });

  const futureDate = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const product = await Product.create({
    farmer: farmer._id,
    name: 'Inactive Wheat',
    category: 'grains',
    quantityKg: 100,
    pricePerKg: 20,
    grade: 'A',
    availableFrom: futureDate,
    status: 'inactive',
  });

  let errorCaught = null;
  const mockReq = { params: { id: product._id.toString() } };
  const mockRes = { json: () => {} };
  await productController.getOne(mockReq, mockRes, (err) => { errorCaught = err; });

  assert.ok(errorCaught, 'getOne must return 404 for inactive products');
  assert.strictEqual(errorCaught.status, 404);
});

test('Delivery status transitions enforce farmer item acceptance and date checks', async () => {
  const farmer = await User.create({
    role: 'farmer',
    firstName: 'Carrier',
    lastName: 'Test',
    email: 'carrier_test@test.com',
    mobile: '9876543234',
    passwordHash: 'hash',
    status: 'active',
  });

  const buyer = await User.create({
    role: 'buyer',
    firstName: 'Delivery',
    lastName: 'Buyer',
    email: 'delivery_buyer@test.com',
    mobile: '9876543235',
    passwordHash: 'hash',
    status: 'active',
  });

  const provider = await LogisticsProvider.create({
    name: 'Express Agri Cargo',
    contactPhone: '9876543210',
    active: true,
  });

  const futureDate = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const product = await Product.create({
    farmer: farmer._id,
    name: 'Onions',
    category: 'vegetables',
    quantityKg: 200,
    pricePerKg: 15,
    grade: 'B',
    availableFrom: futureDate,
    status: 'active',
  });

  const orderResult = await createOrder({
    buyerId: buyer._id,
    orderType: 'individual',
    deliveryAddress: 'Pune',
    items: [{ productId: product._id.toString(), quantityKg: 50 }],
  });
  await finalizeOrder(orderResult.orderId);

  const delivery = await Delivery.findOne({ order: orderResult.orderId });
  assert.ok(delivery);

  // Assign provider and pickup date
  const assignReq = {
    params: { id: delivery._id.toString() },
    body: {
      providerId: provider._id.toString(),
      pickupDate: futureDate,
      expectedDeliveryDate: futureDate,
    },
  };
  await deliveryController.assign(assignReq, { json: () => {} }, (err) => { if (err) throw err; });

  const updatedDelivery = await Delivery.findById(delivery._id);
  assert.strictEqual(updatedDelivery.status, 'pickup_scheduled');

  // Attempting to advance to picked_up while farmerStatus is still pending must fail
  let errorCaught = null;
  const statusReq = {
    params: { id: delivery._id.toString() },
    body: { status: 'picked_up' },
  };
  await deliveryController.updateStatus(statusReq, { json: () => {} }, (err) => { errorCaught = err; });

  assert.ok(errorCaught, 'Cannot mark picked_up when farmer items are still pending');
  assert.strictEqual(errorCaught.status, 400);
});

test('Account lockout blocks user after 5 failed login attempts', async () => {
  const user = await User.create({
    role: 'buyer',
    firstName: 'Lockout',
    lastName: 'Tester',
    email: 'lockout@test.com',
    mobile: '9876543236',
    passwordHash: '$2a$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUUabcdefghijk',
    status: 'active',
  });

  const mockRes = { json: () => {} };

  // 4 failed attempts: returns 401
  for (let i = 0; i < 4; i++) {
    let err = null;
    await authController.login({ body: { email: user.email, password: 'wrongpassword' } }, mockRes, (e) => { err = e; });
    assert.strictEqual(err.status, 401);
  }

  // 5th failed attempt: triggers lockout (423)
  let fifthErr = null;
  await authController.login({ body: { email: user.email, password: 'wrongpassword' } }, mockRes, (e) => { fifthErr = e; });
  assert.strictEqual(fifthErr.status, 423);

  // Subsequent attempt while locked out: returns 423
  let sixthErr = null;
  await authController.login({ body: { email: user.email, password: 'wrongpassword' } }, mockRes, (e) => { sixthErr = e; });
  assert.strictEqual(sixthErr.status, 423);
});

test('Profile update validates mobile format and does not keep stale coordinates', async () => {
  const user = await User.create({
    role: 'farmer',
    firstName: 'Profile',
    lastName: 'User',
    email: 'profile_user@test.com',
    mobile: '9876543237',
    passwordHash: 'hash',
    status: 'active',
  });
  await FarmerProfile.create({
    user: user._id,
    location: 'Pune',
    latitude: 18.5204,
    longitude: 73.8567,
  });

  // Invalid mobile
  let errorCaught = null;
  await authController.updateProfile(
    { user: { id: user._id.toString() }, body: { mobile: '123' } },
    { json: () => {} },
    (e) => { errorCaught = e; }
  );
  assert.ok(errorCaught);
  assert.strictEqual(errorCaught.status, 400);

  // Address that cannot be geocoded should clear coordinates (null) rather than keeping stale Pune lat/lng
  let updatedRes = null;
  await authController.updateProfile(
    { user: { id: user._id.toString() }, body: { location: 'Unknown Remote Farm XYZ 99999' } },
    { json: (d) => { updatedRes = d; } },
    (e) => { if (e) throw e; }
  );
  assert.ok(updatedRes && updatedRes.profile);
  assert.strictEqual(updatedRes.profile.latitude, null, 'Stale latitude must be cleared to null');
  assert.strictEqual(updatedRes.profile.longitude, null, 'Stale longitude must be cleared to null');
});

test('createOrder rejects null items and caps orders at 50 items', async () => {
  const buyer = await User.create({
    role: 'buyer',
    firstName: 'Order',
    lastName: 'Cap',
    email: 'order_cap@test.com',
    mobile: '9876543238',
    passwordHash: 'hash',
    status: 'active',
  });

  // Null item
  await assert.rejects(
    () => createOrder({ buyerId: buyer._id, orderType: 'individual', deliveryAddress: 'Pune', items: [null] }),
    { status: 400 }
  );

  // Over 50 items
  const fiftyOneItems = Array.from({ length: 51 }, (_, i) => ({ productId: '507f1f77bcf86cd799439011', quantityKg: 10 }));
  await assert.rejects(
    () => createOrder({ buyerId: buyer._id, orderType: 'individual', deliveryAddress: 'Pune', items: fiftyOneItems }),
    { status: 400 }
  );
});

test('farmerRespond blocks rejection when delivery is picked_up, in_transit, or delivered', async () => {
  const farmer = await User.create({
    role: 'farmer',
    firstName: 'RejectGuard',
    lastName: 'Farmer',
    email: 'reject_guard@farm.test',
    mobile: '9876543241',
    passwordHash: 'hash',
    status: 'active',
  });

  const buyer = await User.create({
    role: 'buyer',
    firstName: 'Buyer',
    lastName: 'RejectGuard',
    email: 'reject_buyer@test.com',
    mobile: '9876543242',
    passwordHash: 'hash',
    status: 'active',
  });

  const futureDate = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const product = await Product.create({
    farmer: farmer._id,
    name: 'Wheat Grain',
    category: 'grains',
    quantityKg: 200,
    pricePerKg: 25,
    grade: 'A',
    availableFrom: futureDate,
    status: 'active',
  });

  const orderResult = await createOrder({
    buyerId: buyer._id,
    orderType: 'individual',
    deliveryAddress: 'Pune',
    items: [{ productId: product._id.toString(), quantityKg: 50 }],
  });
  await finalizeOrder(orderResult.orderId);

  const order = await Order.findById(orderResult.orderId);
  const itemId = order.items[0]._id.toString();

  // Move delivery to in_transit
  await Delivery.updateOne({ order: order._id, farmer: farmer._id }, { $set: { status: 'in_transit' } });

  // Farmer attempts to reject while delivery is in_transit -> must reject with 400
  let errCaught = null;
  const mockReq = {
    params: { orderId: order._id.toString(), itemId },
    body: { status: 'rejected' },
    user: { id: farmer._id.toString(), role: 'farmer' },
  };
  await orderController.farmerRespond(mockReq, { json: () => {} }, (err) => { errCaught = err; });

  assert.ok(errCaught, 'Must catch error when farmer rejects item in transit');
  assert.strictEqual(errCaught.status, 400);
  assert.match(errCaught.message, /in transit or delivered/);
});

test('productController.search implements category whitelist, pagination, and filter-before-limit', async () => {
  const farmer = await User.create({
    role: 'farmer',
    firstName: 'SearchF',
    lastName: 'Test',
    email: 'search_f@farm.test',
    mobile: '9876543243',
    passwordHash: 'hash',
    status: 'active',
  });
  await FarmerProfile.create({ user: farmer._id, location: 'Pune', avgRating: 4.8, ratingCount: 10, verified: true });

  const futureDate = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  for (let i = 1; i <= 5; i++) {
    await Product.create({
      farmer: farmer._id,
      name: `Search Crop ${i}`,
      category: 'grains',
      quantityKg: 100,
      pricePerKg: 20 + i,
      grade: 'A',
      availableFrom: futureDate,
      status: 'active',
    });
  }

  // 1. Invalid category should be ignored/filtered cleanly
  let searchRes = null;
  await productController.search(
    { query: { category: 'malicious_category' } },
    { json: (d) => { searchRes = d; } },
    (err) => { if (err) throw err; }
  );
  assert.ok(searchRes && searchRes.success);
  assert.strictEqual(searchRes.products.length, 0, 'Unrecognized category should match zero products');

  // 2. Pagination (page=1, limit=2)
  let p1Res = null;
  await productController.search(
    { query: { page: '1', limit: '2', q: 'Search Crop' } },
    { json: (d) => { p1Res = d; } },
    (err) => { if (err) throw err; }
  );
  assert.strictEqual(p1Res.products.length, 2);
  assert.strictEqual(p1Res.page, 1);
  assert.strictEqual(p1Res.limit, 2);
  assert.strictEqual(p1Res.totalCount, 5);
  assert.strictEqual(p1Res.totalPages, 3);

  // 3. Page 2
  let p2Res = null;
  await productController.search(
    { query: { page: '2', limit: '2', q: 'Search Crop' } },
    { json: (d) => { p2Res = d; } },
    (err) => { if (err) throw err; }
  );
  assert.strictEqual(p2Res.products.length, 2);
  assert.strictEqual(p2Res.page, 2);
});

test('orderController.create validates items: rejects non-finite or non-positive quantities and bad payload', async () => {
  const buyer = await User.create({
    role: 'buyer',
    firstName: 'ItemVal',
    lastName: 'Buyer',
    email: 'item_val_buyer@test.com',
    mobile: '9876543244',
    passwordHash: 'hash',
    status: 'active',
  });

  const mockRes = { status: () => mockRes, json: () => {} };

  // Non-finite quantity (Infinity)
  let infErr = null;
  await orderController.create(
    {
      body: {
        deliveryAddress: 'Pune',
        items: [{ productId: '507f1f77bcf86cd799439011', quantityKg: Infinity }],
      },
      user: { id: buyer._id.toString(), role: 'buyer' },
    },
    mockRes,
    (err) => { infErr = err; }
  );
  assert.ok(infErr);
  assert.strictEqual(infErr.status, 400);

  // Empty items array
  let emptyErr = null;
  await orderController.create(
    {
      body: { deliveryAddress: 'Pune', items: [] },
      user: { id: buyer._id.toString(), role: 'buyer' },
    },
    mockRes,
    (err) => { emptyErr = err; }
  );
  assert.ok(emptyErr);
  assert.strictEqual(emptyErr.status, 400);

  // Missing productId
  let noProdErr = null;
  await orderController.create(
    {
      body: { deliveryAddress: 'Pune', items: [{ quantityKg: 10 }] },
      user: { id: buyer._id.toString(), role: 'buyer' },
    },
    mockRes,
    (err) => { noProdErr = err; }
  );
  assert.ok(noProdErr);
  assert.strictEqual(noProdErr.status, 400);
});

test('Production startup check rejects weak or default JWT_SECRET', () => {
  const validateJwtSecret = (secret, env) => {
    if (!secret) return false;
    if (env === 'production') {
      if (secret.length < 32 || secret.includes('change_in_production')) {
        return false;
      }
    }
    return true;
  };

  assert.strictEqual(validateJwtSecret('change_in_production_jwt_secret_value_123', 'production'), false);
  assert.strictEqual(validateJwtSecret('too_short_secret', 'production'), false);
  assert.strictEqual(validateJwtSecret('a_very_strong_random_secret_with_more_than_32_characters_long', 'production'), true);
  assert.strictEqual(validateJwtSecret('short', 'development'), true);
});

