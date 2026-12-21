const router = require('express').Router();
const c = require('../controllers/orderController');
const { auth, requireRole } = require('../middleware/auth');

router.use(auth);
router.post('/', requireRole('buyer', 'company'), c.create);
router.get('/', c.list);
router.get('/:id', c.getOne);
router.post('/:id/pay', requireRole('buyer', 'company'), c.pay);
router.post('/:id/cancel', requireRole('buyer', 'company'), c.cancel);
router.patch('/:orderId/items/:itemId', requireRole('farmer'), c.farmerRespond);
module.exports = router;
