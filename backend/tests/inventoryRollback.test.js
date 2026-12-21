const test = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const { User, Product, Order, Requirement, MatchPlan, InventoryReservation } = require('../models');
const inventoryService = require('../services/inventoryService');
const { createOrder, finalizeOrder } = require('../services/orderService');
const orderController = require('../controllers/orderController');

let mongod;

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

test.beforeEach(async () => {
  await User.deleteMany({});
  await Product.deleteMany({});
  await Order.deleteMany({});
  await Requirement.deleteMany({});
  await MatchPlan.deleteMany({});
  await InventoryReservation.deleteMany({});
});

async function createBaseFarmer() {
  return User.create({
    role: 'farmer',
    firstName: 'Kisan',
    lastName: 'Sharma',
    email: `kisan_${Date.now()}_${Math.random()}@farm.test`,
    mobile: '9876543210',
    passwordHash: 'hash',
    status: 'active',
  });
}

async function createBaseBuyer(name = 'Buyer') {
  return User.create({
    role: 'buyer',
    firstName: name,
    lastName: 'Test',
    email: `${name.toLowerCase()}_${Date.now()}_${Math.random()}@test.com`,
    mobile: '9876543211',
    passwordHash: 'hash',
    status: 'active',
  });
}

test('two buyers race for the last 10 kg -> exactly one succeeds and one is rejected', async () => {
  const farmer = await createBaseFarmer();
  const buyer1 = await createBaseBuyer('BuyerOne');
  const buyer2 = await createBaseBuyer('BuyerTwo');

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Alphonso Mango',
    category: 'fruits',
    quantityKg: 10,
    pricePerKg: 100,
    grade: 'A',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  const req1 = createOrder({
    buyerId: buyer1._id,
    orderType: 'individual',
    deliveryAddress: 'Pune',
    items: [{ productId: product._id.toString(), quantityKg: 10 }],
  });

  const req2 = createOrder({
    buyerId: buyer2._id,
    orderType: 'individual',
    deliveryAddress: 'Mumbai',
    items: [{ productId: product._id.toString(), quantityKg: 10 }],
  });

  const results = await Promise.allSettled([req1, req2]);
  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');

  assert.strictEqual(fulfilled.length, 1, 'Exactly one order reservation succeeds');
  assert.strictEqual(rejected.length, 1, 'Exactly one order reservation fails');
  assert.strictEqual(rejected[0].reason.status, 409);

  const finalProduct = await Product.findById(product._id);
  assert.strictEqual(finalProduct.quantityKg, 0, 'Stock decremented to 0 without going negative');
  assert.strictEqual(finalProduct.status, 'sold_out');
});

test('20 parallel cancel requests on one order -> stock restored exactly once', async () => {
  const farmer = await createBaseFarmer();
  const buyer = await createBaseBuyer('ParallelBuyer');

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Wheat Grain',
    category: 'grains',
    quantityKg: 100,
    pricePerKg: 25,
    grade: 'A',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  const orderResult = await createOrder({
    buyerId: buyer._id,
    orderType: 'individual',
    deliveryAddress: 'Pune',
    items: [{ productId: product._id.toString(), quantityKg: 40 }],
  });

  // Product stock is now 60 kg
  const prodAfterOrder = await Product.findById(product._id);
  assert.strictEqual(prodAfterOrder.quantityKg, 60);

  // Send 20 parallel cancel calls
  const cancelPromises = Array.from({ length: 20 }, () => {
    const mockReq = {
      params: { id: orderResult.orderId },
      user: { id: buyer._id.toString(), role: 'buyer' },
      body: { reason: 'buyer_cancelled' },
    };
    return new Promise((resolve) => {
      orderController.cancel(mockReq, { json: (data) => resolve({ ok: true, data }) }, (err) => resolve({ ok: false, err }));
    });
  });

  const responses = await Promise.all(cancelPromises);
  const successes = responses.filter((r) => r.ok && r.data && r.data.success);
  assert.strictEqual(successes.length, 1, 'Exactly one cancel request wins the atomic status transition');

  const restoredProduct = await Product.findById(product._id);
  assert.strictEqual(restoredProduct.quantityKg, 100, 'Stock restored to original 100 kg exactly once');

  const reservation = await InventoryReservation.findById(orderResult.reservationId);
  assert.strictEqual(reservation.status, 'released');
  assert.strictEqual(reservation.items[0].restored, true);
});

