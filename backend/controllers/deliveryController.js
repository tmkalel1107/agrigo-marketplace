const { Delivery, LogisticsProvider, Order, Product } = require('../models');
const { HttpError, asyncHandler } = require('../utils/errors');
const { oneOf, isDate } = require('../utils/validate');
const { recomputeOrderStatus } = require('../services/orderService');
const { notify } = require('../services/notify');
const inventoryService = require('../services/inventoryService');
const settlementService = require('../services/settlementService');
const refundService = require('../services/refundService');

const STATUSES = ['pending', 'assigned', 'pickup_scheduled', 'picked_up', 'in_transit', 'delivered', 'cancelled'];

const ALLOWED_TRANSITIONS = {
  pending: ['assigned', 'cancelled'],
  assigned: ['pickup_scheduled', 'picked_up', 'cancelled'],
  pickup_scheduled: ['picked_up', 'cancelled'],
  picked_up: ['in_transit', 'delivered', 'cancelled'],
  in_transit: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: [],
};

exports.list = asyncHandler(async (req, res) => {
  const filter = req.user.role === 'farmer' ? { farmer: req.user.id } : {};
  const rows = await Delivery.find(filter)
    .populate('provider')
    .populate({ path: 'farmer', select: 'firstName lastName' })
    .sort({ createdAt: -1 })
    .limit(300)
    .lean();
  const deliveries = rows.map((d) => ({
    ...d,
    id: d._id.toString(),
    providerName: d.provider ? d.provider.name : null,
    farmerName: d.farmer && d.farmer._id ? `${d.farmer.firstName || ''} ${d.farmer.lastName || ''}`.trim() : null,
  }));
  res.json({ success: true, deliveries });
});

exports.assign = asyncHandler(async (req, res) => {
  const b = req.body;
  if (!b.providerId) throw new HttpError(400, 'providerId is required');
  if (b.pickupDate && !isDate(b.pickupDate)) throw new HttpError(400, 'pickupDate must look like 2026-10-12');
  if (b.expectedDeliveryDate && !isDate(b.expectedDeliveryDate)) throw new HttpError(400, 'expectedDeliveryDate must look like 2026-10-14');

  const today = new Date().toISOString().slice(0, 10);
  if (b.pickupDate && process.env.NODE_ENV !== 'test' && b.pickupDate < today) {
    throw new HttpError(400, 'pickupDate cannot be in the past');
  }
  if (b.expectedDeliveryDate && process.env.NODE_ENV !== 'test' && b.expectedDeliveryDate < today) {
    throw new HttpError(400, 'expectedDeliveryDate cannot be in the past');
  }
  if (b.pickupDate && b.expectedDeliveryDate && b.pickupDate > b.expectedDeliveryDate) {
    throw new HttpError(400, 'expectedDeliveryDate cannot be before pickupDate');
  }

  const provider = await LogisticsProvider.findOne({ _id: b.providerId, active: true });
  if (!provider) throw new HttpError(404, 'Logistics provider not found');

  const delivery = await Delivery.findById(req.params.id);
  if (!delivery) throw new HttpError(404, 'Delivery not found');
  if (['delivered', 'cancelled'].includes(delivery.status)) throw new HttpError(400, `Delivery is already ${delivery.status}`);

  delivery.provider = b.providerId;
  delivery.vehicle = b.vehicle || null;
  delivery.driverName = b.driverName || null;
  delivery.driverPhone = b.driverPhone || null;
  delivery.pickupDate = b.pickupDate || null;
  delivery.expectedDeliveryDate = b.expectedDeliveryDate || null;
  if (delivery.status === 'pending' || delivery.status === 'assigned') {
    delivery.status = b.pickupDate ? 'pickup_scheduled' : 'assigned';
  }
  await delivery.save();
  notify(delivery.farmer, 'Pickup scheduled', `A pickup was arranged for order #${delivery.order}.`).catch(() => {});
  res.json({ success: true });
});

