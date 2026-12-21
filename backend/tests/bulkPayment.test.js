const test = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const { User, Product, Requirement, MatchPlan, Order, InventoryReservation, Payment, CompanyProfile, Delivery } = require('../models');
const { setGatewayForTests } = require('../config/razorpay');
const requirementController = require('../controllers/requirementController');
const paymentService = require('../services/paymentService');
const inventoryService = require('../services/inventoryService');

let mongod;
let fakeGateway;

function setupFakeGateway() {
  const orders = new Map();
  const payments = new Map();

  return {
    isConfigured: () => true,
    getKeyId: () => 'rzp_test_bulk_mock_id',
    createOrder: async ({ amountPaise, currency = 'INR', receipt, notes = {} }) => {
      const id = `order_bulk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const order = { id, amount: amountPaise, currency, receipt, notes, status: 'created' };
      orders.set(id, order);
      return order;
    },
    fetchOrder: async (id) => orders.get(id) || null,
    fetchPayment: async (id) => payments.get(id) || null,
    fetchPaymentsOfOrder: async (orderId) => {
      const items = Array.from(payments.values()).filter((p) => p.order_id === orderId);
      return { items };
    },
    verifyCheckoutSignature: (orderId, paymentId, sig) => sig === `valid_sig_${orderId}_${paymentId}`,
    verifyWebhookSignature: () => true,
    _addPayment: (p) => {
      payments.set(p.id, p);
      return p;
    },
  };
}

// Mock express req/res runner for controller functions
function runController(fn, req) {
  return new Promise((resolve, reject) => {
    let statusCode = 200;
    const res = {
      status(code) {
        statusCode = code;
        return this;
      },
      json(data) {
        resolve({ status: statusCode, data });
        return this;
      },
    };
    fn(req, res, (err) => {
      if (err) reject(err);
      else resolve({ status: statusCode });
    });
  });
}

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  fakeGateway = setupFakeGateway();
  setGatewayForTests(fakeGateway);
});

test.after(async () => {
  setGatewayForTests(null);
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
  await CompanyProfile.deleteMany({});
  await Delivery.deleteMany({});
});

async function setupBulkContext() {
  const companyUser = await User.create({
    role: 'company',
    firstName: 'AgriCorp',
    lastName: 'Ltd',
    email: `corp_${Date.now()}_${Math.random()}@agricorp.test`,
    mobile: '9876543210',
    passwordHash: 'hash',
    status: 'active',
  });

  await CompanyProfile.create({
    user: companyUser._id,
    companyName: 'AgriCorp Ltd',
    gstNumber: '27AABCA1234A1Z5',
    gstVerified: true,
  });

  const farmerA = await User.create({
    role: 'farmer',
    firstName: 'Ramesh',
    lastName: 'Patil',
    email: `ramesh_${Date.now()}_${Math.random()}@farm.test`,
    mobile: '9876543211',
    passwordHash: 'hash',
    status: 'active',
  });

  const farmerB = await User.create({
    role: 'farmer',
    firstName: 'Suresh',
    lastName: 'Deshmukh',
    email: `suresh_${Date.now()}_${Math.random()}@farm.test`,
    mobile: '9876543212',
    passwordHash: 'hash',
    status: 'active',
  });

  const productA = await Product.create({
    farmer: farmerA._id,
    name: 'Organic Wheat',
    category: 'grains',
    quantityKg: 100,
    pricePerKg: 30,
    grade: 'A',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  const productB = await Product.create({
    farmer: farmerB._id,
    name: 'Organic Wheat',
    category: 'grains',
    quantityKg: 100,
    pricePerKg: 32,
    grade: 'A',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  const requirement = await Requirement.create({
    company: companyUser._id,
    productName: 'Organic Wheat',
    quantityKg: 150,
    maxPricePerKg: 35,
    minGrade: 'A',
    neededBy: '2026-10-25',
    deliveryLocation: 'Pune Hub',
    status: 'open',
  });

  return { companyUser, farmerA, farmerB, productA, productB, requirement };
}

test('match returns quoteHash and quoteExpiresAt (5 min TTL)', async () => {
  const { companyUser, requirement } = await setupBulkContext();

  const req = {
    user: { id: companyUser._id.toString(), role: 'company' },
    params: { id: requirement._id.toString() },
    query: {},
    body: {},
  };

  const res = await runController(requirementController.match, req);
  assert.strictEqual(res.status, 200);
  assert.ok(res.data.quoteHash, 'Must return quoteHash');
  assert.ok(res.data.quoteExpiresAt, 'Must return quoteExpiresAt');
  assert.strictEqual(res.data.plan.allocations.length, 2);
});

test('quote drift -> 409 Conflict, returns new quote, and holds zero stock', async () => {
  const { companyUser, requirement, productA } = await setupBulkContext();

  // 1. Get initial quote
  const matchRes = await runController(requirementController.match, {
    user: { id: companyUser._id.toString(), role: 'company' },
    params: { id: requirement._id.toString() },
    query: {},
    body: {},
  });
  const staleHash = matchRes.data.quoteHash;

  // 2. Market price shifts on Product A
  await Product.updateOne({ _id: productA._id }, { $set: { pricePerKg: 34 } });

  // 3. Confirm with stale hash
  await assert.rejects(
    () => runController(requirementController.confirm, {
      user: { id: companyUser._id.toString(), role: 'company' },
      params: { id: requirement._id.toString() },
      body: { quoteHash: staleHash, allowPartial: false },
    }),
    (err) => {
      assert.strictEqual(err.status, 409);
      assert.ok(err.newQuote, 'Must include updated quote in error');
      assert.notStrictEqual(err.newQuote.quoteHash, staleHash);
      return true;
    }
  );

  // 4. Verify ZERO stock is held (Product A and B still have 100 kg)
  const freshProdA = await Product.findById(productA._id);
  assert.strictEqual(freshProdA.quantityKg, 100);

  const freshReq = await Requirement.findById(requirement._id);
  assert.strictEqual(freshReq.status, 'open', 'Requirement must remain open');

  const reservations = await InventoryReservation.find({});
  assert.strictEqual(reservations.length, 0, 'No reservation should exist');
});

test('one allocation unavailable -> whole reservation rolled back', async () => {
  const { companyUser, requirement, productB } = await setupBulkContext();

  // 1. Get quote
  const matchRes = await runController(requirementController.match, {
    user: { id: companyUser._id.toString(), role: 'company' },
    params: { id: requirement._id.toString() },
    query: {},
    body: {},
  });
  const validHash = matchRes.data.quoteHash;

  // 2. Simulate Product B inventory being sold out right as confirm executes
  await Product.updateOne({ _id: productB._id }, { $set: { quantityKg: 5 } });

  // 3. Confirm attempt fails due to insufficient inventory
  await assert.rejects(
    () => runController(requirementController.confirm, {
      user: { id: companyUser._id.toString(), role: 'company' },
      params: { id: requirement._id.toString() },
      body: { quoteHash: validHash, allowPartial: false },
    })
  );

  // 4. Verify all allocations rolled back: Product A still has 100 kg
  const freshProdA = await Product.findOne({ name: 'Organic Wheat', pricePerKg: 30 });
  assert.strictEqual(freshProdA.quantityKg, 100, 'Product A must be fully restored');

  const reqDoc = await Requirement.findById(requirement._id);
  assert.strictEqual(reqDoc.status, 'open', 'Requirement must revert to open');

  const matchPlans = await MatchPlan.find({});
  assert.strictEqual(matchPlans.length, 0, 'MatchPlan must be cleaned up');
});

test('double-click confirm -> single order created', async () => {
  const { companyUser, requirement } = await setupBulkContext();

  const matchRes = await runController(requirementController.match, {
    user: { id: companyUser._id.toString(), role: 'company' },
    params: { id: requirement._id.toString() },
    query: {},
    body: {},
  });
  const quoteHash = matchRes.data.quoteHash;

  const reqPayload = {
    user: { id: companyUser._id.toString(), role: 'company' },
    params: { id: requirement._id.toString() },
    body: { quoteHash, allowPartial: false },
  };

  // Run 2 parallel confirm requests with the exact same quote
  const results = await Promise.allSettled([
    runController(requirementController.confirm, reqPayload),
    runController(requirementController.confirm, reqPayload),
  ]);

  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');

  assert.strictEqual(fulfilled.length, 1, 'Exactly one confirm must succeed');
  assert.strictEqual(rejected.length, 1, 'Second concurrent confirm must be rejected');

  const orders = await Order.find({ requirement: requirement._id });
  assert.strictEqual(orders.length, 1, 'Only one order must be created');
});

test('payment success finalizes plan and creates delivery legs per farmer', async () => {
  const { companyUser, requirement } = await setupBulkContext();

  const matchRes = await runController(requirementController.match, {
    user: { id: companyUser._id.toString(), role: 'company' },
    params: { id: requirement._id.toString() },
    query: {},
    body: {},
  });
  const quoteHash = matchRes.data.quoteHash;

  // Confirm requirement into bulk order
  const confirmRes = await runController(requirementController.confirm, {
    user: { id: companyUser._id.toString(), role: 'company' },
    params: { id: requirement._id.toString() },
    body: { quoteHash, allowPartial: false },
  });

  const orderId = confirmRes.data.orderId;
  const orderDoc = await Order.findById(orderId);
  assert.strictEqual(orderDoc.status, 'awaiting_payment');
  assert.strictEqual(orderDoc.items.length, 2);

  // Check per-item paise fields for Phase 5 ledger compatibility
  assert.ok(orderDoc.items[0].pricePerKgPaise > 0);
  assert.ok(orderDoc.items[0].subtotalPaise > 0);

  // Create payment via paymentService
  const paymentData = await paymentService.createPaymentForOrder(
    { id: companyUser._id.toString(), role: 'company' },
    orderId,
    'bulk_idem_test_1'
  );

  const fakePaymentId = 'pay_bulk_123';
  fakeGateway._addPayment({
    id: fakePaymentId,
    order_id: paymentData.gatewayOrderId,
    amount: paymentData.amountPaise,
    currency: 'INR',
    status: 'captured',
    method: 'netbanking',
  });

  // Verify checkout
  const verifyRes = await paymentService.verifyCheckout({
    userId: companyUser._id.toString(),
    orderId,
    razorpay_order_id: paymentData.gatewayOrderId,
    razorpay_payment_id: fakePaymentId,
    razorpay_signature: `valid_sig_${paymentData.gatewayOrderId}_${fakePaymentId}`,
  });

  assert.strictEqual(verifyRes.status, 'paid');

  const freshOrder = await Order.findById(orderId);
  assert.strictEqual(freshOrder.status, 'pending');
  assert.strictEqual(freshOrder.paymentStatus, 'paid');

  // Verify delivery legs created for both unique farmers
  const deliveries = await Delivery.find({ order: orderId });
  assert.strictEqual(deliveries.length, 2, 'Must create 2 separate delivery legs for 2 farmers');

  // MatchPlan must stay confirmed
  const matchPlan = await MatchPlan.findById(freshOrder.matchPlan);
  assert.strictEqual(matchPlan.status, 'confirmed');
});

test('reservation expiry reopens the requirement and cancels the MatchPlan', async () => {
  const { companyUser, requirement } = await setupBulkContext();

  const matchRes = await runController(requirementController.match, {
    user: { id: companyUser._id.toString(), role: 'company' },
    params: { id: requirement._id.toString() },
    query: {},
    body: {},
  });

  const confirmRes = await runController(requirementController.confirm, {
    user: { id: companyUser._id.toString(), role: 'company' },
    params: { id: requirement._id.toString() },
    body: { quoteHash: matchRes.data.quoteHash, allowPartial: false },
  });

  const orderId = confirmRes.data.orderId;
  const order = await Order.findById(orderId);

  // Expire the reservation artificially
  await InventoryReservation.updateOne(
    { _id: order.reservation },
    { $set: { expiresAt: new Date(Date.now() - 60000) } }
  );

  // Run sweep
  await inventoryService.sweepExpired();

  // Check requirement reopened and matchPlan cancelled
  const reqDoc = await Requirement.findById(requirement._id);
  assert.strictEqual(reqDoc.status, 'open', 'Requirement must be reopened for new matching');

  const planDoc = await MatchPlan.findById(order.matchPlan);
  assert.strictEqual(planDoc.status, 'cancelled', 'MatchPlan must be cancelled');
});

test('partial supply payable amount reflects allocated quantity only', async () => {
  const { companyUser, requirement, productA } = await setupBulkContext();

  // Reduce available supply so it only fulfills partial: productA = 40kg, productB = 40kg -> total 80kg of 150kg
  await Product.updateOne({ _id: productA._id }, { $set: { quantityKg: 40 } });
  const otherProd = await Product.findOne({ pricePerKg: 32 });
  await Product.updateOne({ _id: otherProd._id }, { $set: { quantityKg: 40 } });

  const matchRes = await runController(requirementController.match, {
    user: { id: companyUser._id.toString(), role: 'company' },
    params: { id: requirement._id.toString() },
    query: { allowPartial: 'true' },
    body: { allowPartial: true },
  });

  assert.strictEqual(matchRes.data.plan.fulfilled, false);
  assert.strictEqual(matchRes.data.plan.allocatedKg, 80);
  assert.strictEqual(matchRes.data.plan.shortfallKg, 70);

  // Confirm with allowPartial: true
  const confirmRes = await runController(requirementController.confirm, {
    user: { id: companyUser._id.toString(), role: 'company' },
    params: { id: requirement._id.toString() },
    body: { quoteHash: matchRes.data.quoteHash, allowPartial: true },
  });

  assert.strictEqual(confirmRes.data.fulfilled, false);
  assert.strictEqual(confirmRes.data.shortfallKg, 70);

  // 40 kg * 30 + 40 kg * 32 = 1200 + 1280 = 2480 INR
  assert.strictEqual(confirmRes.data.payableAmount, 2480);
  assert.strictEqual(confirmRes.data.totalAmount, 2480);
});

test('unverified GST blocked when REQUIRE_GST_VERIFIED_FOR_BULK is enabled', async () => {
  const { companyUser, requirement } = await setupBulkContext();

  // Set GST to unverified
  await CompanyProfile.updateOne({ user: companyUser._id }, { $set: { gstVerified: false } });

  const matchRes = await runController(requirementController.match, {
    user: { id: companyUser._id.toString(), role: 'company' },
    params: { id: requirement._id.toString() },
    query: {},
    body: {},
  });

  process.env.REQUIRE_GST_VERIFIED_FOR_BULK = 'true';

  await assert.rejects(
    () => runController(requirementController.confirm, {
      user: { id: companyUser._id.toString(), role: 'company' },
      params: { id: requirement._id.toString() },
      body: { quoteHash: matchRes.data.quoteHash, allowPartial: false },
    }),
    { status: 403 }
  );
});

test('max price cap enforced at reservation time', async () => {
  const { companyUser, requirement, productA } = await setupBulkContext();

  // Set requirement maxPricePerKg = 25 (lower than productA's 30)
  await Requirement.updateOne({ _id: requirement._id }, { $set: { maxPricePerKg: 25 } });

  const reqDoc = await Requirement.findById(requirement._id).lean();

  const matchRes = await runController(requirementController.match, {
    user: { id: companyUser._id.toString(), role: 'company' },
    params: { id: requirement._id.toString() },
    query: {},
    body: {},
  });

  // Confirm attempt must reject because product price exceeds maxPricePerKg
  await assert.rejects(
    () => runController(requirementController.confirm, {
      user: { id: companyUser._id.toString(), role: 'company' },
      params: { id: requirement._id.toString() },
      body: { quoteHash: matchRes.data.quoteHash, allowPartial: false },
    })
  );
});
