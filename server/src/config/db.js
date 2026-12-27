/**
 * MongoDB Atlas Connection Module
 * 
 * Connects to MongoDB Atlas using Mongoose.
 * Connection string from environment variable.
 * 
 * @author Lead Engineer
 * @version 1.0.0
 */

import mongoose from 'mongoose';

const connectDB = async () => {
  try {
    const uri = process.env.MONGODB_URI;
    if (!uri) {
      console.error('❌ MONGODB_URI environment variable is missing');
      process.exit(1);
    }
    await mongoose.connect(uri);
    console.log('✅ MongoDB Connected successfully');
  } catch (error) {
    console.error('❌ MongoDB connection error:', error.message);
    process.exit(1);
  }
};

export default connectDB;

// Connection event listeners
const db = mongoose.connection;

db.on('error', (err) => {
  console.error('📡 MongoDB connection error:', err);
});

db.once('open', () => {
  console.log('📡 Connected to MongoDB Atlas');
});

db.on('disconnected', () => {
  console.warn('📡 MongoDB disconnected');
});