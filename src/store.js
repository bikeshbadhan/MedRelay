"use strict";
const kinds = {
  facilities: ['code', 'name', 'facilityType', 'latitude', 'longitude'],
  products: ['code', 'name', 'strength', 'form', 'handling', 'inventoryUnit', 'criticality'],
  policies: ['facility', 'product', 'reserve', 'leadDays', 'packSize', 'minimumOrder', 'servicePercent'],
  batches: ['facility', 'product', 'lot', 'expiry', 'quantity', 'receiptDate', 'stockStatus'],
  demand: ['facility', 'product', 'date', 'quantity', 'unmetDemand'],
  inbound: ['ref', 'facility', 'product', 'lot', 'arrival', 'expiry', 'quantity'],
  routes: ['from', 'to', 'days', 'minShelfDays', 'capacity', 'costPerUnitCents', 'handling']
};

const keys = {
  facilities: ['code'],
  products: ['code'],
  policies: ['facility', 'product'],
  batches: ['facility', 'product', 'lot'],
  demand: ['facility', 'product', 'date'],
  inbound: ['ref'],
  routes: ['from', 'to']
};

const optionalFields = new Set(['facilityType', 'latitude', 'longitude', 'receiptDate', 'stockStatus', 'minShelfDays', 'capacity', 'costPerUnitCents', 'handling', 'inventoryUnit', 'criticality', 'packSize', 'minimumOrder', 'servicePercent', 'unmetDemand']);
const INT_FIELDS = new Set(['minShelfDays', 'capacity', 'costPerUnitCents', 'packSize', 'minimumOrder', 'servicePercent', 'unmetDemand', 'quantity', 'reserve', 'leadDays', 'days']);
const DATE_FIELDS = new Set(['date', 'arrival', 'expiry', 'receiptDate']);
const CODE_FIELDS = new Set(['code', 'facility', 'product', 'from', 'to', 'lot', 'ref']);

const { today, plus } = require('./dates');

function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

function isValidDate(v) {
  return /^\d{4}-\d\d-\d\d$/.test(v) && Number.isFinite(Date.parse(v)) && plus(v, 0) === v;
}

/**
 * Parses RFC-4180 style CSV text with quoted fields and embedded commas/newlines.
 */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let state = 0;
  const input = String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') + '\n';

  for (const c of input) {
    if (state === 1) {
      if (c === '"') state = 2;
      else field += c;
      continue;
    }
    if (state === 2 && c === '"') {
      field += '"';
      state = 1;
      continue;
    }
    if (c === ',' || c === '\n') {
      row.push(field.trim());
      field = '';
      state = 0;
      if (c === '\n') {
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else if (state === 2) {
      fail('Unexpected text after a quoted CSV field.');
    } else if (c === '"') {
      if (field) fail('Unexpected quote in CSV field.');
      state = 1;
    } else {
      field += c;
    }
  }
  if (state) fail('Unclosed CSV quote.');
  return rows;
}

function validateAndNormalizeRecord(kind, record, existsFn) {
  const fields = Object.hasOwn(kinds, kind) && kinds[kind];
  if (!fields || !record || typeof record !== 'object' || Array.isArray(record)) fail('Unknown record type.');
  if (Object.keys(record).some(k => !fields.includes(k))) fail('Unexpected field.');

  const out = {};
  for (const key of fields) {
    const raw = record[key];
    if (optionalFields.has(key) && (raw === undefined || raw === '')) continue;
    if (!['string', 'number'].includes(typeof raw)) fail('Missing or invalid ' + key + '.');
    const v = String(raw).trim();
    if (!v || v.length > 120) fail('Missing or too long: ' + key + '.');

    if (INT_FIELDS.has(key)) {
      const max = key === 'days' || key === 'leadDays' ? 90 : 1000000;
      if (!/^\d+$/.test(v) || +v > max) fail('Invalid integer for ' + key + '.');
      if (key === 'servicePercent' && (+v < 50 || +v > 99)) fail('Service percentile must be 50 through 99.');
      if (key === 'packSize' && +v < 1) fail('Pack size must be positive.');
      out[key] = +v;
    } else if (key === 'stockStatus') {
      if (!['available', 'quarantined'].includes(v)) fail('Invalid stock status.');
      out[key] = v;
    } else if (key === 'latitude' || key === 'longitude') {
      const coordinate = Number(v);
      if (!Number.isFinite(coordinate) || Math.abs(coordinate) > (key === 'latitude' ? 90 : 180)) fail('Invalid coordinate.');
      out[key] = coordinate;
    } else if (key === 'handling' || key === 'criticality') {
      const allowed = key === 'handling' ? ['ambient', 'cold-chain'] : ['standard', 'critical'];
      if (!allowed.includes(v)) fail('Invalid ' + key + '.');
      out[key] = v;
    } else if (DATE_FIELDS.has(key)) {
      if (!isValidDate(v)) fail('Use a valid YYYY-MM-DD for ' + key + '.');
      out[key] = v;
    } else if (CODE_FIELDS.has(key)) {
      if (!/^[a-z\d_.-]{1,40}$/i.test(v)) fail('Use 1-40 letters, numbers, dots, dashes, or underscores for ' + key + '.');
      out[key] = v.toUpperCase();
    } else {
      out[key] = v;
    }
  }

  for (const k of ['facility', 'from', 'to']) {
    if (out[k] && !existsFn('facilities', out[k])) fail('Unknown facility ' + out[k] + '.');
  }
  if (out.product && !existsFn('products', out.product)) fail('Unknown product ' + out.product + '.');
  if (out.from && out.from === out.to) fail('A route must connect two different facilities.');
  if (out.receiptDate && (out.receiptDate > today() || out.receiptDate > out.expiry)) fail('Invalid batch receipt date.');
  if (out.arrival && out.expiry < out.arrival) fail('Expiry must not precede arrival.');
  if (kind === 'demand' && out.date > today()) fail('Demand must be historical, not future-dated.');
  return out;
}

function createStore(db, atomic) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS records(kind TEXT NOT NULL,id TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(kind,id));' +
    'CREATE TABLE IF NOT EXISTS audit_log(id INTEGER PRIMARY KEY AUTOINCREMENT,ts TEXT NOT NULL,actor TEXT NOT NULL,role TEXT NOT NULL,action TEXT NOT NULL,detail TEXT NOT NULL);'
  );

  const stmtGet = db.prepare('SELECT payload FROM records WHERE kind=? AND id=?');
  const stmtExists = db.prepare('SELECT 1 FROM records WHERE kind=? AND id=?');
  const stmtByKind = db.prepare('SELECT payload FROM records WHERE kind=? ORDER BY id');
  const stmtAll = db.prepare('SELECT kind,payload FROM records ORDER BY kind,id');
  const stmtPut = db.prepare('INSERT INTO records(kind,id,payload) VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET payload=excluded.payload');
  const stmtDelete = db.prepare('DELETE FROM records WHERE kind=? AND id=?');
  const stmtInsertAudit = db.prepare('INSERT INTO audit_log(ts,actor,role,action,detail) VALUES(?,?,?,?,?)');
  const stmtListAudit = db.prepare('SELECT id,ts,actor,role,action,detail FROM audit_log ORDER BY id DESC LIMIT ?');

  const exists = (kind, code) => Boolean(stmtExists.get(kind, code));

  function get(kind, id) {
    const r = stmtGet.get(kind, id);
    return r ? JSON.parse(r.payload) : null;
  }

  function listKind(kind) {
    return stmtByKind.all(kind).map(r => JSON.parse(r.payload));
  }

  function snapshot() {
    const result = Object.fromEntries([...Object.keys(kinds), 'transfers'].map(k => [k, []]));
    for (const r of stmtAll.all()) result[r.kind].push(JSON.parse(r.payload));
    return result;
  }

  function put(kind, id, record) {
    stmtPut.run(kind, id, JSON.stringify(record));
    return record;
  }

  function transaction(fn) {
    if (atomic) return atomic(fn);
    db.exec('BEGIN IMMEDIATE');
    try {
      const output = fn();
      db.exec('COMMIT');
      return output;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  function save(kind, input) {
    const record = validateAndNormalizeRecord(kind, input, exists);
    const id = keys[kind].map(k => record[k]).join('|');
    if (kind === 'batches') {
      const existing = get(kind, id);
      const reserved = listKind('transfers')
        .filter(t => t.status === 'approved' && t.from === record.facility && t.product === record.product && t.lot === record.lot)
        .reduce((n, t) => n + t.quantity, 0);
      if (record.quantity < reserved || (reserved && (existing.expiry !== record.expiry || record.stockStatus === 'quarantined'))) {
        fail('This update conflicts with approved stock reservations.', 409);
      }
    }
    return put(kind, id, record);
  }

  function importCsv(kind, text) {
    const fields = Object.hasOwn(kinds, kind) && kinds[kind];
    if (!fields) fail('Unknown CSV record type.');
    const [header, ...rows] = parseCsv(text);
    if (!header || new Set(header).size !== header.length || header.some(k => !fields.includes(k)) || !fields.every(k => header.includes(k) || optionalFields.has(k))) {
      fail('CSV columns: ' + fields.join(', ') + '.');
    }
    if (!rows.length || rows.length > 1000) fail('Upload 1 to 1,000 data rows.');

    return transaction(() => rows.map((row, i) => {
      try {
        if (row.length !== header.length) fail('Incorrect number of columns.');
        return save(kind, Object.fromEntries(header.map((key, j) => [key, row[j]])));
      } catch (e) {
        fail('CSV row ' + (i + 2) + ': ' + e.message, e.status || 400);
      }
    }));
  }

  function remove(kind, input) {
    const keyFields = Object.hasOwn(keys, kind) && keys[kind];
    if (!keyFields || !input || typeof input !== 'object' || Array.isArray(input)) fail('Unknown record type.');
    const values = keyFields.map(k => {
      const v = String(input[k] ?? '').trim();
      if (!v) fail('Missing ' + k + '.');
      return DATE_FIELDS.has(k) ? v : v.toUpperCase();
    });
    const id = values.join('|');

    return transaction(() => {
      const transfers = listKind('transfers');
      if (kind === 'batches') {
        const [facility, product, lot] = values;
        if (transfers.some(t => t.status === 'approved' && t.from === facility && t.product === product && t.lot === lot)) {
          fail('Cannot delete a batch with an active transfer reservation.', 409);
        }
      }
      if (kind === 'facilities' || kind === 'products') {
        const [code] = values;
        const field = kind === 'facilities' ? 'facility' : 'product';
        const usedInRecords = ['policies', 'batches', 'demand', 'inbound'].some(k => listKind(k).some(r => r[field] === code));
        const usedInRoutes = kind === 'facilities' && listKind('routes').some(r => r.from === code || r.to === code);
        const usedInTransfers = transfers.some(t =>
          t.status === 'approved' && (kind === 'facilities' ? t.from === code || t.to === code : t.product === code)
        );
        if (usedInRecords || usedInRoutes || usedInTransfers) {
          fail('Remove dependent records before deleting ' + (kind === 'facilities' ? 'facility ' : 'medicine ') + code + '.', 409);
        }
      }
      const info = stmtDelete.run(kind, id);
      if (!info.changes) fail('Record not found.', 404);
      return { deleted: true, id };
    });
  }

  function logAudit({ actor = 'system', role = 'system', action, detail = '' }) {
    stmtInsertAudit.run(new Date().toISOString(), String(actor), String(role), String(action), String(detail).slice(0, 500));
  }

  function listAudit(limit = 50) {
    const n = Math.max(1, Math.min(200, Math.round(Number(limit) || 50)));
    return stmtListAudit.all(n);
  }

  function exportBackup() {
    return { version: 1, exportedAt: new Date().toISOString(), records: snapshot() };
  }

  function restoreBackup(backup) {
    if (!backup || backup.version !== 1 || !backup.records || Array.isArray(backup.records) || typeof backup.records !== 'object' ||
        !Object.keys(kinds).every(kind => Array.isArray(backup.records[kind]))) {
      fail('Invalid backup payload.');
    }
    const order = ['facilities', 'products', 'policies', 'batches', 'demand', 'inbound', 'routes'];
    return transaction(() => {
      db.exec('DELETE FROM records');
      let total = 0;
      for (const k of order) {
        const rows = backup.records[k];
        if (rows === undefined) continue;
        if (!Array.isArray(rows)) fail('Invalid array for ' + k + '.');
        for (const r of rows) {
          save(k, r);
          total++;
        }
      }
      const transfers = backup.records.transfers ?? [];
      if (!Array.isArray(transfers)) fail('Invalid transfer list.');
      const reserved = new Map();
      for (const t of transfers) {
        if (!t || typeof t.id !== 'string' || !/^[a-z0-9_-]{1,80}$/i.test(t.id) ||
            exists('transfers', t.id) || !['approved', 'received', 'cancelled', 'rejected'].includes(t.status) ||
            !Number.isSafeInteger(t.quantity) || t.quantity < 1 || t.quantity > 1000000 ||
            (t.departure !== undefined && !isValidDate(t.departure)) || !isValidDate(t.expiry) || !isValidDate(t.arrival) || t.expiry < t.arrival ||
            t.from === t.to || ![t.from, t.to, t.lot, t.product].every(v => typeof v === 'string' && /^[A-Z0-9_.-]{1,40}$/.test(v))) {
          fail('Invalid transfer in backup.');
        }
        for (const field of ['transitDays', 'prevented', 'savedExpiry', 'donorMinimum', 'reserve']) {
          if (!Number.isSafeInteger(t[field])) fail('Invalid transfer calculation.');
        }
        if (t.status === 'approved') {
          const batchKey = [t.from, t.product, t.lot].join('|');
          const donor = get('batches', batchKey);
          const committed = (reserved.get(batchKey) || 0) + t.quantity;
          if (!exists('facilities', t.to) || !donor || donor.stockStatus === 'quarantined' || donor.expiry !== t.expiry || donor.quantity < committed) {
            fail('Restored reservation exceeds compatible donor inventory.');
          }
          reserved.set(batchKey, committed);
        }
        put('transfers', t.id, t);
        total++;
      }
      return { restored: total };
    });
  }

  return { db, get, put, snapshot, transaction, save, importCsv, remove, logAudit, listAudit, exportBackup, restoreBackup };
}

module.exports = { kinds, createStore, plus, today, fail, parseCsv };
