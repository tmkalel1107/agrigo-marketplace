const test = require('node:test');
const assert = require('node:assert');
const jwt = require('jsonwebtoken');
const { auth, requireRole } = require('../middleware/auth');
const { errorHandler } = require('../middleware/errorHandler');
const { HttpError } = require('../utils/errors');
const { isEmail, isMobile, isGST, requireFields, positiveNumber, oneOf, isDate } = require('../utils/validate');

const TEST_SECRET = 'test_secret_for_unit_tests_12345';
process.env.JWT_SECRET = TEST_SECRET;
process.env.NODE_ENV = 'test';

test('Validation helpers correctly enforce constraints', () => {
  assert.strictEqual(isEmail('farmer@agrigo.com'), true);
  assert.strictEqual(isEmail('bad-email'), false);

  assert.strictEqual(isMobile('9876543210'), true);
  assert.strictEqual(isMobile('12345'), false);

  assert.strictEqual(isGST('27AAAAA0000A1Z5'), true);
  assert.strictEqual(isGST('invalid-gst'), false);

  assert.strictEqual(isDate('2026-10-15'), true);
  assert.strictEqual(isDate('2026/10/15'), false);
  assert.strictEqual(isDate('invalid-date'), false);
  assert.strictEqual(isDate('2026-02-31'), false); // Strict calendar date check (Feb 31 invalid)
  assert.strictEqual(isDate('2026-04-31'), false); // Strict calendar date check (Apr 31 invalid)

  assert.strictEqual(positiveNumber('50', 'qty'), 50);
  assert.throws(() => positiveNumber('-5', 'qty'), /greater than 0/);
  assert.throws(() => positiveNumber('abc', 'qty'), /greater than 0/);

  assert.strictEqual(oneOf('grains', ['vegetables', 'grains'], 'category'), 'grains');
  assert.throws(() => oneOf('dairy', ['vegetables', 'grains'], 'category'), /must be one of/);

  assert.doesNotThrow(() => requireFields({ name: 'Wheat', price: 25 }, ['name', 'price']));
  assert.throws(() => requireFields({ name: 'Wheat' }, ['name', 'price']), /Missing required field/);
});

test('Auth middleware rejects missing or invalid JWT tokens', (t, done) => {
  const reqWithoutAuth = { headers: {} };
  const res = {};
  auth(reqWithoutAuth, res, (err) => {
    assert.ok(err instanceof HttpError);
    assert.strictEqual(err.status, 401);
    assert.match(err.message, /log in/i);

    const reqWithBadToken = { headers: { authorization: 'Bearer invalid.jwt.token' } };
    auth(reqWithBadToken, res, (err2) => {
      assert.ok(err2 instanceof HttpError);
      assert.strictEqual(err2.status, 401);
      assert.match(err2.message, /expired or invalid/i);

      // Valid token test
      const validToken = jwt.sign({ id: '507f1f77bcf86cd799439011', role: 'farmer' }, TEST_SECRET);
      const reqWithValidToken = { headers: { authorization: `Bearer ${validToken}` } };
      auth(reqWithValidToken, res, (err3) => {
        assert.strictEqual(err3, undefined);
        assert.strictEqual(reqWithValidToken.user.id, '507f1f77bcf86cd799439011');
        assert.strictEqual(reqWithValidToken.user.role, 'farmer');
        done();
      });
    });
  });
});

test('requireRole middleware restricts unauthorized roles', () => {
  const farmerUserReq = { user: { id: '1', role: 'farmer' } };
  const buyerUserReq = { user: { id: '2', role: 'buyer' } };
  const res = {};

  const farmerOnly = requireRole('farmer');
  farmerOnly(farmerUserReq, res, (err) => {
    assert.strictEqual(err, undefined);
  });

  farmerOnly(buyerUserReq, res, (err) => {
    assert.ok(err instanceof HttpError);
    assert.strictEqual(err.status, 403);
    assert.match(err.message, /not allowed/i);
  });
});

test('Error handler middleware formats standard JSON error payloads', () => {
  const mockRes = () => {
    const res = {
      statusCode: null,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        return this;
      },
    };
    return res;
  };

  const res1 = mockRes();
  errorHandler(new HttpError(404, 'Product not found'), {}, res1, () => {});
  assert.strictEqual(res1.statusCode, 404);
  assert.strictEqual(res1.body.success, false);
  assert.strictEqual(res1.body.message, 'Product not found');

  const res2 = mockRes();
  errorHandler({ code: 11000, keyValue: { email: 'test@demo.com' } }, {}, res2, () => {});
  assert.strictEqual(res2.statusCode, 409);
  assert.strictEqual(res2.body.success, false);
  assert.match(res2.body.message, /already exists/i);
});
