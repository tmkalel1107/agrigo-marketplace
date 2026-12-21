const test = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const {
  User,
  Product,
  Order,
  Requirement,
  MatchPlan,
  Delivery,
  LogisticsProvider,
  InventoryReservation,
  Payment,
  Refund,
  FarmerLedgerEntry,
  Payout,
  CompanyProfile,
} = require('../models');

const { setGatewayForTests } = require('../config/razorpay');
const paymentService = require('../services/paymentService');
const refundService = require('../services/refundService');
const settlementService = require('../services/settlementService');
const reconciliationService = require('../services/reconciliationService');
const { createOrder } = require('../services/orderService');
const orderController = require('../controllers/orderController');
const deliveryController = require('../controllers/deliveryController');
const requirementController = require('../controllers/requirementController');

let mongod;
let fakeGateway;

function setupFakeGateway() {
  const orders = new Map();
  const payments = new Map();
  const refunds = new Map();

  return {
    isConfigured: () => true,
    getKeyId: () => 'rzp_test_e2e_key',
    createOrder: async ({ amountPaise, currency = 'INR', receipt, notes = {} }) => {
      const id = `order_e2e_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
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
      const id = `rfnd_e2e_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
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
    _refunds: refunds,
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
    Requirement.deleteMany({}),
    MatchPlan.deleteMany({}),
    Delivery.deleteMany({}),
    LogisticsProvider.deleteMany({}),
    InventoryReservation.deleteMany({}),
    Payment.deleteMany({}),
    Refund.deleteMany({}),
    FarmerLedgerEntry.deleteMany({}),
    Payout.deleteMany({}),
    CompanyProfile.deleteMany({}),
  ]);
});

