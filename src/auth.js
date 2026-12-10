"use strict";
const crypto = require('node:crypto');

const ROLE_LEVEL = { demo: 3, viewer: 1, operator: 2, admin: 3 };
const { loadMembers } = require('./facility-access');
const COOKIE_NAME = 'medrelay_session';

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest();
}

function safeEqual(a, b) {
  return crypto.timingSafeEqual(sha256(a), sha256(b));
}

function parseCookies(header) {
  const out = Object.create(null);
  for (const part of String(header || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

/**
 * Creates role-based authentication and bounded login rate-limiting helpers.
 */
function createAuth(config = {}) {
  const envOpenAccess = String(process.env.MEDRELAY_OPEN_ACCESS ?? '').trim().toLowerCase() === 'true';
  const explicitOpenAccess = config.openAccess !== undefined
    ? (typeof config.openAccess === 'boolean' ? config.openAccess : String(config.openAccess).trim().toLowerCase() === 'true')
    : false;
  const resolveKey = (configVal, envName) => {
    if (explicitOpenAccess) return '';
    if (configVal !== undefined) return String(configVal).trim();
    return envOpenAccess ? '' : String(process.env[envName] ?? '').trim();
  };
  const adminKey = resolveKey(config.adminKey, 'MEDRELAY_ADMIN_KEY');
  const operatorKey = resolveKey(config.operatorKey, 'MEDRELAY_OPERATOR_KEY');
  const viewerKey = resolveKey(config.viewerKey, 'MEDRELAY_VIEWER_KEY');
  const demoKey = resolveKey(config.demoKey, 'MEDRELAY_DEMO_KEY');
  const members = loadMembers(config.members ?? process.env.MEDRELAY_MEMBERS, [adminKey, operatorKey, viewerKey, demoKey]);
  const enabled = Boolean(adminKey || operatorKey || viewerKey || demoKey || members.length);
  const secret = (config.sessionSecret ?? process.env.SESSION_SECRET ?? '').trim() ||
    crypto.randomBytes(32);

  const maxAttempts = Math.max(1, Number(config.maxLoginAttempts ?? 10));
  const windowMs = Math.max(1000, Number(config.loginWindowMs ?? 300000));
  const loginAttempts = new Map();

  function pruneExpiredAttempts(now) {
    if (loginAttempts.size <= 500) return;
    for (const [ip, entry] of loginAttempts) {
      if (now >= entry.resetAt) loginAttempts.delete(ip);
    }
  }

  function checkLoginRateLimit(clientKey, now = Date.now()) {
    const entry = loginAttempts.get(clientKey);
    if (!entry) {
      if (loginAttempts.size >= 1024) pruneExpiredAttempts(now);
      return loginAttempts.size >= 1024 ? { allowed: false, retryAfterSeconds: Math.ceil(windowMs / 1000) } : { allowed: true, retryAfterSeconds: 0 };
    }
    if (now >= entry.resetAt) {
      loginAttempts.delete(clientKey);
      return { allowed: true, retryAfterSeconds: 0 };
    }
    if (entry.count >= maxAttempts) {
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }

  function recordLoginFailure(clientKey, now = Date.now()) {
    pruneExpiredAttempts(now);
    const entry = loginAttempts.get(clientKey);
    if (!entry || now >= entry.resetAt) {
      if (loginAttempts.size >= 1024 && !loginAttempts.has(clientKey)) return;
      loginAttempts.set(clientKey, { count: 1, resetAt: now + windowMs });
      return;
    }
    entry.count += 1;
  }

  function clearLoginFailures(clientKey) {
    loginAttempts.delete(clientKey);
  }

  const identities = [
    ...[[adminKey, 'admin'], [operatorKey, 'operator'], [viewerKey, 'viewer'], [demoKey, 'demo']]
      .filter(([key]) => key).map(([key, role]) => ({ key, principal: { role, actor: role } })),
    ...members
  ];
  if (new Set(identities.map(i => i.key)).size !== identities.length) throw new Error('Duplicate access key.');
  const byActor = new Map(identities.map(identity => [identity.principal.actor, {
    principal: identity.principal,
    version: crypto.createHmac('sha256', secret).update(identity.key).digest('base64url')
  }]));

  function matchKey(candidate) {
    if (!candidate || !enabled) return null;
    return identities.find(identity => safeEqual(candidate, identity.key))?.principal ?? null;
  }

  function signSession(session, ttlSeconds = 43200) {
    const payload = Buffer.from(JSON.stringify({
      role: session.role,
      actor: session.actor,
      version: byActor.get(session.actor)?.version,
      exp: Date.now() + ttlSeconds * 1000
    })).toString('base64url');
    const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
    return payload + '.' + sig;
  }

  function verifySession(token) {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
    if (!safeEqual(sig, expected)) return null;
    try {
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      if (!Number.isFinite(data.exp) || data.exp <= Date.now()) return null;
      const current = byActor.get(data.actor);
      if (!current || current.principal.role !== data.role || current.version !== data.version) return null;
      return current.principal;
    } catch {
      return null;
    }
  }

  function authenticate(req) {
    if (!enabled) return { role: 'admin', actor: 'local-admin', authEnabled: false };
    const authHeader = req.headers.authorization || '';
    if (/^Bearer\s+/i.test(authHeader)) {
      const matched = matchKey(authHeader.replace(/^Bearer\s+/i, '').trim());
      if (matched) return { ...matched, authEnabled: true };
    }
    const cookies = parseCookies(req.headers.cookie);
    const session = verifySession(cookies[COOKIE_NAME]);
    if (session) return { ...session, authEnabled: true };
    return null;
  }

  function hasRole(session, requiredRole) {
    if (session?.facilities) return requiredRole === 'viewer';
    return Boolean(session && ROLE_LEVEL[session.role] >= ROLE_LEVEL[requiredRole]);
  }

  function cookieHeader(token, req, maxAge = 43200) {
    const isHttps = req.headers['x-forwarded-proto'] === 'https' || process.env.COOKIE_SECURE === 'true';
    return `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${isHttps ? '; Secure' : ''}`;
  }

  return {
    enabled,
    authenticate,
    matchKey,
    signSession,
    hasRole,
    cookieHeader,
    checkLoginRateLimit,
    recordLoginFailure,
    clearLoginFailures
  };
}

module.exports = { createAuth };
