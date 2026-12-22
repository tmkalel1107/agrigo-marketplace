const router = require('express').Router();
const c = require('../controllers/authController');
const { auth } = require('../middleware/auth');

router.post('/register/farmer', c.registerFarmer);
router.post('/register/buyer', c.registerBuyer);
router.post('/register/company', c.registerCompany);
router.post('/login', c.login);
router.get('/me', auth, c.me);
router.put('/profile', auth, c.updateProfile);
router.delete('/account', auth, c.deleteAccount);
module.exports = router;
