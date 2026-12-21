const test = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { User, Product, Order, Delivery, Requirement, MatchPlan } = require('../models');
const { createOrder, recomputeOrderStatus } = require('../services/orderService');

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

test.beforeEach(async () => {
  await User.deleteMany({});
  await Product.deleteMany({});
  await Order.deleteMany({});
  await Delivery.deleteMany({});
  await Requirement.deleteMany({});
  await MatchPlan.deleteMany({});
});

test('concurrent createOrder on stock of 10: exactly one succeeds and one is rejected', async () => {
  const farmer = await User.create({
    role: 'farmer',
    firstName: 'Ramesh',
    lastName: 'Patil',
    email: 'ramesh@farm.test',
    mobile: '9876543210',
    passwordHash: 'hash',
    status: 'active',
  });

  const buyer1 = await User.create({
    role: 'buyer',
    firstName: 'Buyer',
    lastName: 'One',
    email: 'buyer1@test.com',
    mobile: '9876543211',
    passwordHash: 'hash',
    status: 'active',
  });

  const buyer2 = await User.create({
    role: 'buyer',
    firstName: 'Buyer',
    lastName: 'Two',
    email: 'buyer2@test.com',
    mobile: '9876543212',
    passwordHash: 'hash',
    status: 'active',
  });

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Wheat Sharbati',
    category: 'grains',
    quantityKg: 10,
    pricePerKg: 30,
    grade: 'A',
    availableFrom: '2026-10-10',
    status: 'active',
  });

  // Fire two concurrent real createOrder calls in parallel for the full 10 kg
  const results = await Promise.allSettled([
    createOrder({
      buyerId: buyer1._id,
      orderType: 'individual',
      deliveryAddress: 'Pune, Maharashtra',
      items: [{ productId: product._id.toString(), quantityKg: 10 }],
    }),
    createOrder({
      buyerId: buyer2._id,
      orderType: 'individual',
      deliveryAddress: 'Pune, Maharashtra',
      items: [{ productId: product._id.toString(), quantityKg: 10 }],
    }),
  ]);

  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');

  assert.strictEqual(fulfilled.length, 1, 'Exactly one order must succeed');
  assert.strictEqual(rejected.length, 1, 'The competing concurrent order must fail');

  const updatedProduct = await Product.findById(product._id);
  assert.strictEqual(updatedProduct.quantityKg, 0, 'Stock cannot be oversold below 0');
  assert.strictEqual(updatedProduct.status, 'sold_out', 'Product is marked sold_out');
});

test('createOrder does not leak stock when seller is blocked', async () => {
  const blockedFarmer = await User.create({
    role: 'farmer',
    firstName: 'Blocked',
    lastName: 'Farmer',
    email: 'blocked@farm.test',
    mobile: '9876543213',
    passwordHash: 'hash',
    status: 'blocked',
  });

  const buyer = await User.create({
    role: 'buyer',
    firstName: 'Buyer',
    lastName: 'Test',
    email: 'buyer_test@test.com',
    mobile: '9876543214',
    passwordHash: 'hash',
    status: 'active',
  });

  const product = await Product.create({
    farmer: blockedFarmer._id,
    name: 'Organic Onion',
    category: 'vegetables',
    quantityKg: 50,
    pricePerKg: 25,
    grade: 'B',
    availableFrom: '2026-10-10',
    status: 'active',
  });

  await assert.rejects(
    async () => {
      await createOrder({
        buyerId: buyer._id,
        orderType: 'individual',
        deliveryAddress: 'Nashik, Maharashtra',
        items: [{ productId: product._id.toString(), quantityKg: 20 }],
      });
    },
    /unavailable from this seller/
  );

  const checkProduct = await Product.findById(product._id);
  assert.strictEqual(checkProduct.quantityKg, 50, 'Stock must remain completely intact');
});

