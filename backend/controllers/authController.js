const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const {
  User,
  FarmerProfile,
  BuyerProfile,
  CompanyProfile,
  Product,
  Requirement,
  Order,
  Delivery,
  Notification,
  Rating,
} = require('../models');
const { HttpError, asyncHandler } = require('../utils/errors');
const { isEmail, isMobile, isGST, requireFields, positiveNumber } = require('../utils/validate');
const { geocode } = require('../utils/geo');

const DUMMY_HASH = bcrypt.hashSync('dummy_password_timing_shield', 10);

const signToken = (user) =>
  jwt.sign({ id: user._id.toString(), role: user.role }, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '7d' });

const publicUser = (u) => ({ id: u._id.toString(), role: u.role, firstName: u.firstName, lastName: u.lastName, email: u.email, mobile: u.mobile, status: u.status });

async function createUser(role, b) {
  requireFields(b, ['firstName', 'mobile', 'email', 'password']);
  if (!isEmail(b.email)) throw new HttpError(400, 'Enter a valid email address');
  if (!isMobile(b.mobile)) throw new HttpError(400, 'Enter a valid 10-digit Indian mobile number');
  if (String(b.password).length < 8) throw new HttpError(400, 'Password must be at least 8 characters');

  const existing = await User.findOne({ email: String(b.email).trim().toLowerCase() });
  if (existing) throw new HttpError(409, 'An account with this email address already exists');

  const hash = await bcrypt.hash(String(b.password), 10);
  const user = new User({
    role,
    firstName: String(b.firstName).replace(/[<>]/g, '').trim(),
    lastName: String(b.lastName || '').replace(/[<>]/g, '').trim(),
    email: String(b.email).trim().toLowerCase(),
    mobile: String(b.mobile).trim(),
    passwordHash: hash,
    status: 'active',
  });
  await user.save();
  return user;
}

async function finish(res, user) {
  res.status(201).json({ success: true, token: signToken(user), user: publicUser(user) });
}

const GRADE_MAP = { 'Grade A': 'A', 'Grade B': 'B', Commercial: 'C', A: 'A', B: 'B', C: 'C' };
const CATEGORY_MAP = { Perishable: 'vegetables', 'Non-Perishable': 'grains' };

exports.registerFarmer = asyncHandler(async (req, res) => {
  const b = req.body;
  requireFields(b, ['farmLocation']);
  const geo = geocode(b.farmLocation) || {};

  const user = await createUser('farmer', b);
  try {
    await FarmerProfile.create({
      user: user._id,
      location: String(b.farmLocation).trim(),
      latitude: geo.lat || null,
      longitude: geo.lng || null,
      mainCrop: b.mainProduce || null,
    });

    if (b.mainProduce && b.quantity && b.price) {
      await Product.create({
        farmer: user._id,
        name: String(b.mainProduce).trim(),
        category: CATEGORY_MAP[b.productType] || 'other',
        quantityKg: positiveNumber(b.quantity, 'quantity'),
        pricePerKg: positiveNumber(b.price, 'price'),
        grade: GRADE_MAP[b.qualityGrade] || 'B',
        availableFrom: new Date().toISOString().slice(0, 10),
        location: String(b.farmLocation).trim(),
        latitude: geo.lat || null,
        longitude: geo.lng || null,
        status: 'inactive',
      });
    }
  } catch (err) {
    await User.deleteOne({ _id: user._id }).catch(() => {});
    await FarmerProfile.deleteOne({ user: user._id }).catch(() => {});
    throw err;
  }

  await finish(res, user);
});

exports.registerBuyer = asyncHandler(async (req, res) => {
  const b = req.body;
  requireFields(b, ['location']);
  const geo = geocode(b.location) || {};
  const interests = Array.isArray(b.interests) ? b.interests.join(',') : (b.interests || null);

  const user = await createUser('buyer', b);
  try {
    await BuyerProfile.create({
      user: user._id,
      location: String(b.location).trim(),
      latitude: geo.lat || null,
      longitude: geo.lng || null,
      interests,
    });
  } catch (err) {
    await User.deleteOne({ _id: user._id }).catch(() => {});
    throw err;
  }

  await finish(res, user);
});

exports.registerCompany = asyncHandler(async (req, res) => {
  const b = req.body;
  requireFields(b, ['companyName', 'contactPerson', 'gstNumber']);
  if (!isGST(b.gstNumber)) throw new HttpError(400, 'Enter a valid 15-character GSTIN (e.g. 27AAAAA0000A1Z5)');

  const address = b.address || b.location || null;
  const geo = geocode(address) || {};
  const [first, ...rest] = String(b.contactPerson).trim().split(/\s+/);
  const user = await createUser('company', { ...b, firstName: first, lastName: rest.join(' ') });

  try {
    await CompanyProfile.create({
      user: user._id,
      companyName: String(b.companyName).trim(),
      contactPerson: String(b.contactPerson).trim(),
      gstNumber: String(b.gstNumber).toUpperCase(),
      businessType: b.businessType || null,
      address: address || null,
      latitude: geo.lat || null,
      longitude: geo.lng || null,
      primaryCommodity: b.productReq || null,
      monthlyRequirementKg: b.reqQuantity || null,
      gstVerified: false,
    });
  } catch (err) {
    await User.deleteOne({ _id: user._id }).catch(() => {});
    throw err;
  }

  await finish(res, user);
});

