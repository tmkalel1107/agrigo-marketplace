require('dotenv').config();

const dns = require('dns');
const mongoose = require('mongoose');

const MONGODB_URI =
  process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/agrigo';


// Opt-in public DNS resolvers (Google / Cloudflare) when connecting to Atlas SRV URIs if explicitly requested
if (process.env.FORCE_PUBLIC_DNS === 'true' && MONGODB_URI.startsWith('mongodb+srv://')) {
  try {
    dns.setServers(['8.8.8.8', '1.1.1.1']);
  } catch (_) {}
}

async function connectDB() {
  try {
    await mongoose.connect(MONGODB_URI, {
      serverSelectionTimeoutMS: parseInt(process.env.MONGODB_TIMEOUT_MS || '5000', 10),
    });

    console.log(
      `MongoDB connected: ${mongoose.connection.host}/${mongoose.connection.name}`
    );

    return mongoose.connection;
  } catch (error) {
    // If local system DNS refuses SRV queries (common on Windows home Wi-Fi/ISP routers),
    // retry once with public DNS fallback (8.8.8.8, 1.1.1.1)
    if (
      MONGODB_URI.startsWith('mongodb+srv://') &&
      error.message &&
      error.message.includes('querySrv ECONNREFUSED')
    ) {
      console.warn(
        '[MongoDB] Local DNS resolver refused SRV lookup (querySrv ECONNREFUSED). Retrying with fallback DNS (8.8.8.8, 1.1.1.1)...'
      );
      try {
        dns.setServers(['8.8.8.8', '1.1.1.1']);
        await mongoose.connect(MONGODB_URI, {
          serverSelectionTimeoutMS: parseInt(process.env.MONGODB_TIMEOUT_MS || '5000', 10),
        });
        console.log(
          `MongoDB connected: ${mongoose.connection.host}/${mongoose.connection.name}`
        );
        return mongoose.connection;
      } catch (retryError) {
        console.error('MongoDB connection retry failed:', retryError.message);
        process.exit(1);
      }
    }

    console.error('MongoDB connection failed:', error.message);
    process.exit(1);
  }
}

module.exports = { connectDB };