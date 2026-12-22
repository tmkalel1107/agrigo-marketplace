// Fills the MongoDB database with demo data so you can test immediately.
// Run with: npm run seed
// Every demo account uses the password: Agrigo@123
require('dotenv').config();
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const { connectDB } = require('../config/db');
const {
  User,
  FarmerProfile,
  BuyerProfile,
  CompanyProfile,
  Product,
  LogisticsProvider,
} = require('../models');
const { geocode } = require('../utils/geo');
const { resolveProductImage } = require('../utils/productImages');

const PASSWORD = 'Agrigo@123';
const daysFromNow = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

const demoVegetables = [
  {
    name: 'Tomato',
    pricePerKg: 32,
    description: 'Firm, naturally ripened farm tomatoes suitable for fresh retail and food processing.',
  },
  {
    name: 'Potato',
    pricePerKg: 28,
    description: 'Fresh table potatoes, carefully sorted for consistent size and longer shelf life.',
  },
  {
    name: 'Green Chilli',
    pricePerKg: 64,
    description: 'Fresh green chillies with bright colour and a crisp texture for daily kitchen use.',
  },
  {
    name: 'Broccoli',
    pricePerKg: 78,
    description: 'Fresh green broccoli heads, harvested for a clean, premium vegetable assortment.',
  },
  {
    name: 'Red Onion',
    pricePerKg: 23,
    description: 'Farm-fresh, well-cured Nashik/Kolhapur red onions with excellent shelf life.',
  },
];

async function addUser(role, first, last, email, mobile, hash) {
  const user = new User({
    role,
    firstName: first,
    lastName: last,
    email: email.toLowerCase(),
    mobile,
    passwordHash: hash,
    status: 'active',
  });
  await user.save();
  return user;
}

