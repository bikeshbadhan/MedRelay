'use strict';

const FACILITY_ROLES = ['facility-admin', 'facility-inventory', 'facility-viewer'];

function loadMembers(raw, networkKeys) {
  let rows;
  try { rows = JSON.parse(raw || '[]'); } catch { throw new Error('Invalid facility membership JSON.'); }
  if (!Array.isArray(rows) || rows.length > 256) throw new Error('Invalid facility membership configuration.');
  const actors = new Set(['admin', 'operator', 'viewer', 'demo', 'local-admin']);
  const keys = new Set(networkKeys.filter(Boolean));
  return rows.map(member => {
    if (!member || !FACILITY_ROLES.includes(member.role) ||
        typeof member.actor !== 'string' || !/^[A-Za-z0-9_.-]{1,64}$/.test(member.actor) || actors.has(member.actor) ||
        typeof member.key !== 'string' || member.key.trim() !== member.key || member.key.length < 24 ||
        keys.has(member.key) || !Array.isArray(member.facilities) || !member.facilities.length ||
        !member.facilities.every(code => typeof code === 'string' && /^[A-Z0-9_.-]{1,40}$/.test(code))) {
      throw new Error('Invalid or duplicate facility identity.');
    }
    actors.add(member.actor);
    keys.add(member.key);
    return { key: member.key, principal: { role: member.role, actor: member.actor, facilities: [...new Set(member.facilities)] } };
  });
}

function canWriteRecord(session, kind, record, deleting) {
  if (!session.facilities.includes(record?.facility)) return false;
  if (session.role === 'facility-admin') return ['batches', 'demand', 'policies'].includes(kind);
  return !deleting && session.role === 'facility-inventory' && ['batches', 'demand'].includes(kind);
}

function visibleSnapshot(snapshot, session) {
  if (!session.facilities) return snapshot;
  const allowed = new Set(session.facilities);
  const scoped = { products: snapshot.products, facilities: snapshot.facilities.filter(f => allowed.has(f.code)) };
  for (const kind of ['batches', 'demand', 'policies', 'inbound']) scoped[kind] = snapshot[kind].filter(r => allowed.has(r.facility));
  scoped.routes = snapshot.routes.filter(r => allowed.has(r.from) && allowed.has(r.to));
  scoped.transfers = snapshot.transfers.filter(r => allowed.has(r.from) || allowed.has(r.to));
  return scoped;
}

module.exports = { loadMembers, canWriteRecord, visibleSnapshot };
