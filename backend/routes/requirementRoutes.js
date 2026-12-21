const router = require('express').Router();
const c = require('../controllers/requirementController');
const { auth, requireRole } = require('../middleware/auth');

router.use(auth);
router.post('/', requireRole('company'), c.create);
router.get('/', requireRole('company', 'admin'), c.list);
router.get('/:id', requireRole('company', 'admin'), c.getOne);
router.get('/:id/match', requireRole('company', 'admin'), c.match);
router.post('/:id/match', requireRole('company', 'admin'), c.match);
router.post('/:id/confirm', requireRole('company'), c.confirm);
router.post('/:id/cancel', requireRole('company', 'admin'), c.cancel);
router.delete('/:id', requireRole('company', 'admin'), c.cancel);
module.exports = router;