(async () => {
  // Guard against running in production or wiping remote Atlas DB accidentally
  const isProd = process.env.NODE_ENV === 'production';
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI || '';
  const isAtlas = uri.startsWith('mongodb+srv://') || uri.includes('.mongodb.net');
  const isProtected = isProd || isAtlas;
  const hasForce = process.argv.includes('--force');

  if (isProtected && !hasForce) {
    console.error('ERROR: Seed script refused to run against production or remote Atlas cluster without the --force flag.');
    console.error('Run with: node scripts/seed.js --force');
    process.exit(1);
  }

  await connectDB();
  const hash = await bcrypt.hash(PASSWORD, 10);

  async function resetDatabase() {
    try {
      await mongoose.connection.dropDatabase();
      return;
    } catch (dropErr) {
      console.log('Notice: Atlas user role does not have dropDatabase privilege. Clearing all collections via deleteMany({})...');
    }

    const collections = mongoose.connection.collections;
    for (const name of Object.keys(collections)) {
      try {
        await collections[name].deleteMany({});
      } catch (delErr) {
        console.warn(`Could not clear collection ${name}:`, delErr.message);
      }
    }
  }

  // If force flag is provided, always clear database to ensure a clean slate
  if (hasForce) {
    console.log('Force flag detected. Clearing existing database to start fresh...');
    await resetDatabase();
  } else {
    const existingAdmin = await User.findOne({ email: 'admin@agrigo.com' });
    if (existingAdmin) {
      if (isProtected) {
        console.error('Database already contains data and is protected. Aborting database reset.');
        console.error('To wipe and reseed Atlas, run with: npm run seed -- --force');
        process.exit(1);
      }
      console.log('Seed data already exists. Clearing existing database to start fresh...');
      await resetDatabase();
    }
  }

  // 1. Admin
  await addUser('admin', 'AgriGo', 'Admin', 'admin@agrigo.com', '9000000000', hash);

  // 2. Farmers: [firstName, lastName, location, rating, wheatKg, price, grade, days]
  const farmersData = [
    ['Ramesh', 'Patil', 'Karveer, Kolhapur, Maharashtra', 4.8, 100000, 25.0, 'A', 5],
    ['Sunita', 'Jadhav', 'Sangli, Maharashtra', 4.5, 70000, 25.5, 'A', 6],
    ['Vijay', 'More', 'Karad, Satara, Maharashtra', 4.7, 80000, 24.5, 'A', 7],
    ['Anil', 'Shinde', 'Solapur, Maharashtra', 4.2, 50000, 26.0, 'A', 8],
    ['Meena', 'Pawar', 'Nashik, Maharashtra', 3.9, 90000, 23.0, 'B', 4],
  ];

  let i = 0;
  for (const [fn, ln, loc, rating, kg, price, grade, days] of farmersData) {
    i += 1;
    const user = await addUser('farmer', fn, ln, `${fn.toLowerCase()}@demo.com`, `98000000${10 + i}`, hash);
    const g = geocode(loc) || {};

    await FarmerProfile.create({
      user: user._id,
      location: loc,
      latitude: g.lat || null,
      longitude: g.lng || null,
      mainCrop: 'Wheat',
      avgRating: rating,
      ratingCount: 12,
      verified: true,
    });

    // Wheat listing
    await Product.create({
      farmer: user._id,
      name: 'Wheat',
      category: 'grains',
      quantityKg: kg,
      pricePerKg: price,
      grade,
      availableFrom: daysFromNow(days),
      location: loc,
      latitude: g.lat || null,
      longitude: g.lng || null,
      description: 'Freshly harvested, high-gluten golden wheat suitable for industrial milling and premium flour.',
      imageUrl: resolveProductImage('Wheat'),
      status: 'active',
    });

    // Varied vegetable listing: one distinct produce item per demo farmer.
    const vegetable = demoVegetables[i - 1] || demoVegetables[demoVegetables.length - 1];
    await Product.create({
      farmer: user._id,
      name: vegetable.name,
      category: 'vegetables',
      quantityKg: 4500 + i * 1000,
      pricePerKg: vegetable.pricePerKg,
      grade: 'B',
      availableFrom: daysFromNow(1),
      location: loc,
      latitude: g.lat || null,
      longitude: g.lng || null,
      description: vegetable.description,
      imageUrl: resolveProductImage(vegetable.name),
      status: 'active',
    });

    // Extra variety listings
    if (i === 1) {
      await Product.create({
        farmer: user._id,
        name: 'Yellow Soybean',
        category: 'oilseeds',
        quantityKg: 25000,
        pricePerKg: 48.0,
        grade: 'A',
        availableFrom: daysFromNow(2),
        location: loc,
        latitude: g.lat || null,
        longitude: g.lng || null,
        description: 'High-protein, non-GMO golden soybeans perfect for oil extraction and soy processing.',
        imageUrl: resolveProductImage('Yellow Soybean'),
        status: 'active',
      });
    }

    if (i === 2) {
      await Product.create({
        farmer: user._id,
        name: 'Tur Dal (Pigeon Pea)',
        category: 'pulses',
        quantityKg: 15000,
        pricePerKg: 110.0,
        grade: 'A',
        availableFrom: daysFromNow(3),
        location: loc,
        latitude: g.lat || null,
        longitude: g.lng || null,
        description: 'Polished, Grade-A high protein deshi Tur Dal from certified farm harvest.',
        imageUrl: resolveProductImage('Tur Dal (Pigeon Pea)'),
        status: 'active',
      });
    }

    if (i === 3) {
      await Product.create({
        farmer: user._id,
        name: 'Sunflower Seeds',
        category: 'oilseeds',
        quantityKg: 12000,
        pricePerKg: 55.0,
        grade: 'A',
        availableFrom: daysFromNow(4),
        location: loc,
        latitude: g.lat || null,
        longitude: g.lng || null,
        description: 'Premium quality oil-rich black sunflower seeds with high germination and oil content.',
        imageUrl: resolveProductImage('Sunflower Seeds'),
        status: 'active',
      });
    }
  }

  // 3. Buyer (Customer)
  const buyerUser = await addUser('buyer', 'Priya', 'Sharma', 'priya@demo.com', '9811111111', hash);
  const bg = geocode('Pune') || {};
  await BuyerProfile.create({
    user: buyerUser._id,
    location: 'Pune, Maharashtra',
    latitude: bg.lat || null,
    longitude: bg.lng || null,
    interests: 'Vegetables,Grains,Pulses',
  });

  // 4. Company
  const compUser = await addUser('company', 'Amit', 'Deshmukh', 'company@demo.com', '9822222222', hash);
  const cg = geocode('Pune') || {};
  await CompanyProfile.create({
    user: compUser._id,
    companyName: 'Sahyadri Agro Processing Pvt Ltd',
    contactPerson: 'Amit Deshmukh',
    gstNumber: '27AAAAA0000A1Z5',
    businessType: 'Food processing',
    address: 'MIDC, Pune, Maharashtra',
    latitude: cg.lat || null,
    longitude: cg.lng || null,
    primaryCommodity: 'Wheat',
    monthlyRequirementKg: 300000,
    gstVerified: true,
  });

  // 5. Logistics Providers
  await LogisticsProvider.create([
    {
      name: 'Maharashtra Freight Carriers',
      contactPhone: '9833333333',
      vehicleTypes: 'Tempo, 10-ton truck, Multi-axle',
      active: true,
    },
    {
      name: 'GreenRoute Logistics',
      contactPhone: '9844444444',
      vehicleTypes: 'Mini truck, Refrigerated van, 16-ton truck',
      active: true,
    },
  ]);

  console.log(`
===================================================
 Seed Complete! MongoDB is loaded with demo data.
===================================================
 Demo Logins (Password for all: ${PASSWORD}):
   - Admin:    admin@agrigo.com
   - Farmer:   ramesh@demo.com
   - Buyer:    priya@demo.com
   - Company:  company@demo.com
===================================================
`);
  await mongoose.disconnect();
  process.exit(0);
})().catch((e) => {
  console.error('Seed failed:', e.message);
  process.exit(1);
});
