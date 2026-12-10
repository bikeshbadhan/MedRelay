'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openStore, plus } = require('../src/data');
const { createAuth } = require('../src/auth');
const { createServer } = require('../server');
const { project, analyze } = require('../src/planner');
const { loadScenario } = require('../src/scenarios');

const origin = '2026-12-05';
const identities = ['facility-admin', 'facility-inventory', 'facility-viewer'].map(role =>
  ({ role, actor: role, key: role + '-local-test-credential-12345', facilities: ['FAC-A'] }));

test('facility role and membership control cookie and bearer access on every mutation family', async () => {
  const store = openStore(':memory:');
  loadScenario(store, 'three-facility', origin);
  const auth = createAuth({ adminKey: 'network', members: JSON.stringify(identities) });
  const server = createServer(store, { auth, clock: () => origin });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = 'http://127.0.0.1:' + server.address().port + '/api/';
    for (const identity of identities) {
      const headers = { authorization: 'Bearer ' + identity.key, 'content-type': 'application/json' };
      const post = (path, body) => fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) });
      const login = await post('auth/login', { accessKey: identity.key });
      const cookie = login.headers.get('set-cookie').split(';')[0];
      const records = await (await fetch(base + 'records', { headers: { cookie } })).json();
      assert.deepEqual(records.records.facilities.map(f => f.code), ['FAC-A']);
      const plan = await (await fetch(base + 'plan', { headers })).json();
      assert.ok(plan.matrix.every(r => r.facility === 'FAC-A'));
      const row = { facility: 'FAC-A', product: 'MED-X', date: origin, quantity: 8 };
      assert.equal((await post('record', { kind: 'demand', record: row })).status, identity.role === 'facility-viewer' ? 403 : 200);
      assert.equal((await post('record/delete', { kind: 'demand', record: row })).status, identity.role === 'facility-admin' ? 200 : 403);
      for (const path of ['record', 'record/delete']) assert.equal((await post(path, { kind: 'demand', record: { ...row, facility: 'FAC-B' } })).status, 403);
      for (const path of ['transfer/approve', 'transfer/cancel', 'transfer/reject', 'transfer/receive', 'import', 'backup/restore', 'simulate/reset', 'inbound/receive']) {
        assert.equal((await post(path, {})).status, 403, path);
      }
      assert.equal((await fetch(base + 'records?workspace=simulation', { headers })).status, 403);
      assert.deepEqual((await (await fetch(base + 'audit', { headers })).json()).entries, []);
    }
  } finally { await new Promise(resolve => server.close(resolve)); store.db.close(); }
});

test('ambiguous membership credentials and malformed facility scopes fail at startup', () => {
  const [valid] = identities;
  for (const invalid of [{ ...valid, facilities: [] }, { ...valid, facilities: ['*'] }, { ...valid, actor: 'admin' },
    { ...valid, role: 'admin' }, { ...valid, key: 'short' }]) {
    assert.throws(() => createAuth({ members: JSON.stringify([invalid]) }), /identity/);
  }
  assert.throws(() => createAuth({ members: JSON.stringify([valid, valid]) }), /identity/);
});

test('independent daily stock balance across 5000 synthetic demand, receipt and expiry paths', () => {
  let state = 20261209;
  const draw = n => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) % n);
  for (let trial = 0; trial < 5000; trial++) {
    const stock = Array.from({ length: 5 }, (_, i) => ({ lot: 'L' + i, expiry: plus(origin, draw(15) - 2), quantity: draw(60) }));
    const incoming = [{ lot: 'I', arrival: plus(origin, draw(10)), expiry: plus(origin, 14), quantity: draw(70) }];
    const demand = Array.from({ length: 14 }, () => draw(3) === 0 ? draw(90) : 0);
    const result = project({ stock, incoming, f: { predict: d => demand[(Date.parse(d) - Date.parse(origin)) / 86400000] } }, origin, 14);
    const supply = [...stock, ...incoming].reduce((s, x) => s + x.quantity, 0);
    const expired = result.expired.reduce((s, x) => s + x.quantity, 0);
    const consumed = demand.reduce((s, x) => s + x, 0) - result.unmet;
    assert.equal(supply, expired + consumed + result.rows.at(-1).remaining);
    assert.ok(result.rows.every(r => r.remaining >= 0 && r.unmet >= 0 && r.unmet <= r.demand));
    assert.equal(result.firstShort, result.rows.find(r => r.unmet)?.date ?? null);
  }
});

test('single donor and deadline fixture agrees with exhaustive feasible quantity search', () => {
  for (const cap of [0, 1, 6, 21, 60]) {
    for (const days of [1, 2, 3]) {
      const facilities = ['D', 'R'].map(code => ({ code, name: code }));
      const data = { facilities, products: [{ code: 'M' }], inbound: [], transfers: [],
        policies: facilities.map(f => ({ facility: f.code, product: 'M', reserve: f.code === 'D' ? 7 : 0, leadDays: 5 })),
        demand: facilities.flatMap(f => Array.from({ length: 30 }, (_, i) => ({ facility: f.code, product: 'M', date: plus(origin, -i - 1), quantity: f.code === 'D' ? 1 : 3 }))),
        batches: facilities.map(f => ({ facility: f.code, product: 'M', lot: f.code, quantity: f.code === 'D' ? 40 : 6, expiry: plus(origin, 30) })),
        routes: [{ from: 'D', to: 'R', days, capacity: cap }] };
      const candidates = Array.from({ length: 41 }, (_, q) => q).filter(q => q <= cap && 40 - q - 14 >= 7 && q <= 42 - 6 && days <= 2);
      const optimal = Math.max(0, ...candidates);
      const plan = analyze(data, origin);
      assert.equal(plan.proposals.reduce((n, p) => n + p.quantity, 0), optimal);
    }
  }
});

test('key rotation and membership changes take effect for existing sessions', () => {
  const config = { sessionSecret: 'fixed-test-session-signing-secret-only', adminKey: 'network', members: JSON.stringify(identities) };
  const auth = createAuth(config);
  const identity = identities[0];
  const request = { headers: { cookie: 'medrelay_session=' + auth.signSession(auth.matchKey(identity.key)) } };
  const make = change => createAuth({ ...config, members: JSON.stringify([{ ...identity, ...change }]) });
  assert.deepEqual(make({ facilities: ['FAC-C'] }).authenticate(request).facilities, ['FAC-C']);
  assert.equal(make({ key: 'rotated-test-key-of-sufficient-length' }).authenticate(request), null);
  assert.equal(make({ role: 'facility-viewer' }).authenticate(request), null);
  assert.equal(createAuth({ ...config, members: '[]' }).authenticate(request), null);
  assert.throws(() => createAuth({ members: '{' }), /membership JSON/);
});

test('database failure during an inventory transaction rolls back both rows and reservation history', () => {
  const store = openStore(':memory:');
  try {
    loadScenario(store, 'three-facility', origin);
    const before = store.snapshot();
    store.db.exec("CREATE TRIGGER reject_audit BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT,'fixture write failure'); END");
    assert.throws(() => store.transaction(() => {
      const lot = before.batches[0];
      store.save('batches', { ...lot, quantity: lot.quantity + 5 });
      store.logAudit({ action: 'test-record-change' });
    }), /fixture write failure/);
    assert.deepEqual(store.snapshot(), before);
    for (const backup of [{}, { version: 1, records: [] }, { version: 1, records: {} }, { ...store.exportBackup(), version: 2 }]) {
      assert.throws(() => store.restoreBackup(backup), /Invalid backup/);
      assert.deepEqual(store.snapshot(), before);
    }
  } finally { store.db.close(); }
});

test('demo decisions support safe replay and cannot cross into operations', async () => {
  const store = openStore(':memory:');
  const auth = createAuth({ adminKey: 'network', demoKey: 'demo-fixture' });
  const server = createServer(store, { auth, clock: () => origin, sandboxSeed: 'three-facility' });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = 'http://127.0.0.1:' + server.address().port + '/api/';
    const headers = { authorization: 'Bearer demo-fixture', 'content-type': 'application/json' };
    const read = path => fetch(base + path, { headers });
    const post = (path, body, key) => fetch(base + path, { method: 'POST', headers: { ...headers, 'idempotency-key': key }, body: JSON.stringify(body) });
    assert.equal((await read('records')).status, 403);
    assert.equal((await read('backup')).status, 403);
    const plan = await (await read('plan?workspace=simulation')).json();
    const offer = plan.proposals[0];
    const path = 'transfer/approve?workspace=simulation';
    const first = await post(path, offer, 'review-1');
    assert.equal(first.status, 201);
    const original = await first.json();
    const retry = await post(path, offer, 'review-1');
    assert.equal(retry.status, 200);
    assert.deepEqual(await retry.json(), original);
    assert.equal((await post(path, plan.proposals[1], 'review-1')).status, 409);
    assert.equal((await post(path, offer, 'invalid key')).status, 400);
    const records = await (await read('records?workspace=simulation')).json();
    assert.equal(records.records.transfers.length, 1);
    assert.equal(store.snapshot().transfers.length, 0);
  } finally { await new Promise(resolve => server.close(resolve)); store.db.close(); }
});

test('safety reserve includes the 90th observation and excludes earlier lead-time windows', () => {
  const { safetyStock } = require('../src/safety-stock');
  const history = Array.from({ length: 108 }, (_, i) => ({
    date: plus(origin, -1 - i), quantity: i >= 90 ? 1000 : i >= 72 ? 5 : 0
  }));
  assert.equal(safetyStock(history, origin, { leadDays:18, reserve:3, servicePercent:95 }), 72);
  assert.equal(safetyStock(history, origin, { leadDays:18, reserve:3 }), 3);
  assert.equal(safetyStock(history, origin, { leadDays:0, reserve:3, servicePercent:95 }), 3);
});
