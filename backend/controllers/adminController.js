const { User, FarmerProfile, CompanyProfile, Order, Requirement, Product, Delivery, LogisticsProvider, Payment, Refund, FarmerLedgerEntry, Payout, PaymentAuditLog } = require('../models');
const { HttpError, asyncHandler } = require('../utils/errors');
const { requireFields, isMobile, oneOf } = require('../utils/validate');
const settlementService = require('../services/settlementService');
const refundService = require('../services/refundService');

exports.stats = asyncHandler(async (req, res) => {
  const users = await User.aggregate([{ $group: { _id: '$role', n: { $sum: 1 } } }]);
  const orders = await Order.aggregate([
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        revenue: {
          $sum: {
            $cond: [
              { $and: [{ $ne: ['$status', 'cancelled'] }, { $ne: ['$status', 'awaiting_payment'] }, { $eq: ['$paymentStatus', 'paid'] }] },
              '$totalAmount',
              0,
            ],
          },
        },
      },
    },
  ]);
  const byStatus = await Order.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]);
  const reqs = await Requirement.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]);
  const stock = await Product.aggregate([{ $match: { status: 'active' } }, { $group: { _id: null, listings: { $sum: 1 }, kg: { $sum: '$quantityKg' } } }]);
  const deliveries = await Delivery.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]);

  // Admin stats revenue = captured payments minus processed refunds
  const capturedAgg = await Payment.aggregate([{ $match: { status: 'captured' } }, { $group: { _id: null, total: { $sum: '$amountPaise' } } }]);
  const refundAgg = await Refund.aggregate([{ $match: { status: 'processed' } }, { $group: { _id: null, total: { $sum: '$amountPaise' } } }]);
  const netPaise = (capturedAgg[0]?.total || 0) - (refundAgg[0]?.total || 0);
  const data = orders[0] || { total: 0, revenue: 0 };
  const revenue = (capturedAgg[0]?.total !== undefined) ? Math.round(netPaise / 100) : data.revenue;

  res.json({
    success: true,
    users: Object.fromEntries(users.map((r) => [r._id, r.n])),
    orders: { total: data.total, revenue, byStatus: Object.fromEntries(byStatus.map((r) => [r._id, r.n])) },
    requirements: Object.fromEntries(reqs.map((r) => [r._id, r.n])),
    supply: { activeListings: stock[0]?.listings || 0, availableKg: stock[0]?.kg || 0 },
    deliveries: Object.fromEntries(deliveries.map((r) => [r._id, r.n])),
  });
});

exports.users = asyncHandler(async (req, res) => {
  const role = req.query.role ? oneOf(req.query.role, ['farmer', 'buyer', 'company', 'admin'], 'role') : null;
  const users = await User.find(role ? { role } : {}).sort({ createdAt: -1 }).limit(300).lean();
  const userIds = users.map((u) => u._id);
  const farmerProfiles = await FarmerProfile.find({ user: { $in: userIds } }).lean();
  const companyProfiles = await CompanyProfile.find({ user: { $in: userIds } }).lean();
  const farmerMap = new Map(farmerProfiles.map((p) => [String(p.user), p]));
  const companyMap = new Map(companyProfiles.map((p) => [String(p.user), p]));

  res.json({ success: true, users: users.map((u) => ({
    id: u._id.toString(),
    role: u.role,
    firstName: u.firstName,
    lastName: u.lastName,
    email: u.email,
    mobile: u.mobile,
    status: u.status,
    createdAt: u.createdAt,
    farmerVerified: farmerMap.get(String(u._id))?.verified || false,
    avgRating: farmerMap.get(String(u._id))?.avgRating || 0,
    companyName: companyMap.get(String(u._id))?.companyName || null,
    gstNumber: companyMap.get(String(u._id))?.gstNumber || null,
    gstVerified: companyMap.get(String(u._id))?.gstVerified || false,
  })) });
});

exports.setUserStatus = asyncHandler(async (req, res) => {
  const status = oneOf(req.body.status, ['active', 'blocked'], 'status');
  if (String(req.params.id) === String(req.user.id)) throw new HttpError(400, 'You cannot block yourself');
  const user = await User.findOneAndUpdate({ _id: req.params.id, role: { $ne: 'admin' } }, { status }, { new: true });
  if (!user) throw new HttpError(404, 'User not found');
  res.json({ success: true });
});

