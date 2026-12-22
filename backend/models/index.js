const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  role: { type: String, enum: ['farmer', 'buyer', 'company', 'admin'], required: true },
  firstName: { type: String, required: true, trim: true },
  lastName: { type: String, default: '', trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  mobile: { type: String, required: true, trim: true },
  passwordHash: { type: String, required: true },
  status: { type: String, enum: ['active', 'blocked'], default: 'active' },
  failedLoginAttempts: { type: Number, default: 0 },
  lockUntil: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now },
});
userSchema.index({ role: 1, status: 1 });

const farmerProfileSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  location: { type: String, default: '' },
  latitude: { type: Number, default: null },
  longitude: { type: Number, default: null },
  mainCrop: { type: String, default: '' },
  avgRating: { type: Number, default: 0 },
  ratingCount: { type: Number, default: 0 },
  verified: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now },
});

const buyerProfileSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  location: { type: String, default: '' },
  latitude: { type: Number, default: null },
  longitude: { type: Number, default: null },
  interests: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now },
});

const companyProfileSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  companyName: { type: String, default: '' },
  contactPerson: { type: String, default: '' },
  gstNumber: { type: String, default: '' },
  businessType: { type: String, default: '' },
  address: { type: String, default: '' },
  latitude: { type: Number, default: null },
  longitude: { type: Number, default: null },
  primaryCommodity: { type: String, default: '' },
  monthlyRequirementKg: { type: Number, default: null },
  gstVerified: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now },
});

const productSchema = new mongoose.Schema({
  farmer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  name: { type: String, required: true, trim: true },
  category: { type: String, enum: ['vegetables', 'fruits', 'grains', 'pulses', 'oilseeds', 'other'], default: 'other' },
  quantityKg: { type: Number, required: true, min: 0 },
  pricePerKg: { type: Number, required: true, min: 0 },
  grade: { type: String, enum: ['A', 'B', 'C'], default: 'B' },
  availableFrom: { type: String, required: true },
  location: { type: String, default: '' },
  latitude: { type: Number, default: null },
  longitude: { type: Number, default: null },
  description: { type: String, default: '' },
  imageUrl: { type: String, default: '' },
  status: { type: String, enum: ['active', 'sold_out', 'inactive'], default: 'active' },
  appliedOperations: { type: [String], default: [] },
  createdAt: { type: Date, default: Date.now },
});
productSchema.index({ farmer: 1, status: 1 });
productSchema.index({ status: 1, category: 1, createdAt: -1 });
productSchema.index({ name: 1, status: 1 });
productSchema.index({ appliedOperations: 1 });

const requirementSchema = new mongoose.Schema({
  company: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  productName: { type: String, required: true, trim: true },
  quantityKg: { type: Number, required: true, min: 0 },
  maxPricePerKg: { type: Number, default: null },
  minGrade: { type: String, enum: ['A', 'B', 'C'], default: 'C' },
  neededBy: { type: String, required: true },
  maxDistanceKm: { type: Number, default: null },
  deliveryLocation: { type: String, default: '' },
  latitude: { type: Number, default: null },
  longitude: { type: Number, default: null },
  notes: { type: String, default: '' },
  status: { type: String, enum: ['open', 'confirmed', 'fulfilled', 'cancelled'], default: 'open' },
  createdAt: { type: Date, default: Date.now },
});
requirementSchema.index({ company: 1, status: 1, createdAt: -1 });

const matchAllocationSchema = new mongoose.Schema({
  product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  farmer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  farmerName: { type: String, default: '' },
  productName: { type: String, default: '' },
  allocatedKg: { type: Number, required: true, min: 0 },
  pricePerKg: { type: Number, required: true, min: 0 },
  distanceKm: { type: Number, default: null },
  score: { type: Number, default: 0 },
  deliveryLocation: { type: String, default: '' },
}, { _id: true });

const matchPlanSchema = new mongoose.Schema({
  requirement: { type: mongoose.Schema.Types.ObjectId, ref: 'Requirement', required: true },
  company: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  allocations: [matchAllocationSchema],
  requestedKg: { type: Number, required: true },
  allocatedKg: { type: Number, required: true },
  shortfallKg: { type: Number, default: 0 },
  fulfilled: { type: Boolean, default: false },
  totalCost: { type: Number, default: 0 },
  status: { type: String, enum: ['draft', 'confirmed', 'cancelled'], default: 'draft' },
}, { timestamps: true });
matchPlanSchema.index({ requirement: 1, createdAt: -1 });
matchPlanSchema.index({ company: 1, createdAt: -1 });