test('E2E Journey 1: Buyer individual order -> Payment capture -> Farmer acceptance -> 3PL Delivery -> Ledger mature -> Admin payout with UTR', async () => {
  // 1. Setup actors
  const farmer = await User.create({
    firstName: 'Balwinder',
    lastName: 'Singh',
    email: 'farmer.balwinder@test.com',
    passwordHash: 'hash123',
    role: 'farmer',
    mobile: '9876543210',
    status: 'active',
  });

  const buyer = await User.create({
    firstName: 'Priya',
    lastName: 'Nair',
    email: 'buyer.priya@test.com',
    passwordHash: 'hash123',
    role: 'buyer',
    mobile: '9876543211',
    status: 'active',
  });

  const admin = await User.create({
    firstName: 'Siddharth',
    lastName: 'Mehta',
    email: 'admin.siddharth@test.com',
    passwordHash: 'hash123',
    role: 'admin',
    mobile: '9876543212',
    status: 'active',
  });

  const carrier = await LogisticsProvider.create({
    name: 'AgriLogistics Express',
    contactPhone: '9876543299',
    vehicleTypes: '3-Ton Tata Ace',
    active: true,
  });

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Wheat',
    category: 'grains',
    quantityKg: 100,
    pricePerKg: 50,
    status: 'active',
    location: 'Ludhiana',
    availableFrom: '2026-03-01',
  });

  // 2. Buyer creates order for 20 kg (20 * 50 = ₹1,000 = 100,000 paise)
  const orderResult = await createOrder({
    buyerId: buyer._id.toString(),
    orderType: 'individual',
    deliveryAddress: 'Model Town, Ludhiana',
    items: [{ productId: product._id.toString(), quantityKg: 20 }],
  });

  const orderId = orderResult.orderId;
  const initialOrder = await Order.findById(orderId);
  assert.strictEqual(initialOrder.status, 'awaiting_payment');
  assert.strictEqual(initialOrder.paymentStatus, 'pending');

  // 3. Initiate payment
  const paymentData = await paymentService.createPaymentForOrder(
    { id: buyer._id.toString(), role: 'buyer' },
    orderId,
    `idem_key_${Date.now()}`
  );

  const gwPaymentId = `pay_e2e_journey1_${Date.now()}`;
  fakeGateway._addPayment({
    id: gwPaymentId,
    order_id: paymentData.gatewayOrderId,
    amount: paymentData.amountPaise,
    currency: 'INR',
    status: 'captured',
  });

  // 4. Verify checkout payment
  const verifyRes = await paymentService.verifyCheckout({
    userId: buyer._id.toString(),
    orderId,
    razorpay_order_id: paymentData.gatewayOrderId,
    razorpay_payment_id: gwPaymentId,
    razorpay_signature: 'dummy_sig',
  });
  assert.strictEqual(verifyRes.status, 'paid');

  const paidOrder = await Order.findById(orderId);
  assert.strictEqual(paidOrder.status, 'pending');
  assert.strictEqual(paidOrder.paymentStatus, 'paid');

  // 5. Verify pending ledger entries generated
  const pendingLedger = await FarmerLedgerEntry.find({ order: orderId });
  assert.strictEqual(pendingLedger.length, 2);
  const saleEntry = pendingLedger.find((e) => e.type === 'sale');
  assert.strictEqual(saleEntry.status, 'pending');
  assert.strictEqual(saleEntry.amountPaise, 100000);

  // 6. Farmer accepts and readies the order item
  const itemId = paidOrder.items[0]._id.toString();
  await orderController.farmerRespond(
    { params: { orderId, itemId }, user: { id: farmer._id.toString(), role: 'farmer' }, body: { status: 'accepted' } },
    { json: () => {} },
    (e) => { if (e) throw e; }
  );

  await orderController.farmerRespond(
    { params: { orderId, itemId }, user: { id: farmer._id.toString(), role: 'farmer' }, body: { status: 'ready' } },
    { json: () => {} },
    (e) => { if (e) throw e; }
  );

  // 7. Carrier assigns delivery and executes delivery flow
  const delivery = await Delivery.findOne({ order: orderId });
  assert.ok(delivery);

  delivery.provider = carrier._id;
  delivery.status = 'assigned';
  await delivery.save();

  // Advance delivery: picked_up -> delivered
  await deliveryController.updateStatus(
    { params: { id: delivery._id.toString() }, user: { id: admin._id.toString(), role: 'admin' }, body: { status: 'picked_up' } },
    { json: () => {} },
    (e) => { if (e) throw e; }
  );

  await deliveryController.updateStatus(
    { params: { id: delivery._id.toString() }, user: { id: admin._id.toString(), role: 'admin' }, body: { status: 'delivered' } },
    { json: () => {} },
    (e) => { if (e) throw e; }
  );

  const deliveredOrder = await Order.findById(orderId);
  assert.strictEqual(deliveredOrder.status, 'delivered');

  // 8. Verify ledger entries promoted to earned with hold
  const earnedEntries = await FarmerLedgerEntry.find({ order: orderId, status: 'earned' });
  assert.strictEqual(earnedEntries.length, 2);

  // 9. Time matures -> promote to payable
  await FarmerLedgerEntry.updateMany({ order: orderId }, { $set: { availableAt: new Date(Date.now() - 10000) } });
  const promotedCount = await settlementService.promotePayable(new Date());
  assert.strictEqual(promotedCount, 2);

  const earnings = await settlementService.getFarmerEarnings(farmer._id);
  assert.strictEqual(earnings.balances.payablePaise, 100000);
  assert.strictEqual(earnings.balances.earnedPaise, 0);

  // 10. Admin payout creation and bank settlement with UTR
  const payableEntries = await FarmerLedgerEntry.find({ farmer: farmer._id, status: 'payable' });
  const payout = await settlementService.createPayout({
    farmerId: farmer._id.toString(),
    entryIds: payableEntries.map((e) => e._id.toString()),
    adminUserId: admin._id.toString(),
    note: 'Weekly grain payout',
  });
  assert.strictEqual(payout.status, 'processing');
  assert.strictEqual(payout.amountPaise, 100000);

  const finalizedPayout = await settlementService.updatePayoutStatus(payout._id, {
    status: 'paid',
    utr: 'UTR_E2E_999888',
    adminUserId: admin._id.toString(),
  });
  assert.strictEqual(finalizedPayout.status, 'paid');
  assert.strictEqual(finalizedPayout.utr, 'UTR_E2E_999888');

  // Authoritative check
  const finalEarnings = await settlementService.getFarmerEarnings(farmer._id);
  assert.strictEqual(finalEarnings.balances.paidOutPaise, 100000);
  assert.strictEqual(finalEarnings.balances.payablePaise, 0);
});

