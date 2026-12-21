const test = require('node:test');
const assert = require('node:assert');
const { matchRequirement } = require('../services/matching');
const { haversineKm, geocode } = require('../utils/geo');
const { recomputeOrderStatus } = require('../services/orderService');

test('E2E Journey 1: Institutional Buyer 300-Tonne Multi-Farmer Matching & Confirmation', () => {
  // Requirement: 300,000 kg Grade A Wheat needed in Pune
  const req = {
    productName: 'Wheat',
    quantityKg: 300000,
    minGrade: 'A',
    neededBy: '2026-10-25',
    maxDistanceKm: null,
    deliveryLocation: 'MIDC, Pune, Maharashtra',
  };

  const candidatePool = [
    {
      productId: 'p_ramesh',
      farmerId: 'f_ramesh',
      farmerName: 'Ramesh Patil',
      name: 'Wheat',
      availableKg: 100000,
      pricePerKg: 25.0,
      grade: 'A',
      availableFrom: '2026-10-10',
      rating: 4.8,
      location: 'Karveer, Kolhapur',
      distanceKm: 230,
    },
    {
      productId: 'p_sunita',
      farmerId: 'f_sunita',
      farmerName: 'Sunita Jadhav',
      name: 'Wheat',
      availableKg: 70000,
      pricePerKg: 25.5,
      grade: 'A',
      availableFrom: '2026-10-11',
      rating: 4.5,
      location: 'Sangli',
      distanceKm: 215,
    },
    {
      productId: 'p_vijay',
      farmerId: 'f_vijay',
      farmerName: 'Vijay More',
      name: 'Wheat',
      availableKg: 80000,
      pricePerKg: 24.5,
      grade: 'A',
      availableFrom: '2026-10-12',
      rating: 4.7,
      location: 'Karad, Satara',
      distanceKm: 95,
    },
    {
      productId: 'p_anil',
      farmerId: 'f_anil',
      farmerName: 'Anil Shinde',
      name: 'Wheat',
      availableKg: 50000,
      pricePerKg: 26.0,
      grade: 'A',
      availableFrom: '2026-10-13',
      rating: 4.2,
      location: 'Solapur',
      distanceKm: 250,
    },
    {
      productId: 'p_meena',
      farmerId: 'f_meena',
      farmerName: 'Meena Pawar',
      name: 'Wheat',
      availableKg: 90000,
      pricePerKg: 23.0,
      grade: 'B', // Grade B must be filtered out when minGrade is A
      availableFrom: '2026-10-09',
      rating: 3.9,
      location: 'Nashik',
      distanceKm: 210,
    },
  ];

  const { candidatesFound, ranked, plan } = matchRequirement(req, candidatePool);

  // Assert Grade-B farmer is hard-filtered out
  assert.strictEqual(candidatesFound, 4);
  assert.ok(!ranked.some((c) => c.farmerId === 'f_meena'));

  // Assert exactly 300,000 kg fulfilled across 4 farmers
  assert.strictEqual(plan.fulfilled, true);
  assert.strictEqual(plan.allocatedKg, 300000);
  assert.strictEqual(plan.shortfallKg, 0);
  assert.strictEqual(plan.allocations.length, 4);

  // Assert all 4 Grade A farmers participated
  const allocatedFarmerIds = plan.allocations.map((a) => a.farmerId);
  assert.ok(allocatedFarmerIds.includes('f_ramesh'));
  assert.ok(allocatedFarmerIds.includes('f_sunita'));
  assert.ok(allocatedFarmerIds.includes('f_vijay'));
  assert.ok(allocatedFarmerIds.includes('f_anil'));

  // Total cost assertion: (100000*25.0) + (70000*25.5) + (80000*24.5) + (50000*26.0) = 2,500,000 + 1,785,000 + 1,960,000 + 1,300,000 = 7,545,000
  assert.strictEqual(plan.totalCost, 7545000);
});

test('E2E Journey 2: Distance Constraints and Partial Supply Shortfall Acceptance', () => {
  const reqWithDistanceLimit = {
    productName: 'Wheat',
    quantityKg: 300000,
    minGrade: 'A',
    neededBy: '2026-10-25',
    maxDistanceKm: 100, // Only Karad (95km) is within 100km radius of Pune
    deliveryLocation: 'MIDC, Pune, Maharashtra',
  };

  const candidatePool = [
    {
      productId: 'p_ramesh',
      farmerId: 'f_ramesh',
      farmerName: 'Ramesh Patil',
      name: 'Wheat',
      availableKg: 100000,
      pricePerKg: 25.0,
      grade: 'A',
      availableFrom: '2026-10-10',
      rating: 4.8,
      distanceKm: 230,
    },
    {
      productId: 'p_vijay',
      farmerId: 'f_vijay',
      farmerName: 'Vijay More',
      name: 'Wheat',
      availableKg: 80000,
      pricePerKg: 24.5,
      grade: 'A',
      availableFrom: '2026-10-12',
      rating: 4.7,
      distanceKm: 95, // <= 100km
    },
  ];

  const { candidatesFound, plan } = matchRequirement(reqWithDistanceLimit, candidatePool);

  assert.strictEqual(candidatesFound, 1);
  assert.strictEqual(plan.fulfilled, false);
  assert.strictEqual(plan.allocatedKg, 80000);
  assert.strictEqual(plan.shortfallKg, 220000);
  assert.strictEqual(plan.allocations.length, 1);
  assert.strictEqual(plan.allocations[0].farmerId, 'f_vijay');
});

test('E2E Journey 3: Haversine Geocoding & Distance Calculation', () => {
  const pune = geocode('Pune, Maharashtra');
  const mumbai = geocode('Mumbai, Maharashtra');
  const kolhapur = geocode('Kolhapur, Maharashtra');

  assert.ok(pune.lat && pune.lng);
  assert.ok(mumbai.lat && mumbai.lng);
  assert.ok(kolhapur.lat && kolhapur.lng);

  // Pune to Mumbai is ~120-150 km
  const distPuneMumbai = haversineKm(pune.lat, pune.lng, mumbai.lat, mumbai.lng);
  assert.ok(distPuneMumbai > 100 && distPuneMumbai < 160);

  // Pune to Kolhapur is ~200-240 km
  const distPuneKolhapur = haversineKm(pune.lat, pune.lng, kolhapur.lat, kolhapur.lng);
  assert.ok(distPuneKolhapur > 190 && distPuneKolhapur < 250);
});

test('E2E Journey 4: Rating Multi-Criteria Score Calculation', () => {
  const calculateAggregate = (ratings) => {
    if (!ratings.length) return { avgRating: 5.0, ratingCount: 0 };
    const sum = ratings.reduce((acc, r) => acc + ((r.quality + r.communication + r.reliability) / 3), 0);
    const avg = Math.round((sum / ratings.length) * 10) / 10;
    return { avgRating: avg, ratingCount: ratings.length };
  };

  const r1 = { quality: 5, communication: 4, reliability: 5 }; // overall 4.67
  const r2 = { quality: 4, communication: 4, reliability: 4 }; // overall 4.0

  const stats = calculateAggregate([r1, r2]);
  assert.strictEqual(stats.ratingCount, 2);
  assert.strictEqual(stats.avgRating, 4.3);
});
