const router = require('express').Router();
const c = require('../controllers/deliveryController');
const { auth, requireRole } = require('../middleware/auth');

router.use(auth);
router.get('/', requireRole('admin', 'farmer'), c.list);
router.patch('/:id/assign', requireRole('admin'), c.assign);
router.patch('/:id/status', requireRole('admin'), c.updateStatus); // MVP: admin plays the logistics provider
module.exports = router;