test('E2E Journey 2: Company bulk order (Match -> Quote -> Reserve -> Single bulk payment -> Finalized)', async () => {
  const company = await User.create({
    firstName: 'Reliance',
    lastName: 'Retail',
    email: 'company.reliance@test.com',
    passwordHash: 'hash123',
    role: 'company',
    mobile: '9822334455',
    status: 'active',
  });

  await CompanyProfile.create({
    user: company._id,
    companyName: 'Reliance Retail',
    gstNumber: '27AABCR1234A1Z1',
    gstVerified: true,
  });

  const farmer1 = await User.create({
    firstName: 'Harish',
    lastName: 'Reddy',
    email: 'farmer.harish@test.com',
    passwordHash: 'hash123',
    role: 'farmer',
    mobile: '9822334466',
    status: 'active',
  });

  const farmer2 = await User.create({
    firstName: 'Manish',
    lastName: 'Verma',
    email: 'farmer.manish@test.com',
    passwordHash: 'hash123',
    role: 'farmer',
    mobile: '9822334477',
    status: 'active',
  });

  const p1 = await Product.create({
    farmer: farmer1._id,
    name: 'Tomato',
    category: 'vegetables',
    quantityKg: 600,
    pricePerKg: 30,
    status: 'active',
    location: 'Bangalore',
    availableFrom: '2026-03-01',
  });

  const p2 = await Product.create({
    farmer: farmer2._id,
    name: 'Tomato',
    category: 'vegetables',
    quantityKg: 800,
    pricePerKg: 32,
    status: 'active',
    location: 'Bangalore',
    availableFrom: '2026-03-01',
  });

  const requirement = await Requirement.create({
    company: company._id,
    productName: 'Tomato',
    quantityKg: 1000,
    maxPricePerKg: 35,
    deliveryLocation: 'Bangalore Warehouse',
    neededBy: '2026-04-01',
    status: 'open',
  });

  // 1. Get Match and Quote
  let matchData = null;
  await requirementController.match(
    { params: { id: requirement._id.toString() }, user: { id: company._id.toString(), role: 'company' } },
    { json: (d) => { matchData = d; } },
    (e) => { if (e) throw e; }
  );

  assert.ok(matchData.quoteHash);
  assert.ok(matchData.quoteExpiresAt);
  const totalCostPaise = Math.round(Number(matchData.plan.totalCost) * 100);

  // 2. Confirm with quoteHash (All-or-nothing atomic reservation)
  let confirmData = null;
  await requirementController.confirm(
    {
      params: { id: requirement._id.toString() },
      user: { id: company._id.toString(), role: 'company' },
      body: { quoteHash: matchData.quoteHash, allowPartial: false },
    },
    { status(code) { this.statusCode = code; return this; }, json: (d) => { confirmData = d; } },
    (e) => { if (e) throw e; }
  );

  assert.ok(confirmData.success);
  const bulkOrderId = confirmData.orderId;

  // 3. Single bulk payment
  const paymentData = await paymentService.createPaymentForOrder(
    { id: company._id.toString(), role: 'company' },
    bulkOrderId,
    `idem_bulk_${Date.now()}`
  );
  assert.strictEqual(paymentData.amountPaise, totalCostPaise);

  const gwPaymentId = `pay_e2e_bulk_${Date.now()}`;
  fakeGateway._addPayment({
    id: gwPaymentId,
    order_id: paymentData.gatewayOrderId,
    amount: paymentData.amountPaise,
    currency: 'INR',
    status: 'captured',
  });

  await paymentService.verifyCheckout({
    userId: company._id.toString(),
    orderId: bulkOrderId,
    razorpay_order_id: paymentData.gatewayOrderId,
    razorpay_payment_id: gwPaymentId,
    razorpay_signature: 'dummy_sig',
  });

  // 4. Verify bulk order finalized and deliveries created for each farmer
  const finalizedOrder = await Order.findById(bulkOrderId);
  assert.strictEqual(finalizedOrder.status, 'pending');
  assert.strictEqual(finalizedOrder.paymentStatus, 'paid');

  const deliveries = await Delivery.find({ order: bulkOrderId });
  assert.strictEqual(deliveries.length, 2, 'Separate delivery leg per allocated farmer');

  const matchPlan = await MatchPlan.findById(confirmData.planId);
  assert.strictEqual(matchPlan.status, 'confirmed');
});