const inventoryReservationItemSchema = new mongoose.Schema({
  product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  farmer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  quantityKg: { type: Number, required: true, min: 0 },
  decremented: { type: Boolean, default: false },
  restored: { type: Boolean, default: false },
}, { _id: true });

const inventoryReservationSchema = new mongoose.Schema({
  order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
  buyer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  items: [inventoryReservationItemSchema],
  status: { type: String, enum: ['reserving', 'active', 'committed', 'releasing', 'released'], default: 'reserving' },
  releaseReason: { type: String, default: null },
  expiresAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});
inventoryReservationSchema.index({ status: 1, expiresAt: 1 });

const orderItemSchema = new mongoose.Schema({
  product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  farmer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  quantityKg: { type: Number, required: true, min: 0 },
  pricePerKg: { type: Number, required: true, min: 0 },
  pricePerKgPaise: { type: Number, default: 0 },
  lineTotal: { type: Number, required: true, min: 0 },
  subtotalPaise: { type: Number, default: 0 },
  farmerStatus: { type: String, enum: ['pending', 'accepted', 'rejected', 'ready', 'delivered'], default: 'pending' },
  restocked: { type: Boolean, default: false },
}, { _id: true });

const orderSchema = new mongoose.Schema({
  buyer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  orderType: { type: String, enum: ['individual', 'bulk'], default: 'individual' },
  requirement: { type: mongoose.Schema.Types.ObjectId, ref: 'Requirement', default: null },
  matchPlan: { type: mongoose.Schema.Types.ObjectId, ref: 'MatchPlan', default: null },
  planId: { type: String, default: null },
  totalAmount: { type: Number, default: 0 },
  originalTotalPaise: { type: Number, default: 0 },
  paidAmountPaise: { type: Number, default: null },
  reservation: { type: mongoose.Schema.Types.ObjectId, ref: 'InventoryReservation', default: null },
  cancelReason: { type: String, default: null },
  paymentDueBy: { type: Date, default: null },
  deliveryAddress: { type: String, required: true },
  deliveryLat: { type: Number, default: null },
  deliveryLng: { type: Number, default: null },
  status: { type: String, enum: ['awaiting_payment', 'pending', 'confirmed', 'in_progress', 'delivered', 'cancelled'], default: 'awaiting_payment' },
  paymentStatus: { type: String, enum: ['pending', 'processing', 'paid', 'failed', 'refund_pending', 'partially_refunded', 'refunded'], default: 'pending' },
  paymentMethod: { type: String, default: null },
  refundedAmount: { type: Number, default: 0 },
  items: [orderItemSchema],
  createdAt: { type: Date, default: Date.now },
});
orderSchema.index({ buyer: 1, status: 1, createdAt: -1 });
orderSchema.index({ 'items.farmer': 1, createdAt: -1 });

const deliverySchema = new mongoose.Schema({
  order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
  farmer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  pickupLocation: { type: String, default: '' },
  deliveryLocation: { type: String, default: '' },
  provider: { type: mongoose.Schema.Types.ObjectId, ref: 'LogisticsProvider', default: null },
  vehicle: { type: String, default: null },
  driverName: { type: String, default: null },
  driverPhone: { type: String, default: null },
  pickupDate: { type: String, default: null },
  expectedDeliveryDate: { type: String, default: null },
  status: { type: String, enum: ['pending', 'assigned', 'pickup_scheduled', 'picked_up', 'in_transit', 'delivered', 'cancelled'], default: 'pending' },
  trackingNote: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now },
});
deliverySchema.index({ order: 1, farmer: 1 });
deliverySchema.index({ farmer: 1, status: 1 });

const notificationSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  title: { type: String, required: true },
  message: { type: String, required: true },
  isRead: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now },
});
notificationSchema.index({ user: 1, isRead: 1, createdAt: -1 });

const logisticsProviderSchema = new mongoose.Schema({
  name: { type: String, required: true },
  contactPhone: { type: String, required: true },
  vehicleTypes: { type: String, default: '' },
  active: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now },
});

const ratingSchema = new mongoose.Schema({
  order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
  farmer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  buyer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  quality: { type: Number, required: true, min: 1, max: 5 },
  communication: { type: Number, required: true, min: 1, max: 5 },
  reliability: { type: Number, required: true, min: 1, max: 5 },
  overall: { type: Number, required: true, min: 1, max: 5 },
  comment: { type: String, default: null },
  createdAt: { type: Date, default: Date.now },
});
ratingSchema.index({ order: 1, farmer: 1, buyer: 1 }, { unique: true });
ratingSchema.index({ farmer: 1, createdAt: -1 });