test('concurrent farmer reject + buyer cancel -> each line restored exactly once', async () => {
  const farmer = await createBaseFarmer();
  const buyer = await createBaseBuyer('DoubleRestockBuyer');

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Tur Dal',
    category: 'pulses',
    quantityKg: 200,
    pricePerKg: 90,
    grade: 'A',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  const orderResult = await createOrder({
    buyerId: buyer._id,
    orderType: 'individual',
    deliveryAddress: 'Pune',
    items: [{ productId: product._id.toString(), quantityKg: 50 }],
  });
  // Simulate paid & finalized
  await finalizeOrder(orderResult.orderId);

  const order = await Order.findById(orderResult.orderId);
  const itemId = order.items[0]._id.toString();

  // Product currently at 150 kg
  assert.strictEqual((await Product.findById(product._id)).quantityKg, 150);

  // Race farmer reject and buyer cancel concurrently
  const farmerRejectCall = new Promise((resolve) => {
    orderController.farmerRespond(
      { params: { orderId: order._id.toString(), itemId }, body: { status: 'rejected' }, user: { id: farmer._id.toString(), role: 'farmer' } },
      { json: (d) => resolve({ ok: true, d }) },
      (err) => resolve({ ok: false, err })
    );
  });

  const buyerCancelCall = new Promise((resolve) => {
    orderController.cancel(
      { params: { id: order._id.toString() }, user: { id: buyer._id.toString(), role: 'buyer' }, body: { reason: 'buyer_cancelled' } },
      { json: (d) => resolve({ ok: true, d }) },
      (err) => resolve({ ok: false, err })
    );
  });

  await Promise.all([farmerRejectCall, buyerCancelCall]);

  const finalProduct = await Product.findById(product._id);
  assert.strictEqual(finalProduct.quantityKg, 200, 'Stock restored exactly once to 200 kg (no double restore)');
});

test('sweeper and cancel racing on an expired reservation -> restored once', async () => {
  const farmer = await createBaseFarmer();
  const buyer = await createBaseBuyer('SweeperRaceBuyer');

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Soybean',
    category: 'oilseeds',
    quantityKg: 500,
    pricePerKg: 40,
    grade: 'B',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  const orderResult = await createOrder({
    buyerId: buyer._id,
    orderType: 'individual',
    deliveryAddress: 'Nagpur',
    items: [{ productId: product._id.toString(), quantityKg: 100 }],
  });

  assert.strictEqual((await Product.findById(product._id)).quantityKg, 400);

  // Backdate reservation expiresAt to simulate expiration
  const pastDate = new Date(Date.now() - 60 * 1000);
  await InventoryReservation.updateOne({ _id: orderResult.reservationId }, { $set: { expiresAt: pastDate } });

  // Race lazy/cron sweeper and buyer cancel simultaneously
  const sweepCall = inventoryService.sweepExpired(new Date());
  const cancelCall = new Promise((resolve) => {
    orderController.cancel(
      { params: { id: orderResult.orderId }, user: { id: buyer._id.toString(), role: 'buyer' }, body: { reason: 'buyer_cancelled' } },
      { json: (d) => resolve({ ok: true, d }) },
      (err) => resolve({ ok: false, err })
    );
  });

  await Promise.all([sweepCall, cancelCall]);

  const finalProduct = await Product.findById(product._id);
  assert.strictEqual(finalProduct.quantityKg, 500, 'Stock restored exactly once to 500 kg');

  const order = await Order.findById(orderResult.orderId);
  assert.strictEqual(order.status, 'cancelled');
});

