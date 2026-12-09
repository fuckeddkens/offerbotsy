import { getStore } from '@netlify/blobs';

function store() {
  return getStore({ name: 'aquaoffer', consistency: 'strong' });
}

async function readJson(key, fallback) {
  const s = store();
  const val = await s.get(key, { type: 'json' });
  return val == null ? fallback : val;
}

async function writeJson(key, value) {
  const s = store();
  await s.setJSON(key, value);
}

// Collections are stored as objects keyed by primary key.
export async function getOffers() { return readJson('offers', {}); }
export async function saveOffers(v) { return writeJson('offers', v); }
export async function getOfferCodes() { return readJson('offer_codes', {}); }
export async function saveOfferCodes(v) { return writeJson('offer_codes', v); }
export async function getActivationCodes() { return readJson('activation_codes', {}); }
export async function saveActivationCodes(v) { return writeJson('activation_codes', v); }
export async function getLicenses() { return readJson('licenses', {}); }
export async function saveLicenses(v) { return writeJson('licenses', v); }
export async function getOrders() { return readJson('purchase_orders', {}); }
export async function saveOrders(v) { return writeJson('purchase_orders', v); }

export function nowIso() {
  return new Date().toISOString();
}

export function uid(len = 12) {
  const chars = 'abcdef0123456789';
  let out = '';
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  for (let i = 0; i < len; i++) out += chars[bytes[i] % chars.length];
  return out;
}

export function tokenHex(bytes = 5) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(b).map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase();
}

export function tokenUrlSafe(bytes = 6) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  // base64url-ish manual to keep it simple/alphanumeric
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (const x of b) out += alphabet[x % alphabet.length];
  return out;
}
