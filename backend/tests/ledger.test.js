const test = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const { User, Product, Order, InventoryReservation, Payment, Refund, FarmerLedgerEntry, Payout } = require('../models');
const { setGatewayForTests } = require('../config/razorpay');
const settlementService = require('../services/settlementService');
const refundService = require('../services/refundService');
const paymentService = require('../services/paymentService');
const { createOrder } = require('../services/orderService');
const adminController = require('../controllers/adminController');

let mongod;
let fakeGateway;

function setupFakeGateway() {
  const orders = new Map();
  const payments = new Map();
  const refunds = new Map();

  return {
    isConfigured: () => true,
    getKeyId: () => 'rzp_test_ledger_key',
    createOrder: async ({ amountPaise, currency = 'INR', receipt, notes = {} }) => {
      const id = `order_fake_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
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
    createRefund: async (paymentId, { amountPaise, notes, receipt } = {}) => {
      const id = `rfnd_fake_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const refund = { id, payment_id: paymentId, amount: amountPaise, status: 'processing', notes, receipt };
      refunds.set(id, refund);
      return refund;
    },
    fetchRefund: async (id) => refunds.get(id) || null,
    verifyCheckoutSignature: () => true,
    verifyWebhookSignature: () => true,
    _addPayment: (p) => {
      payments.set(p.id, p);
      return p;
    },
  };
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
  await mongod.stop();
});

test.beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Product.deleteMany({}),
    Order.deleteMany({}),
    InventoryReservation.deleteMany({}),
    Payment.deleteMany({}),
    Refund.deleteMany({}),
    FarmerLedgerEntry.deleteMany({}),
    Payout.deleteMany({}),
  ]);
});

