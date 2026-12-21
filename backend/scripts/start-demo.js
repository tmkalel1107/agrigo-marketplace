/*
 * Local-only demo launcher.
 * Starts an ephemeral MongoDB, seeds safe demo data, then starts the API.
 * Nothing is persisted when this process stops. Use MongoDB Atlas/local MongoDB
 * for any data that must survive a restart or support real payment operations.
 */
const path = require('path');
const { spawn } = require('child_process');
const { MongoMemoryServer } = require('mongodb-memory-server');

let mongod;
let seedProcess;
let serverProcess;
let shuttingDown = false;

function stopChild(child) {
  if (child && !child.killed) child.kill('SIGTERM');
}

async function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  stopChild(serverProcess);
  stopChild(seedProcess);
  if (mongod) await mongod.stop();
  process.exit(code);
}

async function main() {
  mongod = await MongoMemoryServer.create();
  const env = {
    ...process.env,
    NODE_ENV: 'development',
    PORT: process.env.PORT || '5050',
    MONGODB_URI: mongod.getUri('agrigo_demo'),
    JWT_SECRET: process.env.JWT_SECRET || 'agrigo-local-demo-secret-change-before-production-2026',
  };

  console.log('Starting temporary demo database...');
  seedProcess = spawn(process.execPath, [path.join(__dirname, 'seed.js')], {
    env,
    stdio: 'inherit',
  });

  seedProcess.on('exit', (code) => {
    if (shuttingDown) return;
    if (code !== 0) {
      console.error('Demo seed failed.');
      shutdown(1);
      return;
    }

    console.log('Starting AgriGo demo server...');
    serverProcess = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
      env,
      stdio: 'inherit',
    });
    serverProcess.on('exit', (serverCode) => {
      if (!shuttingDown) shutdown(serverCode || 0);
    });
  });
}

process.once('SIGINT', () => shutdown(0));
process.once('SIGTERM', () => shutdown(0));

main().catch((error) => {
  console.error('Could not start demo environment:', error.message);
  shutdown(1);
});
