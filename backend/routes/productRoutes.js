const router = require('express').Router();
const c = require('../controllers/productController');
const { auth, requireRole } = require('../middleware/auth');

router.get('/', c.search);                                   // public
router.get('/mine', auth, requireRole('farmer'), c.mine);    // must be BEFORE '/:id'
router.get('/:id', c.getOne);                                // public
router.post('/', auth, requireRole('farmer'), c.create);
router.put('/:id', auth, requireRole('farmer'), c.update);
router.delete('/:id', auth, requireRole('farmer'), c.remove);
module.exports = router;