async function setupOrderWithCapture({ qtyKg = 10, pricePerKg = 100 } = {}) {
  const farmer = await User.create({
    firstName: 'Kisan',
    lastName: 'Sharma',
    email: `farmer_${Date.now()}_${Math.random()}@test.com`,
    passwordHash: 'hashed_pass_123',
    role: 'farmer',
    mobile: '9811223344',
    status: 'active',
  });

  const buyer = await User.create({
    firstName: 'Anita',
    lastName: 'Deshmukh',
    email: `buyer_${Date.now()}_${Math.random()}@test.com`,
    passwordHash: 'hashed_pass_123',
    role: 'buyer',
    mobile: '9811223355',
    status: 'active',
  });

  const admin = await User.create({
    firstName: 'Admin',
    lastName: 'Super',
    email: `admin_${Date.now()}_${Math.random()}@test.com`,
    passwordHash: 'hashed_pass_123',
    role: 'admin',
    mobile: '9811223366',
    status: 'active',
  });

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Rice',
    category: 'grains',
    quantityKg: qtyKg * 2,
    pricePerKg,
    status: 'active',
    location: 'Pune',
    availableFrom: '2026-03-01',
  });

  const orderResult = await createOrder({
    buyerId: buyer._id.toString(),
    orderType: 'individual',
    deliveryAddress: 'Pune Market',
    items: [{ productId: product._id.toString(), quantityKg: qtyKg }],
  });

  const paymentData = await paymentService.createPaymentForOrder(
    { id: buyer._id.toString(), role: 'buyer' },
    orderResult.orderId,
    `idem_key_${Date.now()}_${Math.random()}`
  );

  const gwPaymentId = `pay_cap_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  fakeGateway._addPayment({
    id: gwPaymentId,
    order_id: paymentData.gatewayOrderId,
    amount: paymentData.amountPaise,
    currency: 'INR',
    status: 'captured',
  });

  await paymentService.verifyCheckout({
    userId: buyer._id.toString(),
    orderId: orderResult.orderId,
    razorpay_order_id: paymentData.gatewayOrderId,
    razorpay_payment_id: gwPaymentId,
    razorpay_signature: 'dummy_sig',
  });

  const order = await Order.findById(orderResult.orderId);
  const payment = await Payment.findOne({ order: order._id, status: 'captured' });

  return { farmer, buyer, admin, product, order, payment };
}

test('on payment capture, creates sale and platform_fee rows with status pending', async () => {
  const { farmer, order, payment } = await setupOrderWithCapture({ qtyKg: 10, pricePerKg: 100 });

  const entries = await FarmerLedgerEntry.find({ order: order._id });
  assert.strictEqual(entries.length, 2);

  const saleEntry = entries.find((e) => e.type === 'sale');
  const feeEntry = entries.find((e) => e.type === 'platform_fee');

  assert.ok(saleEntry);
  assert.strictEqual(String(saleEntry.farmer), String(farmer._id));
  assert.strictEqual(saleEntry.amountPaise, 100000); // 1000 INR
  assert.strictEqual(saleEntry.status, 'pending');

  assert.ok(feeEntry);
  assert.strictEqual(String(feeEntry.farmer), String(farmer._id));
  assert.strictEqual(feeEntry.status, 'pending');
});

test('item delivered transitions ledger entries to earned with availableAt hold', async () => {
  const { farmer, order } = await setupOrderWithCapture({ qtyKg: 10, pricePerKg: 100 });

  // Mark farmer items delivered
  const modified = await settlementService.markFarmerItemsDelivered(order._id, farmer._id);
  assert.ok(modified >= 1);

  const earnedEntries = await FarmerLedgerEntry.find({ order: order._id, status: 'earned' });
  assert.strictEqual(earnedEntries.length, 2);

  for (const entry of earnedEntries) {
    assert.ok(entry.availableAt instanceof Date);
    // availableAt must be in the future (default 2 days hold)
    assert.ok(entry.availableAt.getTime() > Date.now());
  }
});

test('promotePayable moves matured earned entries to payable', async () => {
  const { farmer, order } = await setupOrderWithCapture({ qtyKg: 10, pricePerKg: 100 });
  await settlementService.markFarmerItemsDelivered(order._id, farmer._id);

  // Simulate hold period expiration (availableAt in the past)
  await FarmerLedgerEntry.updateMany(
    { order: order._id, status: 'earned' },
    { $set: { availableAt: new Date(Date.now() - 10000) } }
  );

  const promoted = await settlementService.promotePayable(new Date());
  assert.strictEqual(promoted, 2);

  const payableEntries = await FarmerLedgerEntry.find({ order: order._id, status: 'payable' });
  assert.strictEqual(payableEntries.length, 2);
});

test('admin payout lifecycle: create, validate payable, mark paid with UTR, prevent double payout', async () => {
  const { farmer, admin, order } = await setupOrderWithCapture({ qtyKg: 10, pricePerKg: 100 });
  await settlementService.markFarmerItemsDelivered(order._id, farmer._id);

  // Matures to payable
  await FarmerLedgerEntry.updateMany(
    { order: order._id, status: 'earned' },
    { $set: { availableAt: new Date(Date.now() - 10000) } }
  );
  await settlementService.promotePayable(new Date());

  const payableEntries = await FarmerLedgerEntry.find({ order: order._id, status: 'payable', farmer: farmer._id });
  const entryIds = payableEntries.map((e) => e._id.toString());

  // 1. Create payout
  const payout = await settlementService.createPayout({
    farmerId: farmer._id.toString(),
    entryIds,
    adminUserId: admin._id.toString(),
    note: 'Weekly farmer batch',
  });

  assert.strictEqual(payout.status, 'processing');
  assert.strictEqual(payout.amountPaise, 100000);

  // 2. Double payout attempt of same entries MUST be rejected
  await assert.rejects(
    async () => {
      await settlementService.createPayout({
        farmerId: farmer._id.toString(),
        entryIds,
        adminUserId: admin._id.toString(),
      });
    },
    /not eligible for payout/
  );

  // 3. Mark payout as paid with authoritative UTR
  const updatedPayout = await settlementService.updatePayoutStatus(payout._id, {
    status: 'paid',
    utr: 'UTR987654321098',
    adminUserId: admin._id.toString(),
  });

  assert.strictEqual(updatedPayout.status, 'paid');
  assert.strictEqual(updatedPayout.utr, 'UTR987654321098');

  // Verify ledger rows are now paid_out
  const paidEntries = await FarmerLedgerEntry.find({ _id: { $in: entryIds } });
  for (const pe of paidEntries) {
    assert.strictEqual(pe.status, 'paid_out');
  }
});

test('payout failure returns entries to payable and never marks paid', async () => {
  const { farmer, admin, order } = await setupOrderWithCapture({ qtyKg: 10, pricePerKg: 100 });
  await settlementService.markFarmerItemsDelivered(order._id, farmer._id);

  await FarmerLedgerEntry.updateMany(
    { order: order._id, status: 'earned' },
    { $set: { availableAt: new Date(Date.now() - 10000) } }
  );
  await settlementService.promotePayable(new Date());

  const payableEntries = await FarmerLedgerEntry.find({ order: order._id, status: 'payable' });
  const entryIds = payableEntries.map((e) => e._id.toString());

  const payout = await settlementService.createPayout({
    farmerId: farmer._id.toString(),
    entryIds,
    adminUserId: admin._id.toString(),
  });

  assert.strictEqual(payout.status, 'processing');

  // Payout transfer fails (e.g. invalid account details)
  const failedPayout = await settlementService.updatePayoutStatus(payout._id, {
    status: 'failed',
    note: 'Bank account inactive',
    adminUserId: admin._id.toString(),
  });

  assert.strictEqual(failedPayout.status, 'failed');

  // Entries must be reverted to payable and unlinked from payout
  const revertedEntries = await FarmerLedgerEntry.find({ _id: { $in: entryIds } });
  for (const re of revertedEntries) {
    assert.strictEqual(re.status, 'payable');
    assert.strictEqual(re.payout, null);
  }
});

test('recomputed farmer earnings balance equals sum of rows', async () => {
  const { farmer, order } = await setupOrderWithCapture({ qtyKg: 10, pricePerKg: 50 }); // 50000 paise

  // Initially in awaiting (pending)
  const earnings1 = await settlementService.getFarmerEarnings(farmer._id);
  assert.strictEqual(earnings1.balances.awaitingPaise, 50000);
  assert.strictEqual(earnings1.balances.earnedPaise, 0);
  assert.strictEqual(earnings1.balances.payablePaise, 0);

  // Delivered -> moves to earned
  await settlementService.markFarmerItemsDelivered(order._id, farmer._id);
  const earnings2 = await settlementService.getFarmerEarnings(farmer._id);
  assert.strictEqual(earnings2.balances.awaitingPaise, 0);
  assert.strictEqual(earnings2.balances.earnedPaise, 50000);

  // Matured -> moves to payable
  await FarmerLedgerEntry.updateMany({ farmer: farmer._id }, { $set: { availableAt: new Date(Date.now() - 1000) } });
  const earnings3 = await settlementService.getFarmerEarnings(farmer._id);
  assert.strictEqual(earnings3.balances.earnedPaise, 0);
  assert.strictEqual(earnings3.balances.payablePaise, 50000);
});

test('GATE: money in = money out reconciles in tests (captured - refunded = sum of farmer sale + platform fee rows)', async () => {
  const { order, payment } = await setupOrderWithCapture({ qtyKg: 20, pricePerKg: 100 }); // 200000 paise captured
  assert.strictEqual(payment.amountPaise, 200000);

  // Create partial refund for 50000 paise (5 kg)
  const refund = await refundService.createRefund({
    orderId: order._id,
    amountPaise: 50000,
    reason: 'partial_return',
  });
  await refundService.handleRefundProcessed(refund.gatewayRefundId);

  // Check reconciliation:
  const capturedPaise = payment.amountPaise;
  const refundedPaise = refund.amountPaise;
  const netInflowPaise = capturedPaise - refundedPaise; // 150000 paise

  const ledgerEntries = await FarmerLedgerEntry.find({ order: order._id });
  const sumLedgerPaise = ledgerEntries.reduce((sum, e) => sum + e.amountPaise, 0);

  // Gate condition: captured - refunded === sum of sale + fee + adjustment rows
  assert.strictEqual(
    netInflowPaise,
    sumLedgerPaise,
    `GATE check: Money in (${netInflowPaise} paise) must reconcile with net ledger rows (${sumLedgerPaise} paise)`
  );
});

test('admin finance summary aggregates figures accurately', async () => {
  const { admin } = await setupOrderWithCapture({ qtyKg: 10, pricePerKg: 100 });

  let summaryData = null;
  await adminController.financeSummary(
    { user: { id: admin._id.toString(), role: 'admin' } },
    { json: (d) => { summaryData = d; } },
    (err) => { if (err) throw err; }
  );

  assert.ok(summaryData?.success);
  assert.ok(summaryData.summary.capturedPaise >= 100000);
  assert.strictEqual(summaryData.summary.refundedPaise, 0);
  assert.strictEqual(summaryData.summary.netRevenuePaise, summaryData.summary.capturedPaise);
});

test('farmer sees only own ledger and earnings', async () => {
  const { farmer: farmer1 } = await setupOrderWithCapture({ qtyKg: 10, pricePerKg: 100 });

  const farmer2 = await User.create({
    firstName: 'Devi',
    lastName: 'Gowda',
    email: `farmer2_${Date.now()}@test.com`,
    passwordHash: 'hashed_pass_123',
    role: 'farmer',
    mobile: '9844556677',
    status: 'active',
  });

  const earnings1 = await settlementService.getFarmerEarnings(farmer1._id);
  const earnings2 = await settlementService.getFarmerEarnings(farmer2._id);

  assert.strictEqual(earnings1.balances.awaitingPaise, 100000);
  assert.strictEqual(earnings1.recentEntries.length, 2);

  // Farmer 2 has zero earnings and zero entries
  assert.strictEqual(earnings2.balances.awaitingPaise, 0);
  assert.strictEqual(earnings2.recentEntries.length, 0);
});

test('non-admin cannot reach admin finance endpoints', async () => {
  const { requireRole } = require('../middleware/auth');
  const guard = requireRole('admin');

  let errorCaught = null;
  guard(
    { user: { role: 'farmer' } },
    {},
    (err) => { errorCaught = err; }
  );

  assert.ok(errorCaught);
  assert.strictEqual(errorCaught.status, 403);
});
