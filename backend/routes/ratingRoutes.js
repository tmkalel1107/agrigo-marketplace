const router = require('express').Router();
const c = require('../controllers/ratingController');
const { auth, requireRole } = require('../middleware/auth');

router.post('/', auth, requireRole('buyer', 'company'), c.create);
router.get('/farmer/:id', c.forFarmer);
module.exports = router;