test('E2E Journey 3: Buyer cancellation after payment -> Refund pending -> Gateway webhook -> Negative ledger adjustments', async () => {
  const farmer = await User.create({
    firstName: 'Suresh',
    lastName: 'Kaur',
    email: `farmer.suresh_${Date.now()}@test.com`,
    passwordHash: 'hash123',
    role: 'farmer',
    mobile: '9833445566',
    status: 'active',
  });

  const buyer = await User.create({
    firstName: 'Deepak',
    lastName: 'Chopra',
    email: `buyer.deepak_${Date.now()}@test.com`,
    passwordHash: 'hash123',
    role: 'buyer',
    mobile: '9833445577',
    status: 'active',
  });

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Rice',
    category: 'grains',
    quantityKg: 50,
    pricePerKg: 40,
    status: 'active',
    location: 'Patna',
    availableFrom: '2026-03-01',
  });

  // Create & pay order
  const orderResult = await createOrder({
    buyerId: buyer._id.toString(),
    orderType: 'individual',
    deliveryAddress: 'Patna Central',
    items: [{ productId: product._id.toString(), quantityKg: 10 }],
  });

  const paymentData = await paymentService.createPaymentForOrder(
    { id: buyer._id.toString(), role: 'buyer' },
    orderResult.orderId,
    `idem_cancel_${Date.now()}`
  );

  const gwPaymentId = `pay_e2e_cancel_${Date.now()}`;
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

  // Buyer cancels order
  await orderController.cancel(
    { params: { id: orderResult.orderId }, user: { id: buyer._id.toString(), role: 'buyer' }, body: { reason: 'buyer_changed_mind' } },
    { json: () => {} },
    (e) => { if (e) throw e; }
  );

  const cancelledOrder = await Order.findById(orderResult.orderId);
  assert.strictEqual(cancelledOrder.status, 'cancelled');
  assert.strictEqual(cancelledOrder.paymentStatus, 'refund_pending');

  const refund = await Refund.findOne({ order: orderResult.orderId });
  assert.strictEqual(refund.status, 'processing');
  assert.strictEqual(refund.amountPaise, 40000);

  // Authoritative webhook arrives
  await refundService.handleRefundProcessed(refund.gatewayRefundId);

  const fullyRefundedOrder = await Order.findById(orderResult.orderId);
  assert.strictEqual(fullyRefundedOrder.paymentStatus, 'refunded');

  const adjustment = await FarmerLedgerEntry.findOne({ order: orderResult.orderId, type: 'adjustment' });
  assert.ok(adjustment);
  assert.strictEqual(adjustment.amountPaise, -40000);
});

