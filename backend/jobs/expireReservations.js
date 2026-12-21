const inventoryService = require('../services/inventoryService');

let timer = null;

function start(intervalMs = 60000) {
  if (timer) return timer;

  timer = setInterval(async () => {
    try {
      await inventoryService.recoverStale();
      await inventoryService.sweepExpired();
    } catch (err) {
      console.error('Error in expireReservations background job:', err.message);
    }
  }, intervalMs);

  if (timer && timer.unref) {
    timer.unref();
  }

  return timer;
}

function stop() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

module.exports = { start, stop };
