const { Notification } = require('../models');

async function notify(userId, title, message) {
  await Notification.create({ user: userId, title, message, isRead: false });
}
module.exports = { notify };
