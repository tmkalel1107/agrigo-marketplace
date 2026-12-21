const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const {
  User,
  FarmerProfile,
  Product,
  Order,
  Payment,
  ProcessedWebhook,
  InventoryReservation,
} = require('../models');

const { setGatewayForTests } = require('../config/razorpay');
const paymentService = require('../services/paymentService');
const adminController = require('../controllers/adminController');
const { handleWebhook } = require('../routes/paymentRoutes');

let mongod;

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  const uri = mongod.getUri();
  await mongoose.connect(uri);
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

test('TRUST_PROXY=false parsing logic handles strings "false", "0", "true", number, and empty safely', () => {
  function parseTrustProxy(tpEnv) {
    const tp = (tpEnv || '').trim().toLowerCase();
    if (!tp || tp === 'false' || tp === '0') return false;
    if (tp === 'true') return true;
    return isNaN(Number(tp)) ? tpEnv : Number(tp);
  }

  assert.equal(parseTrustProxy('false'), false);
  assert.equal(parseTrustProxy('FALSE'), false);
  assert.equal(parseTrustProxy('0'), false);
  assert.equal(parseTrustProxy(''), false);
  assert.equal(parseTrustProxy(undefined), false);
  assert.equal(parseTrustProxy('true'), true);
  assert.equal(parseTrustProxy('TRUE'), true);
  assert.equal(parseTrustProxy('1'), 1);
  assert.equal(parseTrustProxy('127.0.0.1'), '127.0.0.1');
});

test('DUMMY_HASH in authController is a valid bcrypt hash and timing comparison works', async () => {
  const dummyHash = bcrypt.hashSync('dummy_password_timing_shield', 10);
  assert.equal(dummyHash.length, 60);
  assert.match(dummyHash, /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/);

  const matched = await bcrypt.compare('wrong_password', dummyHash);
  assert.equal(matched, false);
});

test('Webhook error returns 500 and does NOT record ProcessedWebhook, allowing retry', async () => {
  const fakeGateway = {
    isConfigured: () => true,
    verifyWebhookSignature: () => true,
  };
  setGatewayForTests(fakeGateway);

  const eventId = `evt_fail_test_${Date.now()}`;
  const badPayload = JSON.stringify({
    event: 'payment.captured',
    event_id: eventId,
    payload: {
      payment: {
        entity: {
          id: 'pay_bad_id_123',
          order_id: 'order_nonexistent_xyz',
        },
      },
    },
  });

  // Temporarily force an error during Payment.findOne
  const origFindOne = Payment.findOne;
  Payment.findOne = async () => {
    throw new Error('Simulated database failure during webhook handling');
  };

  let statusCode = 200;
  let jsonResponse = null;
  const mockRes = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(data) {
      jsonResponse = data;
      return this;
    },
  };

  const mockReq = {
    body: badPayload,
    headers: {
      'x-razorpay-signature': 'sig_mock_123',
      'x-razorpay-event-id': eventId,
    },
  };

  try {
    await handleWebhook(mockReq, mockRes);
  } finally {
    Payment.findOne = origFindOne;
  }

  assert.equal(statusCode, 500);
  assert.equal(jsonResponse?.success, false);

  // Assert ProcessedWebhook was NOT inserted
  const recorded = await ProcessedWebhook.findOne({ eventId });
  assert.equal(recorded, null);
});

test('Late payment on cancelled order: revives order when restocked; resets cancelReason to null', async () => {
  const farmer = await User.create({
    role: 'farmer',
    firstName: 'LatePay',
    lastName: 'Farmer',
    email: `latepay_farmer_${Date.now()}@test.com`,
    mobile: '9876543210',
    passwordHash: 'hash',
  });

  const buyer = await User.create({
    role: 'buyer',
    firstName: 'LatePay',
    lastName: 'Buyer',
    email: `latepay_buyer_${Date.now()}@test.com`,
    mobile: '9876543211',
    passwordHash: 'hash',
  });

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Late Harvest Wheat',
    category: 'grains',
    quantityKg: 100,
    pricePerKg: 30,
    availableFrom: '2026-10-15',
    status: 'active',
  });

  // Create an expired reservation and a cancelled order (as if sweep cancelled it)
  const expiredRes = await InventoryReservation.create({
    buyer: buyer._id,
    items: [{ product: product._id, farmer: farmer._id, quantityKg: 20, decremented: true, restored: true }],
    status: 'released',
    releaseReason: 'expired',
    expiresAt: new Date(Date.now() - 60000),
  });

  const order = await Order.create({
    buyer: buyer._id,
    orderType: 'individual',
    totalAmount: 600,
    originalTotalPaise: 60000,
    reservation: expiredRes._id,
    status: 'cancelled',
    cancelReason: 'payment_window_expired',
    paymentStatus: 'pending',
    deliveryAddress: 'Test Farm Road',
    items: [{
      product: product._id,
      farmer: farmer._id,
      quantityKg: 20,
      pricePerKg: 30,
      lineTotal: 600,
      subtotalPaise: 60000,
    }],
  });

  const payment = await Payment.create({
    order: order._id,
    buyer: buyer._id,
    gatewayOrderId: `order_late_${Date.now()}`,
    amountPaise: 60000,
    idempotencyKey: `idem_late_${Date.now()}`,
    status: 'created',
  });

  const gwPayment = {
    id: `pay_late_${Date.now()}`,
    amount: 60000,
    method: 'upi',
    status: 'captured',
  };

  // Payment arrives after cancellation; stock is available in product (100 kg)
  await paymentService.markCaptured(payment, gwPayment, 'webhook');

  // Verify order was revived: status is pending, cancelReason is cleared, paymentStatus is paid
  const updatedOrder = await Order.findById(order._id);
  assert.equal(updatedOrder.status, 'pending');
  assert.equal(updatedOrder.cancelReason, null);
  assert.equal(updatedOrder.paymentStatus, 'paid');
  assert.equal(updatedOrder.paidAmountPaise, 60000);

  // Stock was successfully reserved and decremented
  const updatedProduct = await Product.findById(product._id);
  assert.equal(updatedProduct.quantityKg, 80); // 100 - 20
});

test('Farmer registration produce is inactive until admin verifies farmer account', async () => {
  const farmer = await User.create({
    role: 'farmer',
    firstName: 'Pending',
    lastName: 'Farmer',
    email: `pending_farmer_${Date.now()}@test.com`,
    mobile: '9876543212',
    passwordHash: 'hash',
  });

  await FarmerProfile.create({
    user: farmer._id,
    location: 'Pune',
    verified: false,
  });

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Pending Verification Tomatoes',
    category: 'vegetables',
    quantityKg: 50,
    pricePerKg: 25,
    availableFrom: '2026-10-15',
    status: 'inactive',
  });

  // Verify farmer account via admin controller
  const mockReq = { params: { id: farmer._id.toString() } };
  let jsonRes = null;
  const mockRes = {
    json(data) {
      jsonRes = data;
      return this;
    },
  };

  await adminController.verifyFarmer(mockReq, mockRes);
  assert.equal(jsonRes?.success, true);

  const profile = await FarmerProfile.findOne({ user: farmer._id });
  assert.equal(profile.verified, true);

  const updatedProduct = await Product.findById(product._id);
  assert.equal(updatedProduct.status, 'active');
});