test('E2E Journey 4: Late payment after reservation expiry and stock exhaustion -> Automated refund dispatch', async () => {
  const farmer = await User.create({
    firstName: 'Amrit',
    lastName: 'Pal',
    email: `farmer.amrit_${Date.now()}@test.com`,
    passwordHash: 'hash123',
    role: 'farmer',
    mobile: '9844556611',
    status: 'active',
  });

  const buyer = await User.create({
    firstName: 'Vijay',
    lastName: 'Kumar',
    email: `buyer.vijay_${Date.now()}@test.com`,
    passwordHash: 'hash123',
    role: 'buyer',
    mobile: '9844556622',
    status: 'active',
  });

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Barley',
    category: 'grains',
    quantityKg: 20,
    pricePerKg: 30,
    status: 'active',
    location: 'Amritsar',
    availableFrom: '2026-03-01',
  });

  // Create order
  const orderResult = await createOrder({
    buyerId: buyer._id.toString(),
    orderType: 'individual',
    deliveryAddress: 'Amritsar GT Road',
    items: [{ productId: product._id.toString(), quantityKg: 20 }],
  });

  const paymentData = await paymentService.createPaymentForOrder(
    { id: buyer._id.toString(), role: 'buyer' },
    orderResult.orderId,
    `idem_late_${Date.now()}`
  );

  // Reservation expires and stock is completely taken by someone else
  await InventoryReservation.updateOne({ _id: orderResult.reservationId }, { $set: { status: 'released', expiresAt: new Date(Date.now() - 5000) } });
  await Product.updateOne({ _id: product._id }, { $set: { quantityKg: 0, status: 'sold_out' } });

  const gwPaymentId = `pay_e2e_late_${Date.now()}`;
  fakeGateway._addPayment({
    id: gwPaymentId,
    order_id: paymentData.gatewayOrderId,
    amount: paymentData.amountPaise,
    currency: 'INR',
    status: 'captured',
  });

  // Verify checkout past expiry with zero stock available
  await paymentService.verifyCheckout({
    userId: buyer._id.toString(),
    orderId: orderResult.orderId,
    razorpay_order_id: paymentData.gatewayOrderId,
    razorpay_payment_id: gwPaymentId,
    razorpay_signature: 'dummy_sig',
  });

  const lateOrder = await Order.findById(orderResult.orderId);
  assert.strictEqual(lateOrder.paymentStatus, 'refund_pending');

  const refund = await Refund.findOne({ order: orderResult.orderId });
  assert.ok(refund);
  assert.strictEqual(refund.reason, 'late_payment_inventory_unavailable');

  // Authoritative webhook completes the refund
  await refundService.handleRefundProcessed(refund.gatewayRefundId);
  const refundedOrder = await Order.findById(orderResult.orderId);
  assert.strictEqual(refundedOrder.paymentStatus, 'refunded');

  // Verify stock remained 0 (no oversell)
  const freshProduct = await Product.findById(product._id);
  assert.strictEqual(freshProduct.quantityKg, 0);
});

test('E2E Journey 5: Duplicate webhooks idempotency (no double charging, no double deliveries, no duplicate ledger rows)', async () => {
  const farmer = await User.create({
    firstName: 'Kailash',
    lastName: 'Yadav',
    email: `farmer.kailash_${Date.now()}@test.com`,
    passwordHash: 'hash123',
    role: 'farmer',
    mobile: '9855667788',
    status: 'active',
  });

  const buyer = await User.create({
    firstName: 'Rohit',
    lastName: 'Sharma',
    email: `buyer.rohit_${Date.now()}@test.com`,
    passwordHash: 'hash123',
    role: 'buyer',
    mobile: '9855667799',
    status: 'active',
  });

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Mustard',
    category: 'oilseeds',
    quantityKg: 50,
    pricePerKg: 60,
    status: 'active',
    location: 'Jaipur',
    availableFrom: '2026-03-01',
  });

  const orderResult = await createOrder({
    buyerId: buyer._id.toString(),
    orderType: 'individual',
    deliveryAddress: 'Jaipur Pink City',
    items: [{ productId: product._id.toString(), quantityKg: 10 }],
  });

  const paymentData = await paymentService.createPaymentForOrder(
    { id: buyer._id.toString(), role: 'buyer' },
    orderResult.orderId,
    `idem_dup_${Date.now()}`
  );

  const paymentDoc = await Payment.findOne({ gatewayOrderId: paymentData.gatewayOrderId });
  const gwPayment = {
    id: `pay_gw_dup_${Date.now()}`,
    order_id: paymentData.gatewayOrderId,
    amount: paymentData.amountPaise,
    currency: 'INR',
    status: 'captured',
  };

  // 1st capture
  await paymentService.markCaptured(paymentDoc, gwPayment, 'webhook');
  const stockAfterFirstCapture = (await Product.findById(product._id)).quantityKg;
  // 2nd capture (duplicate delivery)
  await paymentService.markCaptured(paymentDoc, gwPayment, 'webhook');

  // Replays must not create another inventory reservation.
  const stockAfterReplay = (await Product.findById(product._id)).quantityKg;
  assert.strictEqual(stockAfterReplay, stockAfterFirstCapture);

  // Deliveries must be exactly 1
  const deliveries = await Delivery.find({ order: orderResult.orderId });
  assert.strictEqual(deliveries.length, 1);

  // Sale ledger rows must be exactly 1
  const saleEntries = await FarmerLedgerEntry.find({ order: orderResult.orderId, type: 'sale' });
  assert.strictEqual(saleEntries.length, 1);
});

