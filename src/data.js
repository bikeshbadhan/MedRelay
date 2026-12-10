"use strict";
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const { createStore, kinds, today, plus, fail, parseCsv } = require('./store');

/**
 * Opens an embedded SQLite-backed MedRelay record and audit store.
 */
function openStore(filename) {
  if (filename !== ':memory:') fs.mkdirSync(path.dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename);
  if (filename !== ':memory:') db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;');
  db.exec('PRAGMA busy_timeout=5000');
  return createStore(db);
}

module.exports = { kinds, openStore, plus, today, fail, parseCsv };