exports.login = asyncHandler(async (req, res) => {
  requireFields(req.body, ['email', 'password']);
  const email = String(req.body.email).trim().toLowerCase();
  const user = await User.findOne({ email });

  if (user && user.lockUntil && user.lockUntil > Date.now()) {
    throw new HttpError(423, 'Account is temporarily locked due to too many failed login attempts. Please try again in 15 minutes.');
  }

  const hashToCompare = user ? user.passwordHash : DUMMY_HASH;
  const passwordMatch = await bcrypt.compare(String(req.body.password), hashToCompare);

  if (!user || !passwordMatch) {
    if (user) {
      const attempts = (user.failedLoginAttempts || 0) + 1;
      const updates = { failedLoginAttempts: attempts };
      if (attempts >= 5) {
        updates.lockUntil = new Date(Date.now() + 15 * 60 * 1000);
      }
      await User.updateOne({ _id: user._id }, { $set: updates });
      if (attempts >= 5) {
        throw new HttpError(423, 'Account is temporarily locked due to too many failed login attempts. Please try again in 15 minutes.');
      }
    }
    throw new HttpError(401, 'Incorrect email or password');
  }

  if (user.status === 'blocked') throw new HttpError(403, 'This account has been blocked. Contact AgriGo support');

  if (user.failedLoginAttempts > 0 || user.lockUntil) {
    await User.updateOne({ _id: user._id }, { $set: { failedLoginAttempts: 0, lockUntil: null } });
  }

  res.json({ success: true, token: signToken(user), user: publicUser(user) });
});

exports.me = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user.id);
  if (!user) throw new HttpError(404, 'User not found');

  let profile = null;
  const ProfileModel = { farmer: FarmerProfile, buyer: BuyerProfile, company: CompanyProfile }[user.role];
  if (ProfileModel) profile = await ProfileModel.findOne({ user: user._id });

  res.json({ success: true, user: publicUser(user), profile });
});

exports.updateProfile = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user.id);
  if (!user) throw new HttpError(404, 'User not found');

  const b = req.body;
  if (b.firstName) user.firstName = String(b.firstName).replace(/[<>]/g, '').trim();
  if (b.lastName !== undefined) user.lastName = String(b.lastName).replace(/[<>]/g, '').trim();
  if (b.mobile !== undefined) {
    if (!isMobile(b.mobile)) throw new HttpError(400, 'Enter a valid 10-digit Indian mobile number');
    user.mobile = String(b.mobile).trim();
  }
  await user.save();

  let profile = null;
  const ProfileModel = { farmer: FarmerProfile, buyer: BuyerProfile, company: CompanyProfile }[user.role];
  if (ProfileModel) {
    profile = await ProfileModel.findOne({ user: user._id });
    if (profile) {
      if (b.location !== undefined || b.address !== undefined) {
        const addr = String(b.address !== undefined ? b.address : b.location).trim();
        if (user.role === 'company') {
          profile.address = addr;
        } else {
          profile.location = addr;
        }
        const suppliedLat = Number(b.latitude);
        const suppliedLng = Number(b.longitude);
        const hasValidCoordinates = Number.isFinite(suppliedLat) && Number.isFinite(suppliedLng)
          && suppliedLat >= -90 && suppliedLat <= 90 && suppliedLng >= -180 && suppliedLng <= 180;
        const geo = hasValidCoordinates ? { lat: suppliedLat, lng: suppliedLng } : (geocode(addr) || {});
        profile.latitude = geo.lat ?? null;
        profile.longitude = geo.lng ?? null;
      }
      if (b.interests !== undefined) {
        profile.interests = Array.isArray(b.interests) ? b.interests.join(',') : String(b.interests);
      }
      await profile.save();
    }
  }

  res.json({ success: true, user: publicUser(user), profile });
});

/**
 * Delete a user's personal account data while preserving only the minimum
 * anonymised transaction references needed for payment/accounting integrity.
 * The caller must re-enter the current password and type DELETE explicitly.
 */
exports.deleteAccount = asyncHandler(async (req, res) => {
  const confirmation = String(req.body?.confirmation || '').trim().toUpperCase();
  if (confirmation !== 'DELETE') throw new HttpError(400, 'Type DELETE to confirm account deletion');

  const password = String(req.body?.password || '');
  if (!password) throw new HttpError(400, 'Enter your current password to delete the account');

  const user = await User.findById(req.user.id);
  if (!user) throw new HttpError(404, 'User not found');
  if (!(await bcrypt.compare(password, user.passwordHash))) {
    throw new HttpError(401, 'Current password is incorrect');
  }

  const userId = user._id;
  const anonymisedEmail = `deleted-${userId.toString()}@deleted.invalid`;
  const anonymisedPassword = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);

  await Promise.all([
    FarmerProfile.deleteOne({ user: userId }),
    BuyerProfile.deleteOne({ user: userId }),
    CompanyProfile.deleteOne({ user: userId }),
    Notification.deleteMany({ user: userId }),
    Rating.deleteMany({ buyer: userId }),
    Product.updateMany(
      { farmer: userId },
      { $set: { status: 'inactive', imageUrl: '', description: 'Listing unavailable.' } }
    ),
    Requirement.updateMany(
      { company: userId, status: { $in: ['open', 'confirmed'] } },
      { $set: { status: 'cancelled', notes: 'Requirement closed after account deletion.' } }
    ),
    Delivery.updateMany(
      { farmer: userId },
      { $set: { driverName: null, driverPhone: null, trackingNote: 'Farmer account removed.' } }
    ),
    Order.updateMany(
      { buyer: userId },
      { $set: { deliveryAddress: 'Removed by account owner', deliveryLat: null, deliveryLng: null } }
    ),
  ]);

  user.firstName = 'Deleted';
  user.lastName = 'User';
  user.email = anonymisedEmail;
  user.mobile = '0000000000';
  user.passwordHash = anonymisedPassword;
  user.status = 'blocked';
  user.failedLoginAttempts = 0;
  user.lockUntil = null;
  await user.save();

  res.json({ success: true, message: 'Your AgriGo account and personal profile data have been deleted.' });
});