test('simulated crash (create journal + decrement 1 of 2 items, then call recoverStale) -> stock fully restored', async () => {
  const farmer = await createBaseFarmer();
  const buyer = await createBaseBuyer('CrashBuyer');

  const prod1 = await Product.create({
    farmer: farmer._id,
    name: 'Red Onion',
    category: 'vegetables',
    quantityKg: 100,
    pricePerKg: 20,
    grade: 'B',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  const prod2 = await Product.create({
    farmer: farmer._id,
    name: 'Potato',
    category: 'vegetables',
    quantityKg: 100,
    pricePerKg: 15,
    grade: 'B',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  // Simulate a crash mid-reservation:
  // Journal created in 'reserving' 3 minutes ago
  const threeMinutesAgo = new Date(Date.now() - 3 * 60 * 1000);
  const reservation = await InventoryReservation.create({
    buyer: buyer._id,
    status: 'reserving',
    createdAt: threeMinutesAgo,
    updatedAt: threeMinutesAgo,
    items: [
      { product: prod1._id, farmer: farmer._id, quantityKg: 40, decremented: true, restored: false },
      { product: prod2._id, farmer: farmer._id, quantityKg: 30, decremented: false, restored: false },
    ],
  });

  // Only prod1 was decremented before the crash
  await Product.updateOne({ _id: prod1._id }, { $inc: { quantityKg: -40 } });

  assert.strictEqual((await Product.findById(prod1._id)).quantityKg, 60);
  assert.strictEqual((await Product.findById(prod2._id)).quantityKg, 100);

  // Trigger recoverStale
  const recoveredCount = await inventoryService.recoverStale();
  assert.strictEqual(recoveredCount, 1, 'Recovered 1 stale crash journal');

  // Verify stock restored
  const restoredProd1 = await Product.findById(prod1._id);
  assert.strictEqual(restoredProd1.quantityKg, 100, 'Item 1 stock restored to 100 kg');

  const restoredProd2 = await Product.findById(prod2._id);
  assert.strictEqual(restoredProd2.quantityKg, 100, 'Item 2 was never decremented and remains 100 kg');

  const updatedRes = await InventoryReservation.findById(reservation._id);
  assert.strictEqual(updatedRes.status, 'released');
  assert.strictEqual(updatedRes.releaseReason, 'crash_recovery');
});

test('expired awaiting_payment bulk order reopens requirement and cancels the MatchPlan', async () => {
  const companyUser = await User.create({
    role: 'company',
    firstName: 'MegaFoods',
    lastName: 'Corp',
    email: 'megafoods@corp.test',
    mobile: '9876543219',
    passwordHash: 'hash',
    status: 'active',
  });

  const farmer = await createBaseFarmer();

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Basmati Rice Premium',
    category: 'grains',
    quantityKg: 200,
    pricePerKg: 60,
    grade: 'A',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  const req = await Requirement.create({
    company: companyUser._id,
    productName: 'Basmati Rice Premium',
    quantityKg: 100,
    minGrade: 'A',
    neededBy: '2026-10-30',
    deliveryLocation: 'Pune',
    status: 'confirmed',
  });

  const plan = await MatchPlan.create({
    requirement: req._id,
    company: companyUser._id,
    requestedKg: 100,
    allocatedKg: 100,
    totalCost: 6000,
    status: 'confirmed',
  });

  const orderResult = await createOrder({
    buyerId: companyUser._id,
    orderType: 'bulk',
    requirementId: req._id,
    matchPlanId: plan._id,
    deliveryAddress: 'Pune',
    items: [{ productId: product._id.toString(), quantityKg: 100 }],
  });

  // Verify stock decremented
  assert.strictEqual((await Product.findById(product._id)).quantityKg, 100);

  // Expire the reservation
  await InventoryReservation.updateOne(
    { _id: orderResult.reservationId },
    { $set: { expiresAt: new Date(Date.now() - 1000) } }
  );

  // Run sweepExpired
  await inventoryService.sweepExpired(new Date());

  // Verify stock restored
  assert.strictEqual((await Product.findById(product._id)).quantityKg, 200, 'Stock restored to 200 kg');

  // Verify requirement reopened to 'open'
  const reopenedReq = await Requirement.findById(req._id);
  assert.strictEqual(reopenedReq.status, 'open', 'Requirement is reset to open status');

  // Verify MatchPlan cancelled
  const cancelledPlan = await MatchPlan.findById(plan._id);
  assert.strictEqual(cancelledPlan.status, 'cancelled', 'MatchPlan is marked cancelled');

  // Verify order cancelled
  const cancelledOrder = await Order.findById(orderResult.orderId);
  assert.strictEqual(cancelledOrder.status, 'cancelled');
  assert.strictEqual(cancelledOrder.cancelReason, 'payment_expired');
});

test('multi-item reservation where item 2 lacks stock -> item 1 restored cleanly', async () => {
  const farmer = await createBaseFarmer();
  const buyer = await createBaseBuyer('MultiItemBuyer');

  const prod1 = await Product.create({
    farmer: farmer._id,
    name: 'Sunflower Seeds',
    category: 'oilseeds',
    quantityKg: 50,
    pricePerKg: 80,
    grade: 'A',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  const prod2 = await Product.create({
    farmer: farmer._id,
    name: 'Mustard Seeds',
    category: 'oilseeds',
    quantityKg: 5, // Only 5 available
    pricePerKg: 70,
    grade: 'A',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  // Attempt to buy 20 of prod1 (available) and 20 of prod2 (insufficient: only 5 available)
  let caughtError = null;
  try {
    await createOrder({
      buyerId: buyer._id,
      orderType: 'individual',
      deliveryAddress: 'Satara',
      items: [
        { productId: prod1._id.toString(), quantityKg: 20 },
        { productId: prod2._id.toString(), quantityKg: 20 },
      ],
    });
  } catch (err) {
    caughtError = err;
  }

  assert.ok(caughtError, 'Should fail order creation due to insufficient stock on item 2');
  assert.strictEqual(caughtError.status, 409);

  // Both products should have their original stock untouched/restored
  const finalProd1 = await Product.findById(prod1._id);
  assert.strictEqual(finalProd1.quantityKg, 50, 'Prod 1 stock cleanly rolled back to 50 kg');

  const finalProd2 = await Product.findById(prod2._id);
  assert.strictEqual(finalProd2.quantityKg, 5, 'Prod 2 stock remained at 5 kg');
});

test('expiry works with timer disabled (lazy path on orderController.getOne)', async () => {
  const farmer = await createBaseFarmer();
  const buyer = await createBaseBuyer('LazyBuyer');

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Corn Maize',
    category: 'grains',
    quantityKg: 300,
    pricePerKg: 18,
    grade: 'B',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  const orderResult = await createOrder({
    buyerId: buyer._id,
    orderType: 'individual',
    deliveryAddress: 'Kolhapur',
    items: [{ productId: product._id.toString(), quantityKg: 100 }],
  });

  // Stock reduced to 200
  assert.strictEqual((await Product.findById(product._id)).quantityKg, 200);

  // Backdate expiresAt (timer is not running in this test environment)
  await InventoryReservation.updateOne(
    { _id: orderResult.reservationId },
    { $set: { expiresAt: new Date(Date.now() - 5000) } }
  );

  // Calling getOne triggers lazy sweepExpired()
  let getRes = null;
  await orderController.getOne(
    { params: { id: orderResult.orderId }, user: { id: buyer._id.toString(), role: 'buyer' } },
    { json: (d) => { getRes = d; } },
    (err) => { if (err) throw err; }
  );

  assert.ok(getRes && getRes.success);
  assert.strictEqual(getRes.order.status, 'cancelled', 'Order status lazily swept to cancelled');

  // Stock restored to 300
  const finalProduct = await Product.findById(product._id);
  assert.strictEqual(finalProduct.quantityKg, 300, 'Stock restored to 300 kg via lazy sweep');
});
