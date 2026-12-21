const { Order, Product, Delivery, User, Requirement, MatchPlan } = require('../models');
const { HttpError, asyncHandler } = require('../utils/errors');
const { requireFields, oneOf } = require('../utils/validate');
const { geocode } = require('../utils/geo');
const { createOrder, finalizeOrder, recomputeOrderStatus, cancelOrder } = require('../services/orderService');
const { notify } = require('../services/notify');
const inventoryService = require('../services/inventoryService');
const refundService = require('../services/refundService');

exports.create = asyncHandler(async (req, res) => {
  // Lazy sweep for expired reservations
  await inventoryService.sweepExpired().catch(() => {});

  if (!req.body || typeof req.body !== 'object') throw new HttpError(400, 'Request body is required');
  requireFields(req.body, ['deliveryAddress']);
  if (!Array.isArray(req.body.items) || !req.body.items.length) {
    throw new HttpError(400, 'items must be a non-empty list');
  }
  if (req.body.items.length > 50) {
    throw new HttpError(400, 'Orders cannot exceed 50 items');
  }
  for (const it of req.body.items) {
    if (!it || typeof it !== 'object') throw new HttpError(400, 'Each item must be an object');
    if (!it.productId) throw new HttpError(400, 'Each item must specify a productId');
    const qty = Number(it.quantityKg);
    if (!Number.isFinite(qty) || !(qty > 0)) {
      throw new HttpError(400, 'Quantity must be a positive finite number');
    }
  }

  const suppliedLat = Number(req.body.deliveryLat);
  const suppliedLng = Number(req.body.deliveryLng);
  const hasValidCoordinates = Number.isFinite(suppliedLat) && Number.isFinite(suppliedLng)
    && suppliedLat >= -90 && suppliedLat <= 90 && suppliedLng >= -180 && suppliedLng <= 180;
  const geo = hasValidCoordinates
    ? { lat: suppliedLat, lng: suppliedLng }
    : (geocode(req.body.deliveryAddress) || {});
  const result = await createOrder({
    buyerId: req.user.id,
    orderType: 'individual',
    deliveryAddress: String(req.body.deliveryAddress).trim(),
    deliveryLat: geo.lat || null,
    deliveryLng: geo.lng || null,
    items: req.body.items,
  });
  res.status(201).json({ success: true, serverTime: new Date().toISOString(), ...result });
});

async function attachItems(orders, onlyFarmerId = null) {
  if (!orders.length) return orders;
  const productIds = [...new Set(orders.flatMap((o) => (o.items || []).map((i) => String(i.product))))];
  const products = await Product.find({ _id: { $in: productIds } }).select('name').lean();
  const productMap = new Map(products.map((p) => [String(p._id), p.name]));
  const farmerIds = [...new Set(orders.flatMap((o) => (o.items || []).map((i) => String(i.farmer))))];
  const farmers = await User.find({ _id: { $in: farmerIds } }).select('firstName lastName').lean();
  const farmerMap = new Map(farmers.map((u) => [String(u._id), `${u.firstName || ''} ${u.lastName || ''}`.trim()]));

  for (const order of orders) {
    order.items = (order.items || []).filter((item) => !onlyFarmerId || String(item.farmer) === String(onlyFarmerId)).map((item) => ({
      ...item,
      _id: item._id ? item._id.toString() : undefined,
      productId: String(item.product),
      productName: productMap.get(String(item.product)) || 'Product',
      farmerName: farmerMap.get(String(item.farmer)) || 'Farmer',
      farmerStatus: item.farmerStatus,
    }));
  }
  return orders;
}

exports.list = asyncHandler(async (req, res) => {
  const { id, role } = req.user;
  const filter = role === 'buyer' || role === 'company'
    ? { buyer: id }
    : role === 'farmer'
    ? { 'items.farmer': id, status: { $ne: 'awaiting_payment' } }
    : {};
  const orders = await Order.find(filter).sort({ createdAt: -1 }).limit(200).lean();
  const hydrated = await attachItems(orders, role === 'farmer' ? id : null);
  res.json({ success: true, serverTime: new Date().toISOString(), orders: hydrated });
});