test('cancelled bulk order preserves totalAmount in recomputeOrderStatus and cancels match plan', async () => {
  const buyer = await User.create({
    role: 'company',
    firstName: 'AgriCorp',
    lastName: 'Pvt',
    email: 'corp@test.com',
    mobile: '9876543215',
    passwordHash: 'hash',
    status: 'active',
  });

  const farmer = await User.create({
    role: 'farmer',
    firstName: 'Suresh',
    lastName: 'Patil',
    email: 'suresh@farm.test',
    mobile: '9876543216',
    passwordHash: 'hash',
    status: 'active',
  });

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Bulk Wheat',
    category: 'grains',
    quantityKg: 1000,
    pricePerKg: 20,
    grade: 'A',
    availableFrom: '2026-10-10',
    status: 'active',
  });

  const req = await Requirement.create({
    company: buyer._id,
    productName: 'Bulk Wheat',
    quantityKg: 500,
    minGrade: 'A',
    neededBy: '2026-10-25',
    deliveryLocation: 'Pune, Maharashtra',
    status: 'confirmed',
  });

  const plan = await MatchPlan.create({
    requirement: req._id,
    company: buyer._id,
    requestedKg: 500,
    allocatedKg: 500,
    totalCost: 10000,
    status: 'confirmed',
  });

  const orderResult = await createOrder({
    buyerId: buyer._id,
    orderType: 'bulk',
    requirementId: req._id,
    matchPlanId: plan._id,
    deliveryAddress: 'Pune, Maharashtra',
    items: [{ productId: product._id.toString(), quantityKg: 500 }],
  });

  const order = await Order.findById(orderResult.orderId);
  assert.strictEqual(order.totalAmount, 10000);

  // Mark all items as rejected to simulate buyer cancel
  order.items.forEach((it) => { it.farmerStatus = 'rejected'; });
  order.status = 'cancelled';
  order.paymentStatus = 'paid';
  await order.save();

  const newStatus = await recomputeOrderStatus(order._id);
  assert.strictEqual(newStatus, 'cancelled');

  const updatedOrder = await Order.findById(order._id);
  assert.strictEqual(updatedOrder.totalAmount, 10000, 'Cancelled order must retain original total amount');
  assert.strictEqual(updatedOrder.paymentStatus, 'refunded', 'Paid cancelled order must be marked refunded');

  const updatedReq = await Requirement.findById(req._id);
  assert.strictEqual(updatedReq.status, 'open', 'Requirement is reopened');

  const updatedPlan = await MatchPlan.findById(plan._id);
  assert.strictEqual(updatedPlan.status, 'cancelled', 'MatchPlan is cancelled');
});

test('orderController.cancel executes cleanly without ReferenceError and releases stock', async () => {
  const orderController = require('../controllers/orderController');

  const buyer = await User.create({
    role: 'company',
    firstName: 'AgriCorp2',
    lastName: 'Pvt',
    email: 'corp2@test.com',
    mobile: '9876543217',
    passwordHash: 'hash',
    status: 'active',
  });

  const farmer = await User.create({
    role: 'farmer',
    firstName: 'Vijay',
    lastName: 'Patil',
    email: 'vijay@farm.test',
    mobile: '9876543218',
    passwordHash: 'hash',
    status: 'active',
  });

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Basmati Rice',
    category: 'grains',
    quantityKg: 200,
    pricePerKg: 50,
    grade: 'A',
    availableFrom: '2026-10-10',
    status: 'active',
  });

  const req = await Requirement.create({
    company: buyer._id,
    productName: 'Basmati Rice',
    quantityKg: 100,
    minGrade: 'A',
    neededBy: '2026-10-25',
    deliveryLocation: 'Pune, Maharashtra',
    status: 'confirmed',
  });

  const plan = await MatchPlan.create({
    requirement: req._id,
    company: buyer._id,
    requestedKg: 100,
    allocatedKg: 100,
    totalCost: 5000,
    status: 'confirmed',
  });

  const orderResult = await createOrder({
    buyerId: buyer._id,
    orderType: 'bulk',
    requirementId: req._id,
    matchPlanId: plan._id,
    deliveryAddress: 'Pune, Maharashtra',
    items: [{ productId: product._id.toString(), quantityKg: 100 }],
  });

  const mockReq = {
    params: { id: orderResult.orderId },
    user: { id: buyer._id.toString(), role: 'company' },
  };

  let jsonResult = null;
  const mockRes = {
    json(data) {
      jsonResult = data;
    },
  };

  await orderController.cancel(mockReq, mockRes, (err) => {
    if (err) throw err;
  });

  assert.deepStrictEqual(jsonResult, { success: true });

  const restoredProduct = await Product.findById(product._id);
  assert.strictEqual(restoredProduct.quantityKg, 200, 'Stock restored to original quantity');

  const reopenedReq = await Requirement.findById(req._id);
  assert.strictEqual(reopenedReq.status, 'open');

  const cancelledPlan = await MatchPlan.findById(plan._id);
  assert.strictEqual(cancelledPlan.status, 'cancelled');
});

