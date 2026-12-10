'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { openStore, parseCsv } = require('../src/data');
const { loadScenario } = require('../src/scenarios');
const { analyze } = require('../src/planner');
const { answerQuestion } = require('../src/copilot');
const { createAuth } = require('../src/auth');
const { visibleSnapshot } = require('../src/facility-access');
const origin = '2026-12-05';
const entry = path.resolve(__dirname, '../server.js');

for (const signal of ['SIGINT', 'SIGTERM']) {
  test('CLI opens persistent storage and releases it on ' + signal, {timeout:10000}, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(),'medrelay-cli-'));
    const database = path.join(dir,'inventory.sqlite');
    const child = spawn(process.execPath,[entry], { env:{ ...process.env, HOST:'127.0.0.1', PORT:'0', MEDRELAY_DB:database, NODE_ENV:'development', MEDRELAY_AUTO_SEED:'three-facility' }, stdio:['ignore','pipe','pipe'] });
    try {
      const exit = once(child,'exit');
      const [message] = await Promise.race([once(child.stdout,'data'),exit.then(() => {throw Error('Server exited before startup');})]);
      assert.match(message.toString(),/MedRelay listening/);
      child.kill(signal);
      assert.deepEqual(await exit,[0,null]);
      const store = openStore(database);
      try { assert.deepEqual(store.snapshot().batches,[]); } finally { store.db.close(); }
    } finally { if (child.exitCode === null) child.kill(); fs.rmSync(dir,{recursive:true,force:true}); }
  });
}