exports.verifyCompany = asyncHandler(async (req, res) => {
  const company = await CompanyProfile.findOneAndUpdate({ user: req.params.id }, { gstVerified: true }, { new: true });
  if (!company) throw new HttpError(404, 'Company not found');
  res.json({ success: true });
});

exports.verifyFarmer = asyncHandler(async (req, res) => {
  const farmer = await FarmerProfile.findOneAndUpdate({ user: req.params.id }, { verified: true }, { new: true });
  if (!farmer) throw new HttpError(404, 'Farmer not found');
  await Product.updateMany({ farmer: req.params.id, status: 'inactive' }, { status: 'active' });
  res.json({ success: true });
});

exports.listProviders = asyncHandler(async (req, res) => {
  const providers = await LogisticsProvider.find({ active: true }).sort({ name: 1 }).lean();
  res.json({ success: true, providers });
});

exports.createProvider = asyncHandler(async (req, res) => {
  requireFields(req.body, ['name', 'contactPhone']);
  if (!isMobile(req.body.contactPhone)) throw new HttpError(400, 'Enter a valid 10-digit phone number');
  const provider = await LogisticsProvider.create({
    name: String(req.body.name).trim(),
    contactPhone: String(req.body.contactPhone),
    vehicleTypes: req.body.vehicleTypes || null,
  });
  res.status(201).json({ success: true, providerId: provider._id.toString() });
});

exports.allProducts = asyncHandler(async (req, res) => {
  const rows = await Product.find({})
    .populate({ path: 'farmer', select: 'firstName lastName email' })
    .sort({ createdAt: -1 })
    .limit(300)
    .lean();
  const products = rows.map((p) => ({
    id: p._id.toString(),
    name: p.name,
    category: p.category,
    quantityKg: p.quantityKg,
    pricePerKg: p.pricePerKg,
    grade: p.grade,
    status: p.status,
    location: p.location,
    availableFrom: p.availableFrom,
    farmerName: p.farmer && typeof p.farmer === 'object' ? `${p.farmer.firstName || ''} ${p.farmer.lastName || ''}`.trim() : 'Farmer',
    farmerEmail: p.farmer && typeof p.farmer === 'object' ? (p.farmer.email || '') : '',
  }));
  res.json({ success: true, products });
});

exports.financeSummary = asyncHandler(async (req, res) => {
  const [capturedAgg, refundAgg, feeAgg, payableAgg, paidOutAgg, pendingRefundsCount] = await Promise.all([
    Payment.aggregate([{ $match: { status: 'captured' } }, { $group: { _id: null, total: { $sum: '$amountPaise' }, count: { $sum: 1 } } }]),
    Refund.aggregate([{ $match: { status: 'processed' } }, { $group: { _id: null, total: { $sum: '$amountPaise' }, count: { $sum: 1 } } }]),
    FarmerLedgerEntry.aggregate([{ $match: { type: 'platform_fee' } }, { $group: { _id: null, total: { $sum: '$amountPaise' } } }]),
    FarmerLedgerEntry.aggregate([{ $match: { status: 'payable', payout: null } }, { $group: { _id: null, total: { $sum: '$amountPaise' } } }]),
    Payout.aggregate([{ $match: { status: 'paid' } }, { $group: { _id: null, total: { $sum: '$amountPaise' }, count: { $sum: 1 } } }]),
    Refund.countDocuments({ status: 'processing' }),
  ]);

  const capturedPaise = capturedAgg[0]?.total || 0;
  const refundedPaise = refundAgg[0]?.total || 0;
  const netRevenuePaise = capturedPaise - refundedPaise;
  const platformFeeEarnedPaise = Math.abs(feeAgg[0]?.total || 0);
  const farmerPayablePaise = payableAgg[0]?.total || 0;
  const paidOutPaise = paidOutAgg[0]?.total || 0;

  res.json({
    success: true,
    summary: {
      capturedPaise,
      capturedRupees: capturedPaise / 100,
      capturedCount: capturedAgg[0]?.count || 0,
      refundedPaise,
      refundedRupees: refundedPaise / 100,
      refundedCount: refundAgg[0]?.count || 0,
      netRevenuePaise,
      netRevenueRupees: netRevenuePaise / 100,
      platformFeeEarnedPaise,
      platformFeeEarnedRupees: platformFeeEarnedPaise / 100,
      farmerPayablePaise,
      farmerPayableRupees: farmerPayablePaise / 100,
      paidOutPaise,
      paidOutRupees: paidOutPaise / 100,
      paidOutCount: paidOutAgg[0]?.count || 0,
      pendingRefundsCount,
    },
  });
});