const paymentSchema = new mongoose.Schema({
  order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
  buyer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  provider: { type: String, default: 'razorpay' },
  gatewayOrderId: { type: String, required: true, unique: true },
  gatewayPaymentId: { type: String, sparse: true, unique: true },
  amountPaise: { type: Number, required: true },
  orderTotalPaise: { type: Number, default: null },
  currency: { type: String, default: 'INR' },
  status: { type: String, enum: ['created', 'authorized', 'captured', 'failed'], default: 'created' },
  idempotencyKey: { type: String, required: true },
  method: { type: String, default: null },
  failureCode: { type: String, default: null },
  failureDescription: { type: String, default: null },
  capturedAt: { type: Date, default: null },
  attempt: { type: Number, default: 1 },
  rawEventLog: [mongoose.Schema.Types.Mixed],
}, { timestamps: true });
paymentSchema.index({ order: 1, buyer: 1, idempotencyKey: 1 }, { unique: true });
paymentSchema.index({ order: 1, createdAt: -1 });

const processedWebhookSchema = new mongoose.Schema({
  eventId: { type: String, required: true, unique: true },
  event: { type: String, required: true },
  receivedAt: { type: Date, default: Date.now },
  payloadHash: { type: String, default: null },
});

const paymentAuditLogSchema = new mongoose.Schema({
  actor: { type: mongoose.Schema.Types.Mixed, default: 'system' },
  action: { type: String, required: true },
  order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
  payment: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment', default: null },
  meta: { type: mongoose.Schema.Types.Mixed, default: null },
  at: { type: Date, default: Date.now },
});
paymentAuditLogSchema.index({ order: 1, at: -1 });

const membershipPlanSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, trim: true },
  name: { type: String, required: true, trim: true },
  amountPaise: { type: Number, required: true, min: 100 },
  currency: { type: String, default: 'INR' },
  period: { type: String, default: 'monthly' },
  interval: { type: Number, default: 1, min: 1 },
  gatewayPlanId: { type: String, unique: true, sparse: true },
  gatewayMode: { type: String, enum: ['test', 'live'], default: 'test' },
  active: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

const membershipSubscriptionSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  role: { type: String, enum: ['farmer', 'buyer', 'company'], required: true },
  planKey: { type: String, required: true, trim: true },
  planName: { type: String, required: true, trim: true },
  plan: { type: mongoose.Schema.Types.ObjectId, ref: 'MembershipPlan', default: null },
  gatewayPlanId: { type: String, required: true },
  gatewaySubscriptionId: { type: String, required: true, unique: true },
  status: {
    type: String,
    enum: ['created', 'authenticated', 'active', 'pending', 'halted', 'paused', 'cancelled', 'completed', 'expired', 'failed'],
    default: 'created',
  },
  amountPaise: { type: Number, required: true, min: 100 },
  currency: { type: String, default: 'INR' },
  totalCount: { type: Number, default: 12, min: 1 },
  authPaymentId: { type: String, default: null },
  lastPaymentId: { type: String, default: null },
  lastInvoiceId: { type: String, default: null },
  currentStart: { type: Date, default: null },
  currentEnd: { type: Date, default: null },
  chargeAt: { type: Date, default: null },
  cancelAtCycleEnd: { type: Boolean, default: false },
  cancelledAt: { type: Date, default: null },
  rawLastEvent: { type: mongoose.Schema.Types.Mixed, default: null },
}, { timestamps: true });
membershipSubscriptionSchema.index({ user: 1, status: 1, createdAt: -1 });
membershipSubscriptionSchema.index({ user: 1, planKey: 1, status: 1 });

const refundSchema = new mongoose.Schema({
  order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
  payment: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment', default: null },
  buyer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  itemId: { type: mongoose.Schema.Types.ObjectId, default: null },
  amountPaise: { type: Number, required: true },
  currency: { type: String, default: 'INR' },
  status: { type: String, enum: ['requested', 'processing', 'processed', 'failed'], default: 'requested' },
  reason: { type: String, default: 'late_payment_inventory_unavailable' },
  gatewayRefundId: { type: String, sparse: true, unique: true, default: null },
  requestedBy: { type: mongoose.Schema.Types.Mixed, default: 'system' },
  idempotencyKey: { type: String, sparse: true, unique: true, default: null },
  failureReason: { type: String, default: null },
  processedAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});
refundSchema.index({ order: 1, createdAt: -1 });

