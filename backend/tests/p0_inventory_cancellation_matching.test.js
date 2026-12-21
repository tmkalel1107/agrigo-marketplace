const test = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const {
  User,
  Product,
  Requirement,
  MatchPlan,
  Order,
  InventoryReservation,
  Payment,
  Refund,
  Delivery,
  CompanyProfile,
  InventoryOperation,
} = require('../models');

const inventoryService = require('../services/inventoryService');
const orderService = require('../services/orderService');
const requirementController = require('../controllers/requirementController');
const orderController = require('../controllers/orderController');
const paymentService = require('../services/paymentService');
const { matchRequirement } = require('../services/matching');
const { setGatewayForTests } = require('../config/razorpay');

let mongod;
let fakeGateway;

function setupFakeGateway() {
  const refunds = new Map();
  return {
    isConfigured: () => true,
    getKeyId: () => 'rzp_test_key_p0',
    createRefund: async (paymentId, { amountPaise, notes = {} }) => {
      const id = `rfnd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const refund = { id, paymentId, amountPaise, notes, status: 'processed' };
      refunds.set(id, refund);
      return refund;
    },
    fetchPayment: async () => ({ id: 'pay_test', status: 'captured', amount: 50000, currency: 'INR' }),
    verifyCheckoutSignature: () => true,
    verifyWebhookSignature: () => true,
  };
}

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  fakeGateway = setupFakeGateway();
  setGatewayForTests(fakeGateway);
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

test.beforeEach(async () => {
  await User.deleteMany({});
  await Product.deleteMany({});
  await Requirement.deleteMany({});
  await MatchPlan.deleteMany({});
  await Order.deleteMany({});
  await InventoryReservation.deleteMany({});
  await Payment.deleteMany({});
  await Refund.deleteMany({});
  await Delivery.deleteMany({});
  await CompanyProfile.deleteMany({});
  await InventoryOperation.deleteMany({});
});

async function createFarmer(name = 'Farmer') {
  return User.create({
    role: 'farmer',
    firstName: name,
    lastName: 'Kisan',
    email: `${name.toLowerCase()}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}@farm.test`,
    mobile: '9876543210',
    passwordHash: 'hash',
    status: 'active',
  });
}

async function createBuyer(name = 'Buyer') {
  return User.create({
    role: 'buyer',
    firstName: name,
    lastName: 'Test',
    email: `${name.toLowerCase()}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}@test.com`,
    mobile: '9876543211',
    passwordHash: 'hash',
    status: 'active',
  });
}

async function createCompany(name = 'AgriCorp') {
  const user = await User.create({
    role: 'company',
    firstName: name,
    lastName: 'Officer',
    email: `${name.toLowerCase()}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}@corp.test`,
    mobile: '9876543212',
    passwordHash: 'hash',
    status: 'active',
  });
  await CompanyProfile.create({
    user: user._id,
    companyName: name,
    gstVerified: true,
  });
  return user;
}

// ============================================================================
// SUITE 1: P0 — INVENTORY RESTORATION INTEGRITY
// ============================================================================

test('P0 Inventory: Normal reservation and release with journal reconciliation', async () => {
  const farmer = await createFarmer('Kisan1');
  const buyer = await createBuyer('Buyer1');

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Wheat Sharbati',
    category: 'grains',
    quantityKg: 500,
    pricePerKg: 30,
    grade: 'A',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  const res = await inventoryService.reserve(
    [{ productId: product._id.toString(), quantityKg: 100 }],
    buyer._id
  );

  assert.strictEqual(res.status, 'active');
  const prodAfterReserve = await Product.findById(product._id);
  assert.strictEqual(prodAfterReserve.quantityKg, 400);

  // Journal entry for reserve
  const reserveOps = await InventoryOperation.find({ reservation: res._id, type: 'reserve' });
  assert.strictEqual(reserveOps.length, 1);
  assert.strictEqual(reserveOps[0].status, 'applied');
  assert.strictEqual(reserveOps[0].quantityKg, 100);

  // Release reservation
  await inventoryService.release(res._id, 'buyer_cancelled');

  const prodAfterRelease = await Product.findById(product._id);
  assert.strictEqual(prodAfterRelease.quantityKg, 500, 'Stock restored to original 500 kg');

  // Journal entry for release
  const releaseOps = await InventoryOperation.find({ reservation: res._id, type: 'release' });
  assert.strictEqual(releaseOps.length, 1);
  assert.strictEqual(releaseOps[0].status, 'applied');
  assert.strictEqual(releaseOps[0].quantityKg, 100);
});

test('P0 Inventory: Duplicate and concurrent release requests restore stock exactly once', async () => {
  const farmer = await createFarmer('KisanMulti');
  const buyer = await createBuyer('BuyerMulti');

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Basmati Rice',
    category: 'grains',
    quantityKg: 1000,
    pricePerKg: 60,
    grade: 'A',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  const res = await inventoryService.reserve(
    [{ productId: product._id.toString(), quantityKg: 300 }],
    buyer._id
  );

  assert.strictEqual((await Product.findById(product._id)).quantityKg, 700);

  // Run 10 concurrent release requests
  await Promise.all(
    Array.from({ length: 10 }, () => inventoryService.release(res._id, 'parallel_cancel'))
  );

  const finalProduct = await Product.findById(product._id);
  assert.strictEqual(finalProduct.quantityKg, 1000, 'Stock must not exceed original 1000 kg on repeated releases');

  const finalizedRes = await InventoryReservation.findById(res._id);
  assert.strictEqual(finalizedRes.status, 'released');
  assert.strictEqual(finalizedRes.items[0].restored, true);
});

test('P0 Inventory: Crash before stock increment is recovered safely without stock loss', async () => {
  const farmer = await createFarmer('KisanCrash1');
  const buyer = await createBuyer('BuyerCrash1');

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Sona Masoori',
    category: 'grains',
    quantityKg: 200,
    pricePerKg: 40,
    grade: 'B',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  // Manually create a reservation stuck in 'reserving' where stock was decremented (older than recovery age threshold)
  const reservation = await InventoryReservation.create({
    buyer: buyer._id,
    status: 'reserving',
    items: [{
      product: product._id,
      farmer: farmer._id,
      quantityKg: 50,
      decremented: true,
      restored: false,
    }],
  });
  await InventoryReservation.updateOne(
    { _id: reservation._id },
    { $set: { updatedAt: new Date(Date.now() - 3 * 60 * 1000) } }
  );
  // Simulate stock was decremented
  await Product.updateOne({ _id: product._id }, { $inc: { quantityKg: -50 } });
  assert.strictEqual((await Product.findById(product._id)).quantityKg, 150);

  // Simulate process failure: recovery job runs
  const count = await inventoryService.recoverIncompleteOperations('crash_recovery');
  assert.ok(count >= 1);

  const restoredProduct = await Product.findById(product._id);
  assert.strictEqual(restoredProduct.quantityKg, 200, 'Recovery restores stock to 200 kg');
});

test('P0 Inventory: Crash after stock increment does not duplicate increment on recovery retry', async () => {
  const farmer = await createFarmer('KisanCrash2');
  const buyer = await createBuyer('BuyerCrash2');

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Mustard Seeds',
    category: 'oilseeds',
    quantityKg: 100,
    pricePerKg: 50,
    grade: 'A',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  const res = await inventoryService.reserve(
    [{ productId: product._id.toString(), quantityKg: 40 }],
    buyer._id
  );
  assert.strictEqual((await Product.findById(product._id)).quantityKg, 60);

  // Now simulate a release that applied the product increment, but crashed before marking reservation restored
  await InventoryReservation.updateOne(
    { _id: res._id },
    { $set: { status: 'releasing', updatedAt: new Date(Date.now() - 3 * 60 * 1000) } }
  );
  const opId = `release_${res._id.toString()}_${res.items[0]._id.toString()}`;
  await Product.updateOne(
    { _id: product._id },
    { $inc: { quantityKg: 40 }, $push: { appliedOperations: opId } }
  );
  // Product is now 100, but reservation is in releasing status and restored is false!
  assert.strictEqual((await Product.findById(product._id)).quantityKg, 100);

  // Recovery retry runs
  await inventoryService.recoverIncompleteOperations('crash_recovery');

  const finalProduct = await Product.findById(product._id);
  assert.strictEqual(finalProduct.quantityKg, 100, 'Must NOT increment stock a second time');
});

test('P0 Inventory: Multi-product and multi-farmer reservations handle stock & sold_out status consistently', async () => {
  const farmer1 = await createFarmer('FarmerA');
  const farmer2 = await createFarmer('FarmerB');
  const buyer = await createBuyer('BulkBuyer');

  const prod1 = await Product.create({
    farmer: farmer1._id,
    name: 'Onions Nashik',
    category: 'vegetables',
    quantityKg: 50,
    pricePerKg: 20,
    grade: 'A',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  const prod2 = await Product.create({
    farmer: farmer2._id,
    name: 'Potatoes Indore',
    category: 'vegetables',
    quantityKg: 100,
    pricePerKg: 15,
    grade: 'A',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  // Reserve all 50 kg of prod1 -> prod1 should become sold_out
  const res = await inventoryService.reserve([
    { productId: prod1._id.toString(), quantityKg: 50 },
    { productId: prod2._id.toString(), quantityKg: 60 },
  ], buyer._id);

  const updatedProd1 = await Product.findById(prod1._id);
  const updatedProd2 = await Product.findById(prod2._id);
  assert.strictEqual(updatedProd1.quantityKg, 0);
  assert.strictEqual(updatedProd1.status, 'sold_out');
  assert.strictEqual(updatedProd2.quantityKg, 40);
  assert.strictEqual(updatedProd2.status, 'active');

  // Release reservation -> prod1 should return to active status
  await inventoryService.release(res._id, 'order_cancelled');

  const restoredProd1 = await Product.findById(prod1._id);
  const restoredProd2 = await Product.findById(prod2._id);
  assert.strictEqual(restoredProd1.quantityKg, 50);
  assert.strictEqual(restoredProd1.status, 'active', 'Status restored from sold_out to active');
  assert.strictEqual(restoredProd2.quantityKg, 100);
});

// ============================================================================
// SUITE 2: P0 — BULK REQUIREMENT CANCELLATION
// ============================================================================

test('P0 Cancellation: Company cancels confirmed bulk procurement; order cancelled & stock restored exactly once', async () => {
  const company = await createCompany('NestleIndia');
  const farmer = await createFarmer('WheatFarmer');

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Durum Wheat',
    category: 'grains',
    quantityKg: 5000,
    pricePerKg: 28,
    grade: 'A',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  const req = await Requirement.create({
    company: company._id,
    productName: 'Durum Wheat',
    quantityKg: 2000,
    minGrade: 'A',
    neededBy: '2026-10-30',
    deliveryLocation: 'Mumbai',
    status: 'confirmed',
  });

  const matchPlan = await MatchPlan.create({
    requirement: req._id,
    company: company._id,
    requestedKg: 2000,
    allocatedKg: 2000,
    status: 'confirmed',
    allocations: [{
      product: product._id,
      farmer: farmer._id,
      allocatedKg: 2000,
      pricePerKg: 28,
    }],
  });

  const orderResult = await orderService.createOrder({
    buyerId: company._id,
    orderType: 'bulk',
    requirementId: req._id,
    matchPlanId: matchPlan._id,
    deliveryAddress: 'Mumbai',
    items: [{ productId: product._id.toString(), quantityKg: 2000 }],
  });

  // Verify stock decremented to 3000
  assert.strictEqual((await Product.findById(product._id)).quantityKg, 3000);

  // Company cancels the requirement via orderService.cancelRequirement
  const cancelResult = await orderService.cancelRequirement({
    requirementId: req._id,
    actorId: company._id,
    actorRole: 'company',
    reason: 'market_strategy_shift',
  });

  assert.strictEqual(cancelResult.success, true);

  // Verify Requirement status is cancelled
  const updatedReq = await Requirement.findById(req._id);
  assert.strictEqual(updatedReq.status, 'cancelled');

  // Verify MatchPlan is cancelled
  const updatedPlan = await MatchPlan.findById(matchPlan._id);
  assert.strictEqual(updatedPlan.status, 'cancelled');

  // Verify Order is cancelled
  const updatedOrder = await Order.findById(orderResult.orderId);
  assert.strictEqual(updatedOrder.status, 'cancelled');

  // Verify Reservation is released
  const updatedRes = await InventoryReservation.findById(orderResult.reservationId);
  assert.strictEqual(updatedRes.status, 'released');

  // Verify stock restored to original 5000 kg
  const restoredProd = await Product.findById(product._id);
  assert.strictEqual(restoredProd.quantityKg, 5000);

  // Idempotency check: Repeated cancellation call must not restore stock again
  const secondCancel = await orderService.cancelRequirement({
    requirementId: req._id,
    actorId: company._id,
    actorRole: 'company',
  });
  assert.strictEqual(secondCancel.success, true);
  assert.strictEqual((await Product.findById(product._id)).quantityKg, 5000, 'Repeated cancellation does not double restore stock');
});

test('P0 Cancellation: Unauthorized cancellation attempt is rejected and leaves state unchanged', async () => {
  const company1 = await createCompany('CompanyOne');
  const company2 = await createCompany('CompanyTwo');

  const req = await Requirement.create({
    company: company1._id,
    productName: 'Organic Corn',
    quantityKg: 1000,
    minGrade: 'B',
    neededBy: '2026-10-30',
    deliveryLocation: 'Delhi',
    status: 'open',
  });

  // Company2 attempts to cancel Company1's requirement
  await assert.rejects(
    async () => {
      await orderService.cancelRequirement({
        requirementId: req._id,
        actorId: company2._id,
        actorRole: 'company',
      });
    },
    (err) => err.status === 403 || err.statusCode === 403
  );

  const reqAfter = await Requirement.findById(req._id);
  assert.strictEqual(reqAfter.status, 'open', 'State remains open after unauthorized cancel attempt');
});

test('P0 Cancellation: Cancellation of a paid bulk order triggers refund process and restocks items', async () => {
  const company = await createCompany('Britannia');
  const farmer = await createFarmer('WheatFarmer2');

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Milling Wheat',
    category: 'grains',
    quantityKg: 10000,
    pricePerKg: 25,
    grade: 'A',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  const req = await Requirement.create({
    company: company._id,
    productName: 'Milling Wheat',
    quantityKg: 4000,
    minGrade: 'A',
    neededBy: '2026-10-30',
    deliveryLocation: 'Bengaluru',
    status: 'confirmed',
  });

  const matchPlan = await MatchPlan.create({
    requirement: req._id,
    company: company._id,
    requestedKg: 4000,
    allocatedKg: 4000,
    status: 'confirmed',
    allocations: [{ product: product._id, farmer: farmer._id, allocatedKg: 4000, pricePerKg: 25 }],
  });

  const orderResult = await orderService.createOrder({
    buyerId: company._id,
    orderType: 'bulk',
    requirementId: req._id,
    matchPlanId: matchPlan._id,
    deliveryAddress: 'Bengaluru',
    items: [{ productId: product._id.toString(), quantityKg: 4000 }],
  });

  // Simulate payment captured
  const payment = await Payment.create({
    order: orderResult.orderId,
    buyer: company._id,
    gatewayOrderId: 'order_bulk_paid_123',
    gatewayPaymentId: 'pay_bulk_paid_123',
    amountPaise: 10000000,
    status: 'captured',
    idempotencyKey: 'idem_bulk_paid_123',
  });

  await Order.updateOne(
    { _id: orderResult.orderId },
    { $set: { status: 'confirmed', paymentStatus: 'paid', paidAmountPaise: 10000000 } }
  );

  // Cancel requirement
  await orderService.cancelRequirement({
    requirementId: req._id,
    actorId: company._id,
    actorRole: 'company',
    reason: 'procurement_cancelled',
  });

  // Verify order is cancelled and refund is processing
  const updatedOrder = await Order.findById(orderResult.orderId);
  assert.strictEqual(updatedOrder.status, 'cancelled');
  assert.strictEqual(updatedOrder.paymentStatus, 'refund_pending');

  const refunds = await Refund.find({ order: orderResult.orderId });
  assert.strictEqual(refunds.length, 1);
  assert.strictEqual(refunds[0].amountPaise, 10000000);

  // Verify stock was restored
  const restoredProduct = await Product.findById(product._id);
  assert.strictEqual(restoredProduct.quantityKg, 10000);
});

// ============================================================================
// SUITE 3: P0 — PAYMENT AND CANCELLATION RACE CONDITIONS
// ============================================================================

test('P0 Race Condition: Payment on a buyer-cancelled order routes to refund without reviving order', async () => {
  const farmer = await createFarmer('FarmerLate');
  const buyer = await createBuyer('BuyerLate');

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Late Corn',
    category: 'grains',
    quantityKg: 100,
    pricePerKg: 20,
    grade: 'A',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  const orderResult = await orderService.createOrder({
    buyerId: buyer._id,
    orderType: 'individual',
    deliveryAddress: 'Nagpur',
    items: [{ productId: product._id.toString(), quantityKg: 30 }],
  });

  // Buyer explicitly cancels the order
  await orderService.cancelOrder({
    orderId: orderResult.orderId,
    actorId: buyer._id,
    actorRole: 'buyer',
    reason: 'buyer_cancelled',
  });

  const cancelledOrder = await Order.findById(orderResult.orderId);
  assert.strictEqual(cancelledOrder.status, 'cancelled');
  assert.strictEqual(cancelledOrder.cancelReason, 'buyer_cancelled');

  // Now a late payment webhook arrives for this order
  const payment = await Payment.create({
    order: orderResult.orderId,
    buyer: buyer._id,
    gatewayOrderId: 'order_late_cancel_99',
    amountPaise: 60000,
    idempotencyKey: 'idem_late_cancel_99',
    status: 'created',
  });

  const gwPayment = {
    id: 'pay_late_cancel_99',
    amount: 60000,
    method: 'upi',
    status: 'captured',
  };

  await paymentService.markCaptured(payment, gwPayment, 'webhook');

  // The order MUST remain cancelled, NOT revived!
  const finalOrder = await Order.findById(orderResult.orderId);
  assert.strictEqual(finalOrder.status, 'cancelled', 'Order must remain cancelled');
  assert.strictEqual(finalOrder.cancelReason, 'buyer_cancelled');

  // A refund must be recorded for this orphaned payment
  const refund = await Refund.findOne({ order: orderResult.orderId });
  assert.ok(refund, 'Refund record created for payment on cancelled order');
  assert.strictEqual(refund.reason, 'order_already_cancelled');
});

// ============================================================================
// SUITE 4: P1 — MATCHING AND ZERO-STOCK DIAGNOSIS
// ============================================================================

test('P1 Matching: 30,000 kg Grade A wheat displays structured diagnostics for zero allocations without fake costs', () => {
  const req = {
    productName: 'wheat',
    quantityKg: 30000,
    maxPricePerKg: 25,
    minGrade: 'A',
    neededBy: '2026-10-20',
    maxDistanceKm: 100,
  };

  // Candidates that fail various constraints
  const candidates = [
    {
      productId: 'p1',
      farmerId: 'f1',
      farmerName: 'Farmer 1',
      name: 'Sharbati Wheat',
      availableKg: 10000,
      pricePerKg: 35, // exceeds maxPrice 25
      grade: 'A',
      availableFrom: '2026-10-15',
      distanceKm: 50,
      rating: 4.5,
    },
    {
      productId: 'p2',
      farmerId: 'f2',
      farmerName: 'Farmer 2',
      name: 'Wheat Grade B',
      availableKg: 20000,
      pricePerKg: 22,
      grade: 'B', // below required minGrade A
      availableFrom: '2026-10-15',
      distanceKm: 40,
      rating: 4.0,
    },
    {
      productId: 'p3',
      farmerId: 'f3',
      farmerName: 'Farmer 3',
      name: 'Organic Wheat',
      availableKg: 15000,
      pricePerKg: 24,
      grade: 'A',
      availableFrom: '2026-10-15',
      distanceKm: 250, // exceeds maxDistanceKm 100
      rating: 4.2,
    },
  ];

  const result = matchRequirement(req, candidates, '2026-10-04');

  assert.strictEqual(result.candidatesFound, 0);
  assert.strictEqual(result.plan.allocatedKg, 0);
  assert.strictEqual(result.plan.totalCost, 0, 'Estimated cost is 0 for zero allocations');
  assert.strictEqual(result.plan.allocations.length, 0);

  // Verify structured diagnostics
  assert.ok(result.diagnostics);
  assert.strictEqual(result.diagnostics.totalEvaluated, 3);
  assert.strictEqual(result.diagnostics.eligibleCount, 0);
  assert.strictEqual(result.diagnostics.excludedCount, 3);
  assert.strictEqual(result.diagnostics.exclusionSummary.PRICE_EXCEEDS_MAX, 1);
  assert.strictEqual(result.diagnostics.exclusionSummary.GRADE_RESTRICTION, 1);
  assert.strictEqual(result.diagnostics.exclusionSummary.DISTANCE_EXCEEDED, 1);
  assert.ok(result.diagnostics.explanation.includes('0 were eligible'));
});

test('P1 Matching: Restored eligible inventory becomes immediately available to subsequent matching', async () => {
  const company = await createCompany('ITC');
  const farmer = await createFarmer('MPFarmer');

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Lokwan Wheat',
    category: 'grains',
    quantityKg: 30000,
    pricePerKg: 24,
    grade: 'A',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  const req = await Requirement.create({
    company: company._id,
    productName: 'Wheat',
    quantityKg: 30000,
    maxPricePerKg: 25,
    minGrade: 'A',
    neededBy: '2026-10-30',
    deliveryLocation: 'Bhopal',
    status: 'open',
  });

  // Step 1: Matching succeeds and allocates 30,000 kg
  const matchReq = {
    productName: 'Wheat',
    quantityKg: 30000,
    maxPricePerKg: 25,
    minGrade: 'A',
    neededBy: '2026-10-30',
    maxDistanceKm: null,
  };

  const cand1 = [{
    productId: product._id.toString(),
    farmerId: farmer._id.toString(),
    farmerName: 'MP Farmer',
    name: product.name,
    availableKg: product.quantityKg,
    pricePerKg: product.pricePerKg,
    grade: product.grade,
    availableFrom: product.availableFrom,
    distanceKm: 50,
    rating: 4.5,
  }];

  const res1 = matchRequirement(matchReq, cand1, '2026-10-04');
  assert.strictEqual(res1.plan.allocatedKg, 30000);
  assert.strictEqual(res1.plan.totalCost, 720000);

  // Step 2: Product is reserved by another buyer
  const buyer = await createBuyer('OtherBuyer');
  const reservation = await inventoryService.reserve(
    [{ productId: product._id.toString(), quantityKg: 30000 }],
    buyer._id
  );
  assert.strictEqual((await Product.findById(product._id)).quantityKg, 0);

  // Step 3: Now match is attempted -> 0 kg available
  const candZeroStock = [{ ...cand1[0], availableKg: 0 }];
  const resZero = matchRequirement(matchReq, candZeroStock, '2026-10-04');
  assert.strictEqual(resZero.plan.allocatedKg, 0);
  assert.strictEqual(resZero.diagnostics.exclusionSummary.ZERO_STOCK, 1);

  // Step 4: Reservation is cancelled and stock restored
  await inventoryService.release(reservation._id, 'buyer_cancelled');
  const restoredProd = await Product.findById(product._id);
  assert.strictEqual(restoredProd.quantityKg, 30000);

  // Step 5: Subsequent matching request immediately includes restored stock
  const candRestored = [{ ...cand1[0], availableKg: restoredProd.quantityKg }];
  const resRestored = matchRequirement(matchReq, candRestored, '2026-10-04');
  assert.strictEqual(resRestored.plan.allocatedKg, 30000);
  assert.strictEqual(resRestored.plan.fulfilled, true);
});