test('re-assigning carrier on in_transit delivery does not move status backwards', async () => {
  const deliveryController = require('../controllers/deliveryController');
  const { LogisticsProvider } = require('../models');

  const provider1 = await LogisticsProvider.create({
    name: 'Logistics 1',
    contactPhone: '9876543210',
    active: true,
  });

  const provider2 = await LogisticsProvider.create({
    name: 'Logistics 2',
    contactPhone: '9876543211',
    active: true,
  });

  const farmer = await User.create({
    role: 'farmer',
    firstName: 'Farmer',
    lastName: 'Test',
    email: 'farmer_deliv@farm.test',
    mobile: '9876543219',
    passwordHash: 'hash',
    status: 'active',
  });

  const order = await Order.create({
    buyer: farmer._id,
    orderType: 'individual',
    deliveryAddress: 'Pune',
    items: [],
  });

  const delivery = await Delivery.create({
    order: order._id,
    farmer: farmer._id,
    provider: provider1._id,
    status: 'in_transit',
  });

  const mockReq = {
    params: { id: delivery._id.toString() },
    body: {
      providerId: provider2._id.toString(),
      driverName: 'New Driver',
      pickupDate: '2026-10-15',
    },
    user: { id: 'admin1', role: 'admin' },
  };

  let jsonResult = null;
  const mockRes = {
    json(data) {
      jsonResult = data;
    },
  };

  await deliveryController.assign(mockReq, mockRes, (err) => {
    if (err) throw err;
  });

  assert.deepStrictEqual(jsonResult, { success: true });

  const updatedDelivery = await Delivery.findById(delivery._id);
  assert.strictEqual(updatedDelivery.status, 'in_transit', 'Status must remain in_transit when re-assigned');
  assert.strictEqual(updatedDelivery.provider.toString(), provider2._id.toString());
  assert.strictEqual(updatedDelivery.driverName, 'New Driver');
});

test('delivery updateStatus past pending requires an assigned provider', async () => {
  const deliveryController = require('../controllers/deliveryController');

  const farmer = await User.create({
    role: 'farmer',
    firstName: 'Farmer',
    lastName: 'NoProv',
    email: 'farmer_noprov@farm.test',
    mobile: '9876543220',
    passwordHash: 'hash',
    status: 'active',
  });

  const order = await Order.create({
    buyer: farmer._id,
    orderType: 'individual',
    deliveryAddress: 'Pune',
    items: [],
  });

  const delivery = await Delivery.create({
    order: order._id,
    farmer: farmer._id,
    provider: null,
    status: 'pending',
  });

  const mockReq = {
    params: { id: delivery._id.toString() },
    body: { status: 'assigned' },
    user: { id: 'admin1', role: 'admin' },
  };

  let errorCaught = null;
  const mockRes = {
    json() {},
  };

  await deliveryController.updateStatus(mockReq, mockRes, (err) => {
    errorCaught = err;
  });

  assert.ok(errorCaught, 'Should throw error when transitioning to assigned with no provider');
  assert.strictEqual(errorCaught.status, 400);
});

test('productController.update applies delta without overwriting concurrent decrement', async () => {
  const productController = require('../controllers/productController');

  const farmer = await User.create({
    role: 'farmer',
    firstName: 'Farmer',
    lastName: 'Stock',
    email: 'farmer_stock@farm.test',
    mobile: '9876543221',
    passwordHash: 'hash',
    status: 'active',
  });

  const futureDate = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const product = await Product.create({
    farmer: farmer._id,
    name: 'Tomatoes',
    category: 'vegetables',
    quantityKg: 100,
    pricePerKg: 20,
    grade: 'A',
    availableFrom: futureDate,
    status: 'active',
  });

  // Simulate concurrent decrement (order buys 20 kg)
  await Product.updateOne({ _id: product._id }, { $inc: { quantityKg: -20 } });

  // Farmer was looking at 100 kg and edited to 150 kg (diff = +50)
  const mockReq = {
    params: { id: product._id.toString() },
    body: {
      name: 'Tomatoes',
      category: 'vegetables',
      quantityKg: 150,
      prevQuantityKg: 100,
      pricePerKg: 22,
      grade: 'A',
      availableFrom: futureDate,
    },
    user: { id: farmer._id.toString(), role: 'farmer' },
  };

  let jsonResult = null;
  const mockRes = {
    json(data) {
      jsonResult = data;
    },
  };

  await productController.update(mockReq, mockRes, (err) => {
    if (err) throw err;
  });

  assert.deepStrictEqual(jsonResult, { success: true });

  const updatedProduct = await Product.findById(product._id);
  // Initial 100 - 20 (bought) + 50 (added by farmer) = 130 kg
  assert.strictEqual(updatedProduct.quantityKg, 130, 'Final quantity must be 130 kg, preserving the 20 kg purchased');
  assert.strictEqual(updatedProduct.pricePerKg, 22);
});


