// Makes the existing seeded demo marketplace visually accurate without touching
// listings created by real farmers. Run dry-run first, then add --apply.
require('dotenv').config();

const mongoose = require('mongoose');
const { connectDB } = require('../config/db');
const { User, Product } = require('../models');
const { resolveProductImage } = require('../utils/productImages');

const demoCatalog = {
  ramesh: {
    name: 'Tomato',
    pricePerKg: 32,
    description: 'Firm, naturally ripened farm tomatoes suitable for fresh retail and food processing.',
  },
  sunita: {
    name: 'Potato',
    pricePerKg: 28,
    description: 'Fresh table potatoes, carefully sorted for consistent size and longer shelf life.',
  },
  vijay: {
    name: 'Green Chilli',
    pricePerKg: 64,
    description: 'Fresh green chillies with bright colour and a crisp texture for daily kitchen use.',
  },
  anil: {
    name: 'Broccoli',
    pricePerKg: 78,
    description: 'Fresh green broccoli heads, harvested for a clean, premium vegetable assortment.',
  },
  meena: {
    name: 'Red Onion',
    pricePerKg: 23,
    description: 'Farm-fresh, well-cured Nashik/Kolhapur red onions with excellent shelf life.',
  },
};

async function main() {
  const apply = process.argv.includes('--apply');
  await connectDB();

  const emails = Object.keys(demoCatalog).map((firstName) => `${firstName}@demo.com`);
  const farmers = await User.find({ role: 'farmer', email: { $in: emails } })
    .select('_id email')
    .lean();

  let matched = 0;
  let changed = 0;
  for (const farmer of farmers) {
    const firstName = farmer.email.split('@')[0];
    const target = demoCatalog[firstName];
    const listings = await Product.find({
      farmer: farmer._id,
      category: 'vegetables',
      name: 'Red Onion',
    }).select('_id name imageUrl pricePerKg');

    for (const listing of listings) {
      matched += 1;
      const update = {
        name: target.name,
        category: 'vegetables',
        pricePerKg: target.pricePerKg,
        description: target.description,
        imageUrl: resolveProductImage(target.name),
      };
      const changedFields = Object.keys(update).some((key) => listing[key] !== update[key]);
      if (changedFields) changed += 1;

      console.log(`${apply ? 'Updating' : 'Would update'} ${farmer.email}: ${listing._id} -> ${target.name}`);
      if (apply) await Product.updateOne({ _id: listing._id }, { $set: update });
    }
  }

  console.log(`Catalog migration ${apply ? 'complete' : 'preview'}: ${matched} demo listing(s) matched, ${changed} change(s).`);
  if (!apply) console.log('No database records were changed. Re-run with --apply to apply this targeted demo-only migration.');
  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error('Catalog migration failed:', error.message);
  try { await mongoose.disconnect(); } catch (_) {}
  process.exitCode = 1;
});
