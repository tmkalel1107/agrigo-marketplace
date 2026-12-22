const { HttpError } = require('../utils/errors');
const { getGateway } = require('../config/razorpay');
const { MembershipPlan, MembershipSubscription } = require('../models');

const PLAN_DEFINITIONS = Object.freeze({
  buyer: {
    key: 'buyer',
    name: 'Fresh+',
    amountPaise: 9900,
    description: 'AgriGo Fresh+ monthly membership for buyers',
    benefits: [
      'Priority fresh-harvest alerts',
      'Saved delivery location and quicker checkout',
      'Early access to high-demand produce',
      'Premium buyer support and order assistance',
    ],
  },
  farmer: {
    key: 'farmer',
    name: 'Grow+',
    amountPaise: 14900,
    description: 'AgriGo Grow+ monthly membership for farmers',
    benefits: [
      'Priority placement for active listings',
      'Harvest and price trend insights',
      'Verified producer trust badge',
      'Faster order and support assistance',
    ],
  },
  company: {
    key: 'company',
    name: 'Pro',
    amountPaise: 49900,
    description: 'AgriGo Pro monthly membership for companies',
    benefits: [
      'Priority multi-farmer matching',
      'Distance-aware sourcing suggestions',
      'Procurement alerts and quote assistance',
      'Priority enterprise support',
    ],
  },
});

const ACTIVE_STATUSES = ['created', 'authenticated', 'active', 'pending', 'halted', 'paused'];
const PREMIUM_STATUSES = ['authenticated', 'active'];
const TOTAL_COUNT = Math.max(1, Number.parseInt(process.env.RAZORPAY_MEMBERSHIP_TOTAL_COUNT || '12', 10) || 12);

const FEATURE_CATALOG = Object.freeze({
  buyer: [
    { key: 'nearby_harvests', label: 'Fresh+ nearby harvest mode' },
    { key: 'saved_delivery', label: 'Saved delivery address and faster checkout' },
    { key: 'harvest_alerts', label: 'Early fresh-harvest alerts' },
    { key: 'priority_support', label: 'Priority buyer order assistance' },
  ],
  farmer: [
    { key: 'priority_discovery', label: 'Priority listing discovery' },
    { key: 'harvest_insights', label: 'Harvest and price insights' },
    { key: 'verified_badge', label: 'Premium producer trust badge' },
    { key: 'priority_support', label: 'Faster order assistance' },
  ],
  company: [
    { key: 'priority_matching', label: 'Priority multi-farmer matching' },
    { key: 'distance_sourcing', label: 'Distance-aware sourcing tools' },
    { key: 'procurement_alerts', label: 'Procurement alerts and quote assistance' },
    { key: 'priority_support', label: 'Priority enterprise support' },
  ],
});

function planDefinitionForRole(role) {
  const definition = PLAN_DEFINITIONS[role];
  if (!definition) throw new HttpError(400, 'This role does not have a paid membership plan');
  return definition;
}

