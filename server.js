"use strict";
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { openStore, today } = require('./src/data');
const { loadScenario } = require('./src/scenarios');
const { createHandler } = require('./src/http-handler');
const { createAuth } = require('./src/auth');

const webFiles = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['web/app.js', 'text/javascript'],
  '/style.css': ['web/style.css', 'text/css']
};

function loadStaticAssets() {
  const cache = new Map();
  for (const [route, [file, type]] of Object.entries(webFiles)) {
    cache.set(route, {
      contentType: type + '; charset=utf-8',
      body: fs.readFileSync(path.join(__dirname, file))
    });
  }
  return cache;
}

function createServer(operationalStore, { clock = today, auth = createAuth(), sandboxSeed } = {}) {
  const simulationStore = openStore(':memory:');
  if (sandboxSeed) loadScenario(simulationStore, sandboxSeed, clock());
  const staticAssets = loadStaticAssets();
  const server = http.createServer(createHandler({ operationalStore, simulationStore, clock, auth, staticAssets }));
  server.once('close', () => simulationStore.db.close());
  return server;
}

if (require.main === module) {
  const dbPath = path.resolve(process.env.MEDRELAY_DB || path.join(__dirname, '.data', 'inventory.sqlite'));
  const port = Number(process.env.PORT || 4177);
  const host = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
  const openAccess = String(process.env.MEDRELAY_OPEN_ACCESS || '').trim().toLowerCase() === 'true';
  if (process.env.NODE_ENV === 'production' || !['127.0.0.1', '::1', 'localhost'].includes(host)) {
    if (openAccess) {
      console.error('Open access requires loopback development mode.');
      process.exit(1);
    }
    const adminKey = (process.env.MEDRELAY_ADMIN_KEY || '').trim();
    const sessionSecret = (process.env.SESSION_SECRET || '').trim();
    if (adminKey.length < 24 || /^(change-me|replace-with)/i.test(adminKey) ||
        sessionSecret.length < 32 || /^(change-me|replace-with)/i.test(sessionSecret)) {
      console.error('Production or non-loopback binding requires MEDRELAY_ADMIN_KEY (24+ characters) and SESSION_SECRET (32+ characters). Do not use placeholders.');
      process.exit(1);
    }
  }
  const auth = createAuth();
  const store = openStore(dbPath);
  const sandboxSeed = (process.env.MEDRELAY_AUTO_SEED || '').trim() || undefined;
  const server = createServer(store, { auth, sandboxSeed });

  server.listen(port, host, () => {
    console.log(`MedRelay listening on http://${host}:${server.address().port} (auth: ${auth.enabled ? 'enabled' : 'open-local'}, db: ${dbPath})`);
  });

  const shutdown = signal => {
    console.log(`Received ${signal}, shutting down cleanly...`);
    server.close(() => {
      store.db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

module.exports = { createServer };
