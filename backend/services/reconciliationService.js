const mongoose = require('mongoose');
const { Payment, Refund, Order, FarmerLedgerEntry, PaymentAuditLog } = require('../models');
const { getGateway } = require('../config/razorpay');
const paymentService = require('./paymentService');
const refundService = require('./refundService');
const settlementService = require('./settlementService');

let timer = null;

/**
 * Authoritative financial reconciliation run:
 * 1. Resolves dangling created/authorized payments older than 15 min.
 * 2. Resolves processing refunds older than 1 hour.
 * 3. Identifies and heals paid orders missing settlement ledger entries.
 * 4. Logs audit trail for all auto-healed records.
 */
async function reconcile({ now = new Date() } = {}) {
  // Ensure DB connection if run from standalone CLI
  if (mongoose.connection.readyState === 0) {
    const { connectDB } = require('../config/db');
    await connectDB();
  }

  const gateway = getGateway();
  const summary = {
    startedAt: now.toISOString(),
    paymentsChecked: 0,
    paymentsHealed: 0,
    refundsChecked: 0,
    refundsHealed: 0,
    ordersChecked: 0,
    ordersHealed: 0,
    flaggedForAdmin: [],
  };

  // 1. Reconcile Payments stuck in created/authorized older than 15 min
  const paymentThreshold = new Date(now.getTime() - 15 * 60 * 1000);
  const pendingPayments = await Payment.find(
    mongoose.trusted({
      status: { $in: ['created', 'authorized'] },
      createdAt: { $lte: paymentThreshold },
    })
  );

  summary.paymentsChecked = pendingPayments.length;

  for (const p of pendingPayments) {
    if (gateway && gateway.isConfigured && gateway.isConfigured()) {
      try {
        const gwPayments = await gateway.fetchPaymentsOfOrder(p.gatewayOrderId);
        const captured = (gwPayments?.items || []).find((item) => item.status === 'captured');

        if (captured) {
          await paymentService.markCaptured(p, captured, 'reconciliation_job');
          summary.paymentsHealed++;
        } else {
          const failed = (gwPayments?.items || []).find((item) => item.status === 'failed');
          if (failed) {
            await paymentService.handlePaymentFailed(p, failed.error_code || 'GATEWAY_FAILED', failed.error_description || 'Payment failed at gateway');
            summary.paymentsHealed++;
          } else {
            summary.flaggedForAdmin.push({
              type: 'payment_stuck_unresolved',
              paymentId: p._id.toString(),
              gatewayOrderId: p.gatewayOrderId,
              createdAt: p.createdAt,
            });
          }
        }
      } catch (err) {
        summary.flaggedForAdmin.push({
          type: 'payment_gateway_fetch_error',
          paymentId: p._id.toString(),
          error: err.message,
        });
      }
    } else {
      // In unconfigured or mock environment, flag stale payments
      summary.flaggedForAdmin.push({
        type: 'payment_stale_no_gateway',
        paymentId: p._id.toString(),
        gatewayOrderId: p.gatewayOrderId,
      });
    }
  }

  // 2. Reconcile Refunds in processing older than 1 hour
  const refundThreshold = new Date(now.getTime() - 60 * 60 * 1000);
  const processingRefunds = await Refund.find(
    mongoose.trusted({
      status: 'processing',
      createdAt: { $lte: refundThreshold },
    })
  );

  summary.refundsChecked = processingRefunds.length;

  for (const r of processingRefunds) {
    if (r.gatewayRefundId && gateway && gateway.isConfigured && gateway.isConfigured()) {
      try {
        const gwRefund = await gateway.fetchRefund(r.gatewayRefundId);
        if (gwRefund?.status === 'processed') {
          await refundService.handleRefundProcessed(r.gatewayRefundId, gwRefund);
          summary.refundsHealed++;
        } else if (gwRefund?.status === 'failed') {
          await refundService.handleRefundFailed(r.gatewayRefundId, gwRefund.error_description || 'Gateway refund failed');
          summary.refundsHealed++;
        } else {
          summary.flaggedForAdmin.push({
            type: 'refund_stuck_in_gateway_processing',
            refundId: r._id.toString(),
            gatewayRefundId: r.gatewayRefundId,
          });
        }
      } catch (err) {
        summary.flaggedForAdmin.push({
          type: 'refund_gateway_fetch_error',
          refundId: r._id.toString(),
          error: err.message,
        });
      }
    } else {
      summary.flaggedForAdmin.push({
        type: 'refund_stale_processing',
        refundId: r._id.toString(),
      });
    }
  }

  // 3. Reconcile Orders in 'paid' status missing FarmerLedgerEntry rows
  const paidOrders = await Order.find(mongoose.trusted({ paymentStatus: 'paid' }));
  summary.ordersChecked = paidOrders.length;

  for (const order of paidOrders) {
    const hasLedger = await FarmerLedgerEntry.exists(mongoose.trusted({ order: order._id }));
    if (!hasLedger) {
      const payment = await Payment.findOne(mongoose.trusted({ order: order._id, status: 'captured' }));
      const healedEntries = await settlementService.recordOrderPaymentCapture(
        order,
        payment || { amountPaise: Math.round(Number(order.totalAmount) * 100) }
      );
      if (healedEntries && healedEntries.length) {
        summary.ordersHealed++;
        await PaymentAuditLog.create({
          actor: 'reconciliation_job',
          action: 'healed_missing_ledger_entries',
          order: order._id,
          meta: { generatedEntriesCount: healedEntries.length },
        });
      }
    }
  }

  // 4. Reconcile captured Payments whose linked Order is not marked paid
  const capturedPayments = await Payment.find(mongoose.trusted({ status: 'captured' })).lean();
  for (const p of capturedPayments) {
    if (!p.order) continue;
    const order = await Order.findById(p.order);
    if (order && order.paymentStatus !== 'paid') {
      try {
        const fullPayment = await Payment.findById(p._id);
        await paymentService.markCaptured(
          fullPayment,
          {
            id: p.gatewayPaymentId,
            amount: p.amountPaise,
            status: 'captured',
          },
          'reconciliation_job_unpaid_order'
        );
        summary.ordersHealed++;
        await PaymentAuditLog.create({
          actor: 'reconciliation_job',
          action: 'healed_captured_payment_unpaid_order',
          order: order._id,
          payment: p._id,
          meta: { previousPaymentStatus: order.paymentStatus, previousOrderStatus: order.status },
        });
      } catch (err) {
        summary.flaggedForAdmin.push({
          type: 'captured_payment_order_heal_failed',
          paymentId: p._id.toString(),
          orderId: order._id.toString(),
          error: err.message,
        });
      }
    }
  }

  summary.finishedAt = new Date().toISOString();
  return summary;
}

/**
 * Start periodic background runner (every 15 minutes by default)
 */
function start(intervalMs = 15 * 60 * 1000) {
  if (timer) return timer;

  timer = setInterval(async () => {
    try {
      const result = await reconcile();
      if (result.paymentsHealed > 0 || result.refundsHealed > 0 || result.ordersHealed > 0) {
        console.log('[Reconciliation] Healed records:', result);
      }
    } catch (err) {
      console.error('[Reconciliation] Error running periodic reconciliation:', err.message);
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

// Support running directly via `npm run reconcile` or CLI
if (require.main === module) {
  reconcile()
    .then((res) => {
      console.log('--- Reconciliation Summary ---');
      console.log(JSON.stringify(res, null, 2));
      process.exit(0);
    })
    .catch((err) => {
      console.error('Reconciliation failed:', err);
      process.exit(1);
    });
}

module.exports = {
  reconcile,
  start,
  stop,
};