test('E2E Journey 6: 20 concurrent buyers racing on limited stock -> exactly correct number succeed without overselling', async () => {
  const farmer = await User.create({
    firstName: 'Devendra',
    lastName: 'Fadnavis',
    email: `farmer.dev_${Date.now()}@test.com`,
    passwordHash: 'hash123',
    role: 'farmer',
    mobile: '9866778899',
    status: 'active',
  });

  // Total stock is 50 kg
  const product = await Product.create({
    farmer: farmer._id,
    name: 'Organic Onion',
    category: 'vegetables',
    quantityKg: 50,
    pricePerKg: 25,
    status: 'active',
    location: 'Nashik',
    availableFrom: '2026-03-01',
  });

  // Create 20 distinct buyers
  const buyers = await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      User.create({
        firstName: `Buyer${i}`,
        lastName: 'Test',
        email: `buyer_${i}_${Date.now()}@test.com`,
        passwordHash: 'hash123',
        role: 'buyer',
        mobile: `98765${String(i).padStart(5, '0')}`,
        status: 'active',
      })
    )
  );

  // Each buyer tries to buy 10 kg concurrently
  const results = await Promise.all(
    buyers.map((b) =>
      createOrder({
        buyerId: b._id.toString(),
        orderType: 'individual',
        deliveryAddress: 'Nashik Warehouse',
        items: [{ productId: product._id.toString(), quantityKg: 10 }],
      }).then(
        (res) => ({ success: true, res }),
        (err) => ({ success: false, err })
      )
    )
  );

  const successes = results.filter((r) => r.success);
  const failures = results.filter((r) => !r.success);

  // Exactly 5 buyers succeed (5 * 10 = 50 kg)
  assert.strictEqual(successes.length, 5);
  // Exactly 15 buyers fail cleanly
  assert.strictEqual(failures.length, 15);

  const freshProduct = await Product.findById(product._id);
  // Stock cannot drop below zero
  assert.strictEqual(freshProduct.quantityKg, 0);
});

test('E2E Journey 7: Reconciliation Service heals paid orders missing ledger rows', async () => {
  const farmer = await User.create({
    firstName: 'Babu',
    lastName: 'Rao',
    email: `farmer.babu_${Date.now()}@test.com`,
    passwordHash: 'hash123',
    role: 'farmer',
    mobile: '9877889900',
    status: 'active',
  });

  const buyer = await User.create({
    firstName: 'Shyam',
    lastName: 'Verma',
    email: `buyer.shyam_${Date.now()}@test.com`,
    passwordHash: 'hash123',
    role: 'buyer',
    mobile: '9877889911',
    status: 'active',
  });

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Cotton',
    category: 'other',
    quantityKg: 100,
    pricePerKg: 70,
    status: 'active',
    location: 'Nagpur',
    availableFrom: '2026-03-01',
  });

  // Create an order in paid status but delete its ledger entries to simulate legacy or interrupted state
  const orderResult = await createOrder({
    buyerId: buyer._id.toString(),
    orderType: 'individual',
    deliveryAddress: 'Nagpur Market',
    items: [{ productId: product._id.toString(), quantityKg: 10 }],
  });

  await Order.updateOne({ _id: orderResult.orderId }, { $set: { paymentStatus: 'paid', status: 'confirmed' } });
  await FarmerLedgerEntry.deleteMany({ order: orderResult.orderId });

  // Verify initially no ledger entries exist
  const countBefore = await FarmerLedgerEntry.countDocuments({ order: orderResult.orderId });
  assert.strictEqual(countBefore, 0);

  // Run reconciliation
  const summary = await reconciliationService.reconcile();
  assert.ok(summary.ordersHealed >= 1);

  // Verify ledger rows were auto-healed
  const countAfter = await FarmerLedgerEntry.countDocuments({ order: orderResult.orderId });
  assert.strictEqual(countAfter, 2);
});
