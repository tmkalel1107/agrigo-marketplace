// Run with: npm test   (uses Node's built-in test runner, no extra packages)
const test = require('node:test');
const assert = require('node:assert');
const { matchRequirement, isEligible, WEIGHTS } = require('../services/matching');

const mk = (id, kg, price, dist, date, rating, grade = 'A', name = 'Wheat') => ({
  productId: id, farmerId: id, farmerName: 'Farmer ' + id, name, availableKg: kg, pricePerKg: price,
  grade, availableFrom: date, distanceKm: dist, rating,
});

const requirement = { productName: 'wheat', quantityKg: 300000, maxPricePerKg: 30, minGrade: 'A', neededBy: '2026-10-20', maxDistanceKm: null };
const TODAY = '2026-10-04';

test('weights add up to 1', () => {
  assert.ok(Math.abs(Object.values(WEIGHTS).reduce((a, b) => a + b, 0) - 1) < 1e-9);
});

test('the 300-tonne example: A+B+C+D (100+70+80+50 T) fulfil the requirement exactly', () => {
  const products = [
    mk(1, 100000, 25, 40, '2026-10-15', 4.8), mk(2, 70000, 25, 60, '2026-10-16', 4.5),
    mk(3, 80000, 25, 30, '2026-10-17', 4.7), mk(4, 50000, 25, 80, '2026-10-18', 4.2),
  ];
  const { plan } = matchRequirement(requirement, products, TODAY);
  assert.strictEqual(plan.fulfilled, true);
  assert.strictEqual(plan.allocatedKg, 300000);
  assert.strictEqual(plan.shortfallKg, 0);
  assert.strictEqual(plan.farmersCount, 4);
  assert.strictEqual(plan.totalCost, 300000 * 25);
});

test('hard filters drop wrong grade, too-late, too-expensive and other-crop products', () => {
  const bad = [
    mk(1, 1000, 25, 10, '2026-10-15', 5, 'B'),            // grade too low
    mk(2, 1000, 25, 10, '2026-10-25', 5),                 // ready after deadline
    mk(3, 1000, 45, 10, '2026-10-15', 5),                 // above max price
    mk(4, 1000, 25, 10, '2026-10-15', 5, 'A', 'Rice'),    // different product
    mk(5, 0, 25, 10, '2026-10-15', 5),                    // nothing available
  ];
  bad.forEach((p) => assert.strictEqual(isEligible(requirement, p), false));
  assert.strictEqual(matchRequirement(requirement, bad, TODAY).candidatesFound, 0);
});

test('closer, better-rated farmer ranks above a far one at the same price', () => {
  const near = mk(1, 50000, 25, 20, '2026-10-15', 4.8);
  const far = mk(2, 50000, 25, 250, '2026-10-15', 4.7);
  const { ranked } = matchRequirement({ ...requirement, quantityKg: 50000 }, [far, near], TODAY);
  assert.strictEqual(ranked[0].productId, 1);
});

test('reports a shortfall when supply is not enough', () => {
  const { plan } = matchRequirement(requirement, [mk(1, 100000, 25, 40, '2026-10-15', 4.8)], TODAY);
  assert.strictEqual(plan.fulfilled, false);
  assert.strictEqual(plan.shortfallKg, 200000);
});

test('a single big farmer is preferred over many small ones (fewer pickups)', () => {
  const big = mk(1, 300000, 25, 40, '2026-10-15', 4.5);
  const smalls = [2, 3, 4].map((i) => mk(i, 100000, 25, 40, '2026-10-15', 4.5));
  const { plan } = matchRequirement(requirement, [...smalls, big], TODAY);
  assert.strictEqual(plan.farmersCount, 1);
});

test('does not allocate more than a farmer has, and stops once covered', () => {
  const products = [mk(1, 400000, 25, 10, '2026-10-15', 5), mk(2, 400000, 26, 10, '2026-10-15', 5)];
  const { plan } = matchRequirement(requirement, products, TODAY);
  assert.strictEqual(plan.allocations.length, 1);
  assert.strictEqual(plan.allocations[0].allocatedKg, 300000);
});

test('unknown distance and no rating do not crash scoring', () => {
  const { ranked } = matchRequirement(requirement, [mk(1, 1000, 25, null, '2026-10-15', 0)], TODAY);
  assert.strictEqual(ranked.length, 1);
  assert.ok(ranked[0].score > 0);
});