test('production refuses explicit open access before creating a database', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'medrelay-prod-'));
  try {
    const file = path.join(dir,'unused.sqlite');
    const result = spawnSync(process.execPath,[entry],{env:{...process.env,NODE_ENV:'production',MEDRELAY_OPEN_ACCESS:'true',MEDRELAY_DB:file},encoding:'utf8'});
    assert.equal(result.status,1);
    assert.match(result.stderr,/loopback/);
    assert.equal(fs.existsSync(file),false);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test('CSV parser preserves quoted values and rejects malformed quoting and schemas atomically', () => {
  assert.deepEqual(parseCsv('\ufeffname,code\r\n"Clinic ""West""",A\r\n'),[['name','code'],['Clinic "West"','A']]);
  const store = openStore(':memory:');
  try {
    for (const csv of ['code,name\nA,"unfinished','code,name\nA,"west"x','code,name\nA,we"st','code,code\nA,B','name\nWest','code,name\n','code,name\nA,West\nB']) {
      assert.throws(() => store.importCsv('facilities',csv));
      assert.deepEqual(store.snapshot().facilities,[]);
    }
    assert.throws(() => store.importCsv('unknown','code,name'), /Unknown CSV/);
    assert.throws(() => loadScenario(store,'unavailable',origin), /Unknown scenario/);
  } finally { store.db.close(); }
});

test('validated data cannot replace valid inventory with invalid values or referenced identifiers', () => {
  const s = openStore(':memory:');
  try {
    loadScenario(s,'three-facility',origin);
    const initial = s.snapshot();
    const lot = initial.batches[0];
    for (const invalid of [null, [], {...lot, foo:1}, {...lot, quantity:-1}, {...lot, quantity:1.5}, {...lot, quantity:1000001},
      {...lot, facility:'MISSING'}, {...lot, product:'MISSING'}, {...lot, expiry:'2026-02-30'}, {...lot, stockStatus:'unknown'},
      {...lot, lot:''}, {...lot, lot:'A|B'}, {...lot, lot:'X'.repeat(121)}]) assert.throws(() => s.save('batches',invalid));
    for (const coordinate of [{latitude:91},{longitude:-181},{latitude:'NaN'}]) assert.throws(() => s.save('facilities',{...initial.facilities[0],...coordinate}),/coordinate/);
    assert.throws(() => s.remove('batches',{}),/Missing/);
    assert.throws(() => s.remove('facilities',{code:'NOPE'}),/not found/);
    assert.throws(() => s.remove('products',initial.products[0]),/dependent/);
    assert.deepEqual(s.snapshot(),initial);
    s.save('facilities',{code:'N',name:'North',latitude:90,longitude:-180});
    assert.equal(s.get('facilities','N').longitude,-180);
  } finally { s.db.close(); }
});

test('valid reservations survive restore and inconsistent backup rows roll back', () => {
  const s = openStore(':memory:');
  try {
    loadScenario(s,'three-facility',origin);
    const offer = analyze(s.snapshot(),origin).proposals[0];
    const t = {...offer,id:'reservation',status:'approved'};
    s.put('transfers',t.id,t);
    const backup = s.exportBackup();
    s.restoreBackup(backup);
    assert.deepEqual(s.snapshot(),backup.records);
    const lot = s.get('batches',[t.from,t.product,t.lot].join('|'));
    assert.throws(() => s.remove('batches',lot),/reservation/);
    assert.throws(() => s.save('batches',{...lot, quantity:t.quantity-1}),/reservations/);
    for (const transfers of [false,[null],[t,t],[{...t,quantity:0}],[{...t,id:'?' }],[{...t,prevented:null}],[{...t,status:'pending'}],[{...t,to:t.from}]]) {
      assert.throws(() => s.restoreBackup({...backup,records:{...backup.records,transfers}}));
      assert.deepEqual(s.snapshot(),backup.records);
    }
  } finally { s.db.close(); }
});

test('scoped routes and transfers include authorized endpoints only', () => {
  const snapshot = { products:[],facilities:['A','B','C'].map(code => ({code})), batches:[], demand:[], policies:[], inbound:[],
    routes:[{from:'A',to:'B'},{from:'B',to:'C'}],transfers:[{from:'A',to:'C'},{from:'C',to:'B'},{from:'C',to:'D'}] };
  const scoped = visibleSnapshot(snapshot,{facilities:['A','B']});
  assert.deepEqual(scoped.routes,[snapshot.routes[0]]);
  assert.deepEqual(scoped.transfers,snapshot.transfers.slice(0,2));
});

test('malformed sessions, expired credentials and rate limit reset are handled explicitly', () => {
  const auth = createAuth({viewerKey:'read-only',sessionSecret:'test-only',maxLoginAttempts:1,loginWindowMs:1000});
  for (const cookie of ['bad;medrelay_session=%GG','medrelay_session=one.two.three','medrelay_session=untrusted.signature','medrelay_session='+auth.signSession(auth.matchKey('read-only'),-1)]) {
    assert.equal(auth.authenticate({headers:{cookie,authorization:'Basic test'}}),null);
  }
  auth.recordLoginFailure('client',1000);
  assert.equal(auth.checkLoginRateLimit('client',1999).allowed,false);
  assert.equal(auth.checkLoginRateLimit('client',2000).allowed,true);
  assert.equal(auth.checkLoginRateLimit('client',2001).retryAfterSeconds,0);
});

test('facility-specific answers distinguish surplus proposals from missing history', () => {
  const s = openStore(':memory:');
  try {
    loadScenario(s,'three-facility',origin);
    s.save('facilities',{code:'EMPTY',name:'Empty Clinic'});
    const snap = s.snapshot(), plan = analyze(snap,origin);
    const p = plan.proposals.find(t => !plan.alerts.some(a => a.facility === t.from && a.product === t.product));
    const response = answerQuestion(p.from+' '+p.product,snap,plan);
    assert.ok(response.answer.includes('Proposed transfer: '+p.quantity+' units'));
    assert.ok(response.citations.includes('Transfer:'+p.from+'->'+p.to+'/'+p.lot));
    assert.match(answerQuestion('Empty Clinic',snap,plan).answer,/No active alerts/);
    assert.deepEqual(answerQuestion('',snap,plan).citations,[]);
    snap.demand = snap.demand.filter(r => r.facility !== p.from || r.product !== p.product);
    const sparse = analyze(snap,origin);
    assert.ok(sparse.unforecast.some(r => r.facility === p.from && r.product === p.product));
    assert.ok(!sparse.proposals.some(t => t.from === p.from && t.product === p.product));
  } finally {s.db.close();}
});

test('HTTP lifecycle rejects forbidden hosts, malformed bodies and unsupported methods', async () => {
  const { createServer } = require('../server');
  const store = openStore(':memory:');
  const server = createServer(store, {auth:createAuth({openAccess:true})});
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const url = 'http://127.0.0.1:' + server.address().port;
  const previous = process.env.ALLOWED_HOSTS;
  try {
    process.env.ALLOWED_HOSTS = 'example.invalid';
    assert.equal((await fetch(url+'/api/records')).status,403);
    process.env.ALLOWED_HOSTS = '127.0.0.1:'+server.address().port;
    const status = await (await fetch(url+'/api/auth/status')).json();
    assert.equal(status.actor,'local-admin');
    const post = (path,body) => fetch(url+path,{method:'POST',headers:{'content-type':'application/json'},body});
    const login = await (await post('/api/auth/login','{}')).json();
    assert.equal(login.authEnabled,false);
    const logout = await post('/api/auth/logout','{}');
    assert.match(logout.headers.get('set-cookie'),/Max-Age=0/);
    assert.equal((await fetch(url+'/api/records',{method:'PATCH'})).status,404);
    for (const body of ['', 'null','true','[]']) assert.equal((await post('/api/record',body)).status,400);
    assert.equal((await post('/api/record',JSON.stringify({field:'x'.repeat(1250001)}))).status,413);
    assert.equal(store.snapshot().batches.length,0);
    const asset = await fetch(url+'/style.css');
    assert.equal(asset.status,200);
    assert.match(asset.headers.get('content-type'),/text\/css/);
    assert.equal(asset.headers.get('x-content-type-options'),'nosniff');
  } finally {
    if (previous === undefined) delete process.env.ALLOWED_HOSTS; else process.env.ALLOWED_HOSTS=previous;
    await new Promise(resolve => server.close(resolve)); store.db.close();
  }
});

test('cancelled and expired movements preserve donor inventory and rollback audit rows', async () => {
  const {createServer} = require('../server');
  let date = origin;
  const store = openStore(':memory:');
  loadScenario(store,'three-facility',origin);
  const server = createServer(store,{auth:createAuth({openAccess:true}),clock:()=>date});
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const base = 'http://127.0.0.1:'+server.address().port+'/api/transfer/';
  const post = (action,body) => fetch(base+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  try {
    const before = store.snapshot();
    const offer = analyze(before,origin).proposals[0];
    const approved = await (await post('approve',offer)).json();
    date = require('../src/dates').plus(offer.expiry,1);
    assert.equal((await post('receive',{id:approved.id})).status,409);
    assert.equal(store.listAudit().length,1);
    assert.equal((await post('cancel',{id:approved.id})).status,200);
    assert.equal((await post('cancel',{id:approved.id})).status,409);
    assert.deepEqual(store.snapshot().batches,before.batches);
    assert.equal(store.get('transfers',approved.id).status,'cancelled');
    assert.equal(store.listAudit().length,2);
  } finally { await new Promise(resolve => server.close(resolve)); store.db.close(); }
});

test('rate limiter bounds active client state and admits new clients when the window expires', () => {
  const auth = createAuth({viewerKey:'v',loginWindowMs:1000,maxLoginAttempts:1});
  for (let i=0;i<1024;i++) auth.recordLoginFailure(String(i),100);
  assert.equal(auth.checkLoginRateLimit('new',1099).allowed,false);
  auth.recordLoginFailure('overflow',1099);
  assert.equal(auth.checkLoginRateLimit('overflow',1100).allowed,true);
  assert.equal(auth.checkLoginRateLimit('0',1100).allowed,true);
});

test('planner rejects missing donor policy, a conflicting destination lot, and a declined departure', () => {
  const s = openStore(':memory:');
  try {
    loadScenario(s,'three-facility',origin);
    const original = s.snapshot();
    const p = analyze(original,origin).proposals[0];
    const policyGap = structuredClone(original);
    policyGap.policies = policyGap.policies.filter(r => r.facility !== p.from || r.product !== p.product);
    const alert = analyze(policyGap,origin).alerts.find(a => a.facility === p.to && a.product === p.product);
    assert.match(alert.evaluatedDonors.find(d => d.facility === p.from).reason,/No safety reserve/);
    for (const reason of ['rejected','conflict']) {
      const data = structuredClone(original);
      if (reason === 'rejected') data.transfers.push({...p,id:'declined',status:'rejected'});
      else data.inbound.push({ref:'conflicting',facility:p.to,product:p.product,lot:p.lot,quantity:1,arrival:p.arrival,expiry:require('../src/dates').plus(p.expiry,1)});
      const revised = analyze(data,origin);
      assert.equal(revised.proposals.some(t => t.from === p.from && t.to === p.to && t.product === p.product && t.lot === p.lot),false);
    }
    s.put('transfers','test',{...p,id:'test',status:'approved'});
    s.save('facilities',{code:'EXTRA',name:'Unused clinic'});
    assert.equal(s.remove('facilities',{code:'EXTRA'}).deleted,true);
    assert.equal(s.get('transfers','test').status,'approved');
  } finally {s.db.close();}
});

test('calendar metadata stays accurate after a cache turnover and across leap day', () => {
  const { getDateMeta } = require('../src/demand-model');
  const { plus } = require('../src/dates');
  for (let offset=0;offset<4100;offset++) {
    const day = plus('2020-02-29',offset);
    assert.equal(getDateMeta(day).weekday,(6+offset)%7);
  }
  assert.equal(getDateMeta('2020-02-29').weekday,6);
});

test('forecast freshness, inclusive history window, rounding and observed trend use historical dates', () => {
  const { forecast } = require('../src/forecast');
  const { plus } = require('../src/dates');
  const row = (ago,quantity) => ({date:plus(origin,-ago),quantity});
  const recent = [row(14,2),row(2,3),row(1,5)];
  assert.equal(forecast([row(15,2),...recent.slice(1)],origin),null);
  const f = forecast([row(91,1000),row(90,6),...recent,row(0,2000)],origin);
  assert.equal(f.observations,4);
  assert.equal(f.predict(origin),4);
  assert.equal(f.models,null);
  const trend = forecast(Array.from({length:21},(_,i)=>row(i+1,i<7?6:4)),origin);
  assert.equal(trend.trendPct,50);
  assert.equal(trend.predict(origin),6);
  const weekly = forecast(Array.from({length:70},(_,i)=>row(i+1,(i+1)%7===0?7:0)),origin,{useTrained:false});
  assert.equal(weekly.models.weekdayMAE,0);
  assert.equal(weekly.models.movingAverageMAE,12/7);
  assert.equal(weekly.models.trainedMAE,null);
  assert.equal(weekly.predict(origin),7);
});

test('permission matrix denies absent facilities and restricts policy deletion to facility admins', () => {
  const { canWriteRecord, loadMembers } = require('../src/facility-access');
  const member = {actor:'staff',role:'facility-inventory',key:'local-test-credential-abcdefghijkl',facilities:['A','A']};
  assert.deepEqual(loadMembers(JSON.stringify([member]),[])[0].principal.facilities,['A']);
  for (const invalid of [null, [], {...member,actor:' '}, {...member,key:member.key+' '}, {...member,facilities:[1]}]) assert.throws(()=>loadMembers(JSON.stringify([invalid]),[]));
  assert.throws(()=>loadMembers('{}',[]),/configuration/);
  assert.throws(()=>loadMembers(JSON.stringify([member]),[member.key]),/identity/);
  for (const role of ['facility-admin','facility-inventory','facility-viewer']) {
    for (const kind of ['policies','demand','batches','facilities','routes','products','inbound']) {
      for (const deleting of [true,false]) {
        const principal = {role,facilities:['A']};
        const expected = role==='facility-admin' ? ['policies','demand','batches'].includes(kind) : role==='facility-inventory' && !deleting && ['demand','batches'].includes(kind);
        assert.equal(canWriteRecord(principal,kind,{facility:'A'},deleting),expected);
        assert.equal(canWriteRecord(principal,kind,undefined,deleting),false);
      }
    }
  }
});

test('equally effective donors resolve a cost tie by transit time and respect recipient expiry', () => {
  const {plus} = require('../src/dates');
  const facilities = ['R','LONG','FAST'].map(code=>({code,name:code}));
  const data = {facilities,products:[{code:'M',name:'Medicine'}],transfers:[], inbound:[{ref:'held',facility:'R',product:'M',lot:'NEW',expiry:plus(origin,21),arrival:plus(origin,1),quantity:2}],
    policies: facilities.map(f=>({facility:f.code,product:'M',reserve:0,leadDays:5})),
    batches: facilities.map(f=>({facility:f.code,product:'M',lot:f.code,expiry:f.code==='R'?origin:plus(origin,30),quantity:f.code==='R'?8:20})),
    demand:facilities.flatMap(f=>Array.from({length:30},(_,i)=>({facility:f.code,product:'M',date:plus(origin,-1-i),quantity:f.code==='R'?1:0}))),
    routes:[{from:'LONG',to:'R',days:2,costPerUnitCents:2},{from:'FAST',to:'R',days:1,costPerUnitCents:2}]};
  const equal = analyze(data,origin);
  const [offer] = equal.proposals;
  assert.equal(offer.from,'FAST');
  assert.equal(offer.quantity,11);
  assert.equal(equal.expiry.find(e=>e.facility==='R').projectedWaste,7);
  data.routes[0].costPerUnitCents=1;
  const [cheaper] = analyze(data,origin).proposals;
  assert.equal(cheaper.from,'LONG');
  assert.equal(cheaper.simulatedCostCents,11);
  data.demand = data.demand.filter(r=>r.facility!=='FAST');
  const preview = analyze(data,plus(origin,1),14,null,{asOf:origin});
  assert.ok(preview.unforecast.some(r=>r.facility==='FAST'));
  assert.ok(preview.proposals.every(r=>r.from!=='FAST'));
});

test('weekday holdout uses recent average for a weekday without two prior observations', () => {
  const {plus} = require('../src/dates');
  const {forecast} = require('../src/forecast');
  const rows = Array.from({length:42},(_,i)=>({date:plus(origin,i-42),quantity:4}))
    .filter(r=>new Date(r.date).getUTCDay()!==0 || r.date>=plus(origin,-7));
  const model = forecast(rows,origin);
  assert.equal(model.models.weekdayMAE,0);
  assert.equal(model.predict(plus(origin,1)),4);
});

test('received stock is rolled back when destination lot identity has changed since approval', async () => {
  const {createServer} = require('../server');
  const s = openStore(':memory:');
  loadScenario(s,'three-facility',origin);
  const p = analyze(s.snapshot(),origin).proposals[0];
  const server = createServer(s,{auth:createAuth({openAccess:true}),clock:()=>origin});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const post = (op,body)=>fetch('http://127.0.0.1:'+server.address().port+'/api/transfer/'+op,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  try {
    const t = await (await post('approve',p)).json();
    s.save('batches',{facility:p.to,product:p.product,lot:p.lot,expiry:require('../src/dates').plus(p.expiry,1),quantity:1});
    const before=s.snapshot();
    assert.equal((await post('receive',{id:t.id})).status,409);
    assert.deepEqual(s.snapshot(),before);
    assert.equal(s.listAudit().length,1);
    // Legacy data with a missing donor must also reject receipt without moving the destination.
    s.db.prepare("DELETE FROM records WHERE kind='batches' AND id=?").run([p.from,p.product,p.lot].join('|'));
    const legacy=s.snapshot();
    assert.equal((await post('receive',{id:t.id})).status,409);
    assert.deepEqual(s.snapshot(),legacy);
  } finally {await new Promise(resolve=>server.close(resolve));s.db.close();}
});

test('CLI shutdown deadline terminates an unfinished request and releases the database', { timeout:15000 }, async () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'medrelay-drain-'));
  const file=path.join(dir,'inventory.sqlite');
  const child=spawn(process.execPath,[entry],{env:{...process.env,HOST:'127.0.0.1',PORT:'0',NODE_ENV:'development',MEDRELAY_DB:file},stdio:['ignore','pipe','pipe']});
  let request;
  try {
    const exited=once(child,'exit');
    const [ready]=await Promise.race([once(child.stdout,'data'),exited.then(()=>{throw Error('CLI failed to start');})]);
    const base=ready.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0];
    assert.equal((await fetch(base+'/healthz')).status,200);
    // Keep a local upload open across shutdown to exercise the documented drain deadline.
    request=require('node:http').request(base+'/api/record',{method:'POST',headers:{'content-type':'application/json',Expect:'100-continue'}});
    request.on('error',()=>{ /* The CLI closing this active socket is the expected outcome. */ });
    const accepted=once(request,'continue');
    request.flushHeaders();
    await accepted;
    child.kill('SIGTERM');
    assert.deepEqual(await exited,[1,null]);
    const store=openStore(file);
    try { assert.deepEqual(store.snapshot().batches,[]); } finally { store.db.close(); }
  } finally {request?.destroy(); if(child.exitCode===null) child.kill(); fs.rmSync(dir,{recursive:true,force:true});}
});

test('unexpected database errors stay out of API responses', async () => {
  const {createServer} = require('../server');
  const store=openStore(':memory:');
  const server=createServer(store,{auth:createAuth({openAccess:true})});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try {
    store.db.exec("CREATE TRIGGER reject_write BEFORE INSERT ON records BEGIN SELECT RAISE(ABORT,'internal diagnostic'); END");
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/record',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({kind:'facilities',record:{code:'A',name:'Clinic'}})});
    assert.equal(response.status,500);
    assert.deepEqual(await response.json(),{error:'Unexpected server error.'});
    assert.deepEqual(store.snapshot().facilities,[]);
    assert.deepEqual(store.listAudit(),[]);
  } finally {await new Promise(resolve=>server.close(resolve));store.db.close();}
});