const farmerLedgerEntrySchema = new mongoose.Schema({
  farmer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
  itemId: { type: mongoose.Schema.Types.ObjectId, default: null },
  type: { type: String, enum: ['sale', 'platform_fee', 'adjustment', 'payout'], required: true },
  amountPaise: { type: Number, required: true }, // signed (sales positive, fees/adjustments/payouts negative)
  status: { type: String, enum: ['pending', 'earned', 'payable', 'paid_out'], default: 'pending' },
  availableAt: { type: Date, default: null },
  payout: { type: mongoose.Schema.Types.ObjectId, ref: 'Payout', default: null },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});
farmerLedgerEntrySchema.index(
  { order: 1, itemId: 1, type: 1 },
  { unique: true, partialFilterExpression: { type: { $in: ['sale', 'platform_fee'] } } }
);
farmerLedgerEntrySchema.index({ farmer: 1, status: 1, availableAt: 1 });
farmerLedgerEntrySchema.index({ farmer: 1, createdAt: -1 });

const payoutSchema = new mongoose.Schema({
  farmer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  amountPaise: { type: Number, required: true },
  status: { type: String, enum: ['processing', 'paid', 'failed'], default: 'processing' },
  method: { type: String, default: 'bank_transfer' },
  utr: { type: String, default: null },
  note: { type: String, default: '' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  entries: [{ type: mongoose.Schema.Types.ObjectId, ref: 'FarmerLedgerEntry' }],
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});
payoutSchema.index({ farmer: 1, createdAt: -1 });

const inventoryOperationSchema = new mongoose.Schema({
  operationId: { type: String, required: true, unique: true },
  type: { type: String, enum: ['reserve', 'release', 'restock_order_item', 'manual_adjustment'], required: true },
  reservation: { type: mongoose.Schema.Types.ObjectId, ref: 'InventoryReservation', default: null },
  order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
  itemId: { type: mongoose.Schema.Types.ObjectId, default: null },
  product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  farmer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  quantityKg: { type: Number, required: true, min: 0 },
  direction: { type: String, enum: ['decrement', 'increment'], required: true },
  status: { type: String, enum: ['pending', 'applied', 'failed'], default: 'pending' },
  appliedAt: { type: Date, default: null },
  reason: { type: String, default: '' },
  meta: { type: mongoose.Schema.Types.Mixed, default: null },
}, { timestamps: true });
inventoryOperationSchema.index({ reservation: 1 });
inventoryOperationSchema.index({ order: 1 });
inventoryOperationSchema.index({ status: 1, createdAt: 1 });

const User = mongoose.model('User', userSchema);
const InventoryReservation = mongoose.model('InventoryReservation', inventoryReservationSchema);
const FarmerProfile = mongoose.model('FarmerProfile', farmerProfileSchema);
const BuyerProfile = mongoose.model('BuyerProfile', buyerProfileSchema);
const CompanyProfile = mongoose.model('CompanyProfile', companyProfileSchema);
const Product = mongoose.model('Product', productSchema);
const Requirement = mongoose.model('Requirement', requirementSchema);
const MatchPlan = mongoose.model('MatchPlan', matchPlanSchema);
const Order = mongoose.model('Order', orderSchema);
const Delivery = mongoose.model('Delivery', deliverySchema);
const Notification = mongoose.model('Notification', notificationSchema);
const LogisticsProvider = mongoose.model('LogisticsProvider', logisticsProviderSchema);
const Rating = mongoose.model('Rating', ratingSchema);
const Payment = mongoose.model('Payment', paymentSchema);
const ProcessedWebhook = mongoose.model('ProcessedWebhook', processedWebhookSchema);
const PaymentAuditLog = mongoose.model('PaymentAuditLog', paymentAuditLogSchema);
const MembershipPlan = mongoose.model('MembershipPlan', membershipPlanSchema);
const MembershipSubscription = mongoose.model('MembershipSubscription', membershipSubscriptionSchema);
const Refund = mongoose.model('Refund', refundSchema);
const FarmerLedgerEntry = mongoose.model('FarmerLedgerEntry', farmerLedgerEntrySchema);
const Payout = mongoose.model('Payout', payoutSchema);
const InventoryOperation = mongoose.model('InventoryOperation', inventoryOperationSchema);

module.exports = {
  User,
  InventoryReservation,
  FarmerProfile,
  BuyerProfile,
  CompanyProfile,
  Product,
  Requirement,
  MatchPlan,
  Order,
  Delivery,
  Notification,
  LogisticsProvider,
  Rating,
  Payment,
  ProcessedWebhook,
  PaymentAuditLog,
  MembershipPlan,
  MembershipSubscription,
  Refund,
  FarmerLedgerEntry,
  Payout,
  InventoryOperation,
};
