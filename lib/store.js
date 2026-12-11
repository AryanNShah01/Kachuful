// Storage: Upstash Redis over its REST API (works on Vercel, no dependency),
// with an in-memory fallback so local development needs zero setup.
import { randomBytes } from 'node:crypto';
import { GameError } from './engine.js';

// The Vercel Marketplace integration can add a custom prefix (e.g. MYDB_KV_REST_API_URL).
// A prefixed connection is a deliberate choice, and an uninstalled integration can leave
// stale unprefixed variables behind that cannot be removed, so prefixed names win.
const envBySuffix = (suffix) => {
  const key = Object.keys(process.env).sort().find((k) => k.endsWith(`_${suffix}`) && process.env[k]);
  return key ? process.env[key] : undefined;
};
const URL_ = envBySuffix('KV_REST_API_URL') || process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const TOKEN_ = envBySuffix('KV_REST_API_TOKEN') || process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
export const usingRedis = Boolean(URL_ && TOKEN_);
// Serverless instances don't share memory, so rooms would vanish between requests.
const misconfigured = Boolean(process.env.VERCEL) && !usingRedis;
const requireStore = () => {
  if (misconfigured) throw new GameError('Server storage is not configured: add UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN in Vercel, then redeploy.', 500);
};

const ROOM_TTL = 60 * 60 * 24; // rooms expire after 24h of inactivity
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Redis REST ----------
async function redis(args) {
  const res = await fetch(URL_, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN_}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) throw new Error(`Redis error: ${body.error || res.status}`);
  return body.result;
}

// ---------- in-memory fallback (survives hot reloads in dev) ----------
const mem = (globalThis.__kachufulMem ??= { data: new Map(), locks: new Map() });
const memGet = (k) => {
  const e = mem.data.get(k);
  if (!e) return null;
  if (e.exp && e.exp < Date.now()) { mem.data.delete(k); return null; }
  return e.val;
};

export async function getJSON(key) {
  requireStore();
  if (usingRedis) {
    const raw = await redis(['GET', key]);
    return raw ? JSON.parse(raw) : null;
  }
  const v = memGet(key);
  return v ? JSON.parse(v) : null;
}

export async function setJSON(key, obj, ttl = ROOM_TTL) {
  requireStore();
  const raw = JSON.stringify(obj);
  if (usingRedis) return void (await redis(['SET', key, raw, 'EX', ttl]));
  mem.data.set(key, { val: raw, exp: Date.now() + ttl * 1000 });
}

export async function del(key) {
  if (usingRedis) return void (await redis(['DEL', key]));
  mem.data.delete(key);
}

const UNLOCK = "if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('del',KEYS[1]) else return 0 end";

async function acquire(key) {
  const lockKey = `lock:${key}`;
  const token = randomBytes(8).toString('hex');
  const deadline = Date.now() + 4000;
  for (;;) {
    if (usingRedis) {
      if ((await redis(['SET', lockKey, token, 'NX', 'PX', 5000])) === 'OK') {
        return () => redis(['EVAL', UNLOCK, 1, lockKey, token]).catch(() => {});
      }
    } else {
      const held = mem.locks.get(lockKey);
      if (!held || held < Date.now()) {
        mem.locks.set(lockKey, Date.now() + 5000);
        return async () => { mem.locks.delete(lockKey); };
      }
    }
    if (Date.now() > deadline) throw new GameError('The table is busy, please try again.', 503);
    await sleep(25 + Math.random() * 35);
  }
}

export const roomKey = (code) => `kf:room:${code}`;
export const xferKey = (code) => `kf:xfer:${code}`;

// Short-lived read cache: players polling the same warm instance share one Redis read.
// Writes (withRoom) refresh it, so the instance that handled an action is never stale.
const READ_TTL_MS = 700;
const cache = (globalThis.__kachufulCache ??= new Map());

export async function loadRoom(code) {
  const hit = cache.get(code);
  if (hit && Date.now() - hit.t < READ_TTL_MS) return structuredClone(hit.room);
  const room = await getJSON(roomKey(code));
  if (room) cache.set(code, { t: Date.now(), room: structuredClone(room) }); else cache.delete(code);
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  return room;
}

/** Run `fn(room)` with an exclusive lock, then persist the mutated room. */
export async function withRoom(code, fn) {
  const key = roomKey(code);
  const release = await acquire(key);
  try {
    const room = await getJSON(key);
    if (!room) throw new GameError('Room not found. Check the code and try again.', 404);
    const result = await fn(room);
    if (room.closed) { await del(key); cache.delete(code); }
    else { await setJSON(key, room); cache.set(code, { t: Date.now(), room: structuredClone(room) }); }
    return result;
  } finally {
    await release();
  }
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
export function randomCode(len = 5) {
  const bytes = randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
}

export const normalizeCode = (c) => String(c ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
