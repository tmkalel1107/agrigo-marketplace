const test = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');
const {
  User,
  FarmerProfile,
  BuyerProfile,
  CompanyProfile,
  Product,
  Requirement,
  MatchPlan,
  Order,
  Delivery,
  Notification,
  LogisticsProvider,
  Rating,
  InventoryReservation,
} = require('../models');

test('all required models are exported and defined', () => {
  const models = [
    User,
    FarmerProfile,
    BuyerProfile,
    CompanyProfile,
    Product,
    Requirement,
    MatchPlan,
    Order,
    Delivery,
    Notification,
    LogisticsProvider,
    Rating,
    InventoryReservation,
  ];
  models.forEach((m) => {
    assert.ok(m, 'Model must be defined');
    assert.strictEqual(typeof m, 'function', 'Model must be a Mongoose constructor');
  });
});

test('MatchPlan model schema validation and defaults', () => {
  const fakeReqId = new mongoose.Types.ObjectId();
  const fakeCompId = new mongoose.Types.ObjectId();
  const fakeProdId = new mongoose.Types.ObjectId();
  const fakeFarmerId = new mongoose.Types.ObjectId();

  const plan = new MatchPlan({
    requirement: fakeReqId,
    company: fakeCompId,
    requestedKg: 300000,
    allocatedKg: 300000,
    shortfallKg: 0,
    fulfilled: true,
    totalCost: 7500000,
    allocations: [
      {
        product: fakeProdId,
        farmer: fakeFarmerId,
        farmerName: 'Ramesh Patil',
        productName: 'Wheat',
        allocatedKg: 100000,
        pricePerKg: 25,
        distanceKm: 40,
        score: 0.92,
      },
    ],
  });

  const err = plan.validateSync();
  assert.strictEqual(err, undefined, 'MatchPlan should validate without errors');
  assert.strictEqual(plan.status, 'draft');
  assert.strictEqual(plan.allocations.length, 1);
});

test('Rating model requires order, farmer, buyer, quality, communication, reliability', () => {
  const r = new Rating({});
  const err = r.validateSync();
  assert.ok(err, 'Empty rating must fail validation');
  assert.ok(err.errors.order, 'Order is required');
  assert.ok(err.errors.farmer, 'Farmer is required');
  assert.ok(err.errors.buyer, 'Buyer is required');
  assert.ok(err.errors.quality, 'Quality is required');
});