exports.getOne = asyncHandler(async (req, res) => {
  // Lazy sweep for expired reservations
  await inventoryService.sweepExpired().catch(() => {});

  const order = await Order.findById(req.params.id).lean();
  if (!order) throw new HttpError(404, 'Order not found');
  const { id, role } = req.user;

  if (role === 'farmer') {
    if (order.status === 'awaiting_payment') {
      throw new HttpError(403, 'Order is awaiting payment');
    }
    const mine = order.items.some((item) => String(item.farmer) === String(id));
    if (!mine) throw new HttpError(403, 'Not your order');
  } else if (role !== 'admin' && String(order.buyer) !== String(id)) {
    throw new HttpError(403, 'Not your order');
  }

  await attachItems([order], role === 'farmer' ? id : null);
  const deliveries = await Delivery.find({ order: order._id }).populate('provider').lean();
  const buyer = await User.findById(order.buyer).select('firstName lastName').lean();
  const nowIso = new Date().toISOString();
  res.json({
    success: true,
    serverTime: nowIso,
    order: {
      ...order,
      serverTime: nowIso,
      buyerName: buyer ? `${buyer.firstName || ''} ${buyer.lastName || ''}`.trim() : '',
      deliveries: deliveries.map((d) => ({ ...d, providerName: d.provider ? d.provider.name : null })),
    },
  });
});

exports.farmerRespond = asyncHandler(async (req, res) => {
  const status = oneOf(req.body.status, ['accepted', 'rejected', 'ready'], 'status');
  const order = await Order.findById(req.params.orderId);
  if (!order) throw new HttpError(404, 'Order not found');

  const item = order.items.id(req.params.itemId);
  if (!item) throw new HttpError(404, 'Order item not found');
  if (String(item.farmer) !== String(req.user.id)) throw new HttpError(403, 'Not your order item');

  const allowed = { pending: ['accepted', 'rejected'], accepted: ['ready', 'rejected'], ready: [] }[item.farmerStatus] || [];
  if (!allowed.includes(status)) throw new HttpError(400, `Cannot change from "${item.farmerStatus}" to "${status}"`);

  if (status === 'rejected') {
    // Cannot reject item if delivery is already in transit or delivered
    const delivery = await Delivery.findOne({ order: order._id, farmer: req.user.id });
    if (delivery && ['picked_up', 'in_transit', 'delivered'].includes(delivery.status)) {
      throw new HttpError(400, 'Cannot reject item when delivery is already in transit or delivered');
    }

    // Atomic restock using inventoryService.restockOrderItem
    const restocked = await inventoryService.restockOrderItem(order._id, item._id, 'farmer_rejected');
    if (!restocked) {
      throw new HttpError(400, 'Item has already been rejected or finalized');
    }
    await Delivery.updateMany({ order: order._id, farmer: req.user.id }, { $set: { status: 'cancelled' } });

    if (order.paymentStatus === 'paid' || order.paymentStatus === 'partially_refunded') {
      await refundService.createRefund({
        orderId: order._id,
        itemId: item._id,
        reason: 'farmer_rejected',
        requestedBy: req.user.id,
      }).catch((err) => console.error('Farmer reject refund error:', err));
    }
  } else {
    item.farmerStatus = status;
    await order.save();
  }

  notify(order.buyer, `Order #${order._id.toString()} update`, `A farmer marked their part of your order as "${status}".`).catch(() => {});
  const newStatus = await recomputeOrderStatus(order._id);
  res.json({ success: true, orderStatus: newStatus });
});

exports.pay = asyncHandler(async (req, res) => {
  throw new HttpError(410, 'Simulated payment has been retired. Please use real gateway checkout at /api/orders/:id/payments.');
});

exports.cancel = asyncHandler(async (req, res) => {
  await cancelOrder({
    orderId: req.params.id,
    actorId: req.user.id,
    actorRole: req.user.role,
    reason: (req.body && req.body.reason) || 'buyer_cancelled',
  });
  res.json({ success: true });
});