function dateFromGateway(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return value;
  const numeric = Number(value);
  if (Number.isFinite(numeric)) return new Date(numeric < 100000000000 ? numeric * 1000 : numeric);
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function normaliseStatus(status, fallback = 'created') {
  const allowed = ['created', 'authenticated', 'active', 'pending', 'halted', 'paused', 'cancelled', 'completed', 'expired', 'failed'];
  return allowed.includes(status) ? status : fallback;
}

function envPlanId(role) {
  return process.env[`RAZORPAY_MEMBERSHIP_PLAN_${role.toUpperCase()}`] || '';
}

function gatewayMode(gateway) {
  if (typeof gateway.isLiveMode === 'function') return gateway.isLiveMode() ? 'live' : 'test';
  return String(gateway.getKeyId?.() || '').startsWith('rzp_live_') ? 'live' : 'test';
}

function requireProductionLiveGateway(gateway) {
  if (process.env.NODE_ENV === 'production' && gatewayMode(gateway) !== 'live') {
    throw new HttpError(503, 'Live Razorpay keys are required for membership checkout');
  }
}

function publicPlan(definition, plan = null) {
  return {
    key: definition.key,
    name: definition.name,
    amount: definition.amountPaise / 100,
    currency: 'INR',
    period: 'monthly',
    benefits: definition.benefits,
    configured: Boolean(plan?.gatewayPlanId || envPlanId(definition.key)),
  };
}

function publicMembership(subscription) {
  if (!subscription) {
    return { isPremium: false, status: 'free', plan: null };
  }

  return {
    isPremium: PREMIUM_STATUSES.includes(subscription.status),
    status: subscription.status,
    plan: {
      key: subscription.planKey,
      name: subscription.planName,
      amount: subscription.amountPaise / 100,
      currency: subscription.currency,
    },
    subscriptionId: subscription.gatewaySubscriptionId,
    currentStart: subscription.currentStart,
    currentEnd: subscription.currentEnd,
    chargeAt: subscription.chargeAt,
    cancelAtCycleEnd: subscription.cancelAtCycleEnd,
    isDemo: Boolean(subscription.rawLastEvent?.demo),
    features: FEATURE_CATALOG[subscription.role] || [],
  };
}

async function ensureGatewayPlan(role) {
  const definition = planDefinitionForRole(role);
  const configuredPlanId = envPlanId(role);
  const gateway = getGateway();
  if (!gateway.isConfigured()) throw new HttpError(503, 'Payment gateway is not configured');
  requireProductionLiveGateway(gateway);
  const mode = gatewayMode(gateway);
  let plan = await MembershipPlan.findOne({ key: definition.key });

  if (plan?.gatewayPlanId && plan.gatewayMode === mode && (!configuredPlanId || plan.gatewayPlanId === configuredPlanId)) return plan;

  if (configuredPlanId) {
    if (plan) {
      plan.gatewayPlanId = configuredPlanId;
      plan.gatewayMode = mode;
      plan.amountPaise = definition.amountPaise;
      plan.name = definition.name;
      plan.updatedAt = new Date();
      await plan.save();
      return plan;
    }
    return MembershipPlan.create({
      key: definition.key,
      name: definition.name,
      amountPaise: definition.amountPaise,
      currency: 'INR',
      period: 'monthly',
      interval: 1,
      gatewayPlanId: configuredPlanId,
      gatewayMode: mode,
    });
  }

  const gatewayPlan = await gateway.createPlan({
    period: 'monthly',
    interval: 1,
    item: {
      name: `AgriGo ${definition.name}`,
      amount: definition.amountPaise,
      currency: 'INR',
      description: definition.description,
    },
    notes: { agrigoPlanKey: definition.key },
  });

  try {
    plan = await MembershipPlan.create({
      key: definition.key,
      name: definition.name,
      amountPaise: definition.amountPaise,
      currency: 'INR',
      period: 'monthly',
      interval: 1,
      gatewayPlanId: gatewayPlan.id,
      gatewayMode: mode,
    });
  } catch (err) {
    if (err?.code !== 11000) throw err;
    plan = await MembershipPlan.findOne({ key: definition.key });
  }

  if (!plan?.gatewayPlanId) throw new HttpError(502, 'Could not save the membership plan');
  return plan;
}

async function listPlans(role) {
  const roles = role === 'admin' ? Object.keys(PLAN_DEFINITIONS) : [role];
  const plans = await Promise.all(roles.map(async (planRole) => {
    const plan = await MembershipPlan.findOne({ key: planRole }).lean();
    return publicPlan(planDefinitionForRole(planRole), plan);
  }));
  return plans;
}

async function getMembership(userId) {
  const subscription = await MembershipSubscription.findOne({ user: userId })
    .sort({ createdAt: -1 })
    .lean();
  return publicMembership(subscription);
}

async function createSubscription(user) {
  const definition = planDefinitionForRole(user.role);
  const activeExisting = await MembershipSubscription.findOne({
    user: user.id,
    status: { $in: ACTIVE_STATUSES },
  }).sort({ createdAt: -1 });

  if (activeExisting?.status === 'active' || activeExisting?.status === 'authenticated') {
    throw new HttpError(409, `You already have an active ${activeExisting.planName} membership`);
  }

  if (activeExisting && activeExisting.planKey === definition.key) {
    return {
      keyId: getGateway().getKeyId(),
      gatewaySubscriptionId: activeExisting.gatewaySubscriptionId,
      subscriptionId: activeExisting.gatewaySubscriptionId,
      plan: publicPlan(definition),
      status: activeExisting.status,
    };
  }

  if (activeExisting) {
    throw new HttpError(409, 'Finish or cancel the existing membership checkout before choosing another plan');
  }

  const plan = await ensureGatewayPlan(user.role);
  const gateway = getGateway();
  if (!gateway.isConfigured()) throw new HttpError(503, 'Payment gateway is not configured');
  requireProductionLiveGateway(gateway);

  const gatewaySubscription = await gateway.createSubscription({
    plan_id: plan.gatewayPlanId,
    total_count: TOTAL_COUNT,
    customer_notify: 1,
    notes: {
      agrigoUserId: String(user.id),
      agrigoRole: user.role,
      agrigoPlanKey: definition.key,
    },
  });

  const subscription = await MembershipSubscription.create({
    user: user.id,
    role: user.role,
    planKey: definition.key,
    planName: definition.name,
    plan: plan._id,
    gatewayPlanId: plan.gatewayPlanId,
    gatewaySubscriptionId: gatewaySubscription.id,
    status: normaliseStatus(gatewaySubscription.status),
    amountPaise: definition.amountPaise,
    currency: 'INR',
    totalCount: TOTAL_COUNT,
    currentStart: dateFromGateway(gatewaySubscription.current_start),
    currentEnd: dateFromGateway(gatewaySubscription.current_end),
    chargeAt: dateFromGateway(gatewaySubscription.charge_at),
    rawLastEvent: gatewaySubscription,
  });

  return {
    keyId: gateway.getKeyId(),
    gatewaySubscriptionId: subscription.gatewaySubscriptionId,
    subscriptionId: subscription.gatewaySubscriptionId,
    plan: publicPlan(definition, plan),
    status: subscription.status,
  };
}

async function verifySubscription({ userId, subscriptionId, razorpaySubscriptionId, razorpayPaymentId, razorpaySignature }) {
  if (!subscriptionId || !razorpayPaymentId || !razorpaySignature) {
    throw new HttpError(400, 'Missing membership payment verification parameters');
  }

  const subscription = await MembershipSubscription.findOne({ user: userId, gatewaySubscriptionId: subscriptionId });
  if (!subscription) throw new HttpError(404, 'Membership subscription not found');
  if (razorpaySubscriptionId && razorpaySubscriptionId !== subscription.gatewaySubscriptionId) {
    throw new HttpError(400, 'Subscription ID mismatch');
  }

  const gateway = getGateway();
  requireProductionLiveGateway(gateway);
  if (!gateway.verifySubscriptionSignature(razorpayPaymentId, subscription.gatewaySubscriptionId, razorpaySignature)) {
    throw new HttpError(400, 'Invalid membership payment signature');
  }

  const remote = await gateway.fetchSubscription(subscription.gatewaySubscriptionId);
  if (remote?.plan_id && remote.plan_id !== subscription.gatewayPlanId) {
    throw new HttpError(400, 'Membership plan mismatch');
  }

  const nextStatus = normaliseStatus(remote?.status, 'authenticated');
  subscription.status = nextStatus;
  subscription.authPaymentId = subscription.authPaymentId || razorpayPaymentId;
  subscription.lastPaymentId = razorpayPaymentId;
  subscription.currentStart = dateFromGateway(remote?.current_start) || subscription.currentStart;
  subscription.currentEnd = dateFromGateway(remote?.current_end) || subscription.currentEnd;
  subscription.chargeAt = dateFromGateway(remote?.charge_at) || subscription.chargeAt;
  subscription.rawLastEvent = remote || { razorpayPaymentId };
  await subscription.save();

  return publicMembership(subscription);
}

async function cancelSubscription({ userId, cancelAtCycleEnd = false }) {
  const subscription = await MembershipSubscription.findOne({
    user: userId,
    status: { $in: ACTIVE_STATUSES },
  }).sort({ createdAt: -1 });
  if (!subscription) throw new HttpError(404, 'No active membership found');

  const gateway = getGateway();
  requireProductionLiveGateway(gateway);
  const remote = await gateway.cancelSubscription(subscription.gatewaySubscriptionId, cancelAtCycleEnd);
  subscription.cancelAtCycleEnd = Boolean(cancelAtCycleEnd);
  subscription.status = cancelAtCycleEnd ? subscription.status : 'cancelled';
  subscription.cancelledAt = cancelAtCycleEnd ? null : new Date();
  subscription.rawLastEvent = remote || subscription.rawLastEvent;
  await subscription.save();
  return publicMembership(subscription);
}

async function updateFromWebhook(entity, event, payload) {
  if (!entity?.id) return null;
  const subscription = await MembershipSubscription.findOne({ gatewaySubscriptionId: entity.id });
  if (!subscription) return null;

  const eventStatus = {
    'subscription.authenticated': 'authenticated',
    'subscription.activated': 'active',
    'subscription.charged': 'active',
    'subscription.completed': 'completed',
    'subscription.updated': entity.status,
    'subscription.pending': 'pending',
    'subscription.halted': 'halted',
    'subscription.cancelled': 'cancelled',
    'subscription.paused': 'paused',
    'subscription.resumed': 'active',
  }[event];

  const paymentEntity = payload?.payload?.payment?.entity;
  subscription.status = normaliseStatus(eventStatus || entity.status, subscription.status);
  subscription.currentStart = dateFromGateway(entity.current_start) || subscription.currentStart;
  subscription.currentEnd = dateFromGateway(entity.current_end) || subscription.currentEnd;
  subscription.chargeAt = dateFromGateway(entity.charge_at) || subscription.chargeAt;
  subscription.lastPaymentId = paymentEntity?.id || entity.payment_id || subscription.lastPaymentId;
  subscription.lastInvoiceId = entity.invoice_id || subscription.lastInvoiceId;
  subscription.rawLastEvent = payload;
  if (subscription.status === 'cancelled') subscription.cancelledAt = new Date();
  await subscription.save();
  return subscription;
}

module.exports = {
  PLAN_DEFINITIONS,
  TOTAL_COUNT,
  listPlans,
  getMembership,
  createSubscription,
  verifySubscription,
  cancelSubscription,
  updateFromWebhook,
  publicMembership,
  FEATURE_CATALOG,
  normaliseStatus,
  dateFromGateway,
};