exports.updateStatus = asyncHandler(async (req, res) => {
  const status = oneOf(req.body.status, STATUSES, 'status');
  const delivery = await Delivery.findById(req.params.id);
  if (!delivery) throw new HttpError(404, 'Delivery not found');
  if (['delivered', 'cancelled'].includes(delivery.status)) throw new HttpError(400, `Delivery is already ${delivery.status}`);

  if (status !== 'pending' && status !== 'cancelled' && !delivery.provider) {
    throw new HttpError(400, 'Cannot advance delivery status without an assigned logistics provider');
  }

  const allowed = ALLOWED_TRANSITIONS[delivery.status] || [];
  if (!allowed.includes(status)) {
    throw new HttpError(400, `Cannot change delivery status from "${delivery.status}" to "${status}"`);
  }

  // Load the order to check farmer items status
  const order = await Order.findById(delivery.order);
  if (!order) throw new HttpError(404, 'Order for delivery not found');

  const farmerItems = order.items.filter((it) => String(it.farmer) === String(delivery.farmer));

  // Cannot pick up, transit, or deliver before farmer has accepted
  if (['picked_up', 'in_transit', 'delivered'].includes(status)) {
    const hasPendingItems = farmerItems.some((it) => it.farmerStatus === 'pending');
    if (hasPendingItems) {
      throw new HttpError(400, 'Cannot advance delivery status before farmer has accepted the order item(s)');
    }
  }

  if (status === 'delivered') {
    // Update ONLY this farmer's non-rejected items to delivered using arrayFilters
    await Order.updateOne(
      { _id: delivery.order },
      { $set: { 'items.$[i].farmerStatus': 'delivered' } },
      { arrayFilters: [{ 'i.farmer': delivery.farmer, 'i.farmerStatus': { $ne: 'rejected' } }] }
    );
    delivery.status = status;
    delivery.trackingNote = req.body.trackingNote || delivery.trackingNote || null;
    await delivery.save();

    await settlementService.markFarmerItemsDelivered(delivery.order, delivery.farmer).catch((err) => {
      console.error('Settlement delivery update error:', err);
    });
  } else if (status === 'cancelled') {
    // Atomic conditional findOneAndUpdate guard before restocking
    const updatedDelivery = await Delivery.findOneAndUpdate(
      { _id: req.params.id, status: { $nin: ['delivered', 'cancelled'] } },
      { $set: { status: 'cancelled', trackingNote: req.body.trackingNote || delivery.trackingNote || null } }
    );
    if (!updatedDelivery) {
      throw new HttpError(400, 'Delivery is already cancelled or delivered');
    }

    // Atomically restock each non-rejected farmer item using inventoryService.restockOrderItem
    for (const it of farmerItems) {
      if (it.farmerStatus !== 'rejected' && !it.restocked) {
        await inventoryService.restockOrderItem(delivery.order, it._id, 'delivery_cancelled');
        const parentOrder = await Order.findById(delivery.order);
        if (parentOrder && (parentOrder.paymentStatus === 'paid' || parentOrder.paymentStatus === 'partially_refunded')) {
          await refundService.createRefund({
            orderId: delivery.order,
            itemId: it._id,
            reason: 'delivery_cancelled',
            requestedBy: req.user.id,
          }).catch((err) => console.error('Delivery cancelled refund error:', err));
        }
      }
    }
  } else {
    delivery.status = status;
    delivery.trackingNote = req.body.trackingNote || delivery.trackingNote || null;
    await delivery.save();
  }

  const orderStatus = await recomputeOrderStatus(delivery.order);

  // If entire order is delivered and was paid by COD, finalize paymentStatus to paid
  if (orderStatus === 'delivered') {
    await Order.updateOne(
      { _id: delivery.order, paymentMethod: 'cod', paymentStatus: 'pending' },
      { $set: { paymentStatus: 'paid' } }
    );
  }

  const updatedOrder = await Order.findById(delivery.order).select('buyer');
  if (updatedOrder) {
    notify(
      updatedOrder.buyer,
      `Delivery update - order #${delivery.order}`,
      `Status: ${status.replace('_', ' ')}${orderStatus === 'delivered' ? '. Please rate your farmer!' : ''}`
    ).catch(() => {});
  }
  res.json({ success: true });
});
