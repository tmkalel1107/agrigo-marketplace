const router = require('express').Router();
const c = require('../controllers/adminController');
const { auth, requireRole } = require('../middleware/auth');

router.use(auth, requireRole('admin'));
router.get('/stats', c.stats);
router.get('/users', c.users);
router.patch('/users/:id/status', c.setUserStatus);
router.patch('/companies/:id/verify', c.verifyCompany);
router.patch('/farmers/:id/verify', c.verifyFarmer);
router.get('/providers', c.listProviders);
router.post('/providers', c.createProvider);
router.get('/products', c.allProducts);

// Finance & Ledger
router.get('/finance/summary', c.financeSummary);
router.get('/payments', c.listPayments);
router.get('/refunds', c.listRefunds);
router.get('/ledger', c.listLedger);
router.get('/payouts', c.listPayouts);
router.post('/payouts', c.createPayout);
router.patch('/payouts/:id', c.updatePayout);
router.post('/refunds/:id/retry', c.retryRefund);

module.exports = router;
