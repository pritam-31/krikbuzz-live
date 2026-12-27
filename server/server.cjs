require('dotenv/config');

const mongoose = require('mongoose');

/* ---- Fail fast on missing configuration ---- */
const requiredEnvs = ['MONGODB_URI', 'JWT_SECRET', 'JWT_EXPIRES_IN', 'PORT', 'CORS_ORIGIN'];
const missing = requiredEnvs.filter((key) => !process.env[key]);
if (missing.length) {
  console.error(`❌ Missing required environment variables: ${missing.join(', ')}`);
  console.error('Create server/.env from .env.example.');
  process.exit(1);
}

/* ---- App / models / services ---- */
const { app } = require('./src/config/app.js');
const simulator = require('./src/simulator/service.js');
const websocket = require('./src/websocket/engine.js');
const commentary = require('./src/ai/index.js');
require('./src/models/user.js');
require('./src/models/match.js');
require('./src/models/ball.js');
require('./src/models/prediction.js');
require('./src/models/chat.js');
require('./src/models/commentary.js');

const PORT = Number(process.env.PORT) || 4000;
let server;

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log('📡 MongoDB connected');

  // Module 9: enqueue commentary asynchronously from `ball:persisted`.
  // The listener only enqueues; the queue never blocks the simulator tick.
  commentary.attach(simulator.events);

  server = app.listen(PORT, () => {
    console.log(`🚀 Server listening on :${PORT}`);
    websocket.initWebSocket(server);
    console.log('🔌 WebSocket ready at /ws/matches/:id?since=seq');
    simulator.startTickLoop();
  });
}

async function shutdown(signal) {
  console.log(`🛑 ${signal} received - shutting down`);
  // Safety net: never hang forever waiting for sockets to drain.
  const forceExit = setTimeout(() => process.exit(1), 5000);
  forceExit.unref();
  simulator.stopTickLoop();
  commentary.stop();
  websocket.closeWebSocket();
  if (server) {
    await new Promise((resolve) => {
      server.close(resolve);
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    });
  }
  await mongoose.connection.close();
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

main().catch((err) => {
  console.error('❌ Startup failed:', err.message);
  process.exit(1);
});

module.exports = { app };
