const router = require('express').Router();
const c = require('../controllers/notificationController');
const { auth } = require('../middleware/auth');

router.use(auth);
router.get('/', c.list);
router.post('/read-all', c.markAllRead);
module.exports = router;