exports.listPayments = asyncHandler(async (req, res) => {
  const status = req.query.status;
  const filter = status ? { status } : {};
  const payments = await Payment.find(filter)
    .populate('buyer', 'firstName lastName email')
    .sort({ createdAt: -1 })
    .limit(200)
    .lean();

  res.json({
    success: true,
    payments: payments.map((p) => ({
      id: p._id.toString(),
      orderId: p.order?.toString(),
      buyerName: p.buyer ? `${p.buyer.firstName || ''} ${p.buyer.lastName || ''}`.trim() : '',
      gatewayOrderId: p.gatewayOrderId,
      gatewayPaymentId: p.gatewayPaymentId,
      amountPaise: p.amountPaise,
      amountRupees: p.amountPaise / 100,
      status: p.status,
      method: p.method,
      capturedAt: p.capturedAt,
      createdAt: p.createdAt,
    })),
  });
});

exports.listRefunds = asyncHandler(async (req, res) => {
  const status = req.query.status;
  const filter = status ? { status } : {};
  const refunds = await Refund.find(filter)
    .populate('buyer', 'firstName lastName email')
    .sort({ createdAt: -1 })
    .limit(200)
    .lean();

  res.json({
    success: true,
    refunds: refunds.map((r) => ({
      id: r._id.toString(),
      orderId: r.order?.toString(),
      paymentId: r.payment?.toString(),
      buyerName: r.buyer ? `${r.buyer.firstName || ''} ${r.buyer.lastName || ''}`.trim() : '',
      amountPaise: r.amountPaise,
      amountRupees: r.amountPaise / 100,
      status: r.status,
      reason: r.reason,
      failureReason: r.failureReason,
      gatewayRefundId: r.gatewayRefundId,
      processedAt: r.processedAt,
      createdAt: r.createdAt,
    })),
  });
});

exports.listLedger = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.farmer) filter.farmer = req.query.farmer;
  if (req.query.status) filter.status = req.query.status;
  if (req.query.type) filter.type = req.query.type;

  const entries = await FarmerLedgerEntry.find(filter)
    .populate('farmer', 'firstName lastName mobile')
    .sort({ createdAt: -1 })
    .limit(200)
    .lean();

  res.json({
    success: true,
    entries: entries.map((e) => ({
      id: e._id.toString(),
      farmerId: e.farmer?._id?.toString() || e.farmer?.toString(),
      farmerName: e.farmer ? `${e.farmer.firstName || ''} ${e.farmer.lastName || ''}`.trim() : '',
      orderId: e.order?.toString(),
      itemId: e.itemId?.toString(),
      type: e.type,
      amountPaise: e.amountPaise,
      amountRupees: e.amountPaise / 100,
      status: e.status,
      availableAt: e.availableAt,
      payoutId: e.payout?.toString() || null,
      createdAt: e.createdAt,
    })),
  });
});

exports.listPayouts = asyncHandler(async (req, res) => {
  const payouts = await Payout.find({})
    .populate('farmer', 'firstName lastName mobile')
    .sort({ createdAt: -1 })
    .limit(200)
    .lean();

  res.json({
    success: true,
    payouts: payouts.map((p) => ({
      id: p._id.toString(),
      farmerId: p.farmer?._id?.toString() || p.farmer?.toString(),
      farmerName: p.farmer ? `${p.farmer.firstName || ''} ${p.farmer.lastName || ''}`.trim() : '',
      amountPaise: p.amountPaise,
      amountRupees: p.amountPaise / 100,
      status: p.status,
      method: p.method,
      utr: p.utr,
      note: p.note,
      entriesCount: p.entries?.length || 0,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    })),
  });
});

exports.createPayout = asyncHandler(async (req, res) => {
  const { farmerId, entryIds, note } = req.body || {};
  const payout = await settlementService.createPayout({
    farmerId,
    entryIds,
    adminUserId: req.user.id,
    note,
  });
  res.status(201).json({ success: true, payout });
});

exports.updatePayout = asyncHandler(async (req, res) => {
  const { status, utr, note } = req.body || {};
  const payout = await settlementService.updatePayoutStatus(req.params.id, {
    status,
    utr,
    note,
    adminUserId: req.user.id,
  });
  res.json({ success: true, payout });
});

exports.retryRefund = asyncHandler(async (req, res) => {
  const refund = await refundService.retryRefund(req.params.id, req.user.id);
  res.json({ success: true, refund });
});
