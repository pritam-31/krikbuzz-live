/**
 * Seed Admin Script
 * 
 * Creates an admin user from environment variables ADMIN_EMAIL and ADMIN_PASSWORD.
 * Idempotent - won't create duplicate if admin already exists.
 * 
 * Usage: node scripts/seed-admin.js
 */

// The script lives at the repo root while dependencies are installed in /server.
const mongoose = require('../server/node_modules/mongoose');
const User = require('../server/src/models/user.js');

require('../server/node_modules/dotenv').config({ path: require('path').join(__dirname, '../server/.env') });

const seedAdmin = async () => {
  try {
    // Check required env vars
    if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD) {
      console.log('⚠️ ADMIN_EMAIL and ADMIN_PASSWORD env vars not set, skipping admin seed');
      return;
    }

    // Connect to MongoDB
    await mongoose.connect(process.env.MONGODB_URI);
    console.log('📡 MongoDB connected for admin seeding');

    // Check if admin already exists
    const existingAdmin = await User.findOne({ email: process.env.ADMIN_EMAIL }).lean();
    if (existingAdmin) {
      console.log('✅ Admin already exists:', existingAdmin.email);
      await mongoose.disconnect();
      return;
    }

    // Create admin user
    const adminUser = new User({
      name: 'Admin',
      email: process.env.ADMIN_EMAIL,
      passwordHash: process.env.ADMIN_PASSWORD,
      role: 'admin',
    });

    await adminUser.save();
    console.log('✅ Admin user created:', adminUser.email);

    await mongoose.disconnect();
    console.log('📡 MongoDB disconnected');
  } catch (error) {
    console.error('❌ Error seeding admin:', error.message);
    await mongoose.disconnect();
    process.exit(1);
  }
};

// Run the seed function
seedAdmin().then(() => {
  console.log('✅ Admin seeding completed');
  process.exit(0);
}).catch((err) => {
  console.error('❌ Admin seeding failed:', err);
  process.exit(1);
});