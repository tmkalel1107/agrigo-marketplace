const { Notification } = require('../models');
const { asyncHandler } = require('../utils/errors');

exports.list = asyncHandler(async (req, res) => {
  const rows = await Notification.find({ user: req.user.id }).sort({ createdAt: -1 }).limit(50).lean();
  const unreadCount = await Notification.countDocuments({ user: req.user.id, isRead: false });
  res.json({ success: true, unread: unreadCount, notifications: rows.map((n) => ({ ...n, id: n._id.toString() })) });
});

exports.markAllRead = asyncHandler(async (req, res) => {
  await Notification.updateMany({ user: req.user.id, isRead: false }, { $set: { isRead: true } });
  res.json({ success: true });
});
