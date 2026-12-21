const test = require('node:test');
const assert = require('node:assert');
const { mapProduct } = require('../controllers/productController');
const { resolveProductImage, PRODUCT_IMAGE_MAP } = require('../utils/productImages');

test('grade filter rank logic correctly handles minimum grade thresholds', () => {
  const gradeRank = { C: 1, B: 2, A: 3 };

  const getGradesForMin = (grade) => {
    const minRank = gradeRank[grade] || 1;
    return Object.entries(gradeRank).filter(([, r]) => r >= minRank).map(([g]) => g);
  };

  // Min grade A should only accept A
  const gradesA = getGradesForMin('A');
  assert.deepStrictEqual(gradesA, ['A']);

  // Min grade B should accept A and B
  const gradesB = getGradesForMin('B');
  assert.deepStrictEqual(gradesB.sort(), ['A', 'B'].sort());

  // Min grade C should accept A, B, and C
  const gradesC = getGradesForMin('C');
  assert.deepStrictEqual(gradesC.sort(), ['A', 'B', 'C'].sort());
});

test('mapProduct correctly produces flat product shape with farmer ratings and verification', () => {
  const mockHydratedProduct = {
    _id: '507f1f77bcf86cd799439011',
    farmer: {
      _id: '507f1f77bcf86cd799439012',
      firstName: 'Ramesh',
      lastName: 'Patil',
    },
    farmerName: 'Ramesh Patil',
    farmerRating: 4.8,
    farmerRatingCount: 15,
    farmerVerified: true,
    name: 'Wheat',
    category: 'grains',
    quantityKg: 100000,
    pricePerKg: 25,
    grade: 'A',
    availableFrom: '2026-10-15',
    location: 'Kolhapur',
    latitude: 16.7,
    longitude: 74.2,
    description: 'Fresh wheat',
    imageUrl: '/wheat.png',
    status: 'active',
    distanceKm: 42.5,
  };

  const mapped = mapProduct(mockHydratedProduct);
  assert.strictEqual(mapped.id, '507f1f77bcf86cd799439011');
  assert.strictEqual(mapped.farmerName, 'Ramesh Patil');
  assert.strictEqual(mapped.farmerRating, 4.8);
  assert.strictEqual(mapped.farmerRatingCount, 15);
  assert.strictEqual(mapped.farmerVerified, true);
  assert.strictEqual(mapped.distanceKm, 42.5);
  assert.strictEqual(mapped.pricePerKg, 25);
  assert.strictEqual(mapped.grade, 'A');
});

test('product image resolver returns the correct crop-specific image for each product name', () => {
  assert.strictEqual(resolveProductImage('Wheat'), PRODUCT_IMAGE_MAP.wheat);
  assert.strictEqual(resolveProductImage('Red Onion'), PRODUCT_IMAGE_MAP.onion);
  assert.strictEqual(resolveProductImage('Yellow Soybean'), PRODUCT_IMAGE_MAP.soybean);
  assert.strictEqual(resolveProductImage('Tur Dal (Pigeon Pea)'), PRODUCT_IMAGE_MAP.dal);
  assert.strictEqual(resolveProductImage('Sunflower Seeds'), PRODUCT_IMAGE_MAP['sunflower seeds']);
  assert.strictEqual(resolveProductImage('Tomato'), PRODUCT_IMAGE_MAP.tomato);
  assert.notStrictEqual(resolveProductImage('Tomato'), PRODUCT_IMAGE_MAP.soybean);
});
