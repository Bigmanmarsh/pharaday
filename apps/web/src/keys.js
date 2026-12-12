// Keys made and kept in this browser. The PIN encrypts the key (scrypt keystore) in localStorage.
// Honest limit: a short PIN only slows down someone who already has this device. Test money only.
import { Wallet, encryptKeystoreJson } from 'ethers';

const K = (role) => `pharaday.key.${role}`;
const session = {};

export const hasKey = (role) => Boolean(localStorage.getItem(K(role)));
export const keyAddress = (role) => {
  try { return '0x' + JSON.parse(localStorage.getItem(K(role))).address.replace(/^0x/, ''); } catch { return null; }
};
export const unlocked = (role) => session[role] || null;

export async function createKey(role, pin, onProgress) {
  const w = Wallet.createRandom();
  // N = 2^13 keeps unlocking fast on cheap phones (test money only).
  const json = await encryptKeystoreJson({ address: w.address, privateKey: w.privateKey }, pin, { scrypt: { N: 1 << 13 }, progressCallback: onProgress });
  localStorage.setItem(K(role), json);
  session[role] = new Wallet(w.privateKey);
  return session[role];
}

export async function unlock(role, pin, onProgress) {
  const w = await Wallet.fromEncryptedJson(localStorage.getItem(K(role)), pin, onProgress);
  session[role] = new Wallet(w.privateKey);
  return session[role];
}

export function forget(role) {
  localStorage.removeItem(K(role));
  delete session[role];
}

// Small JSON store for the payer's invites and space id.
export const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem('pharaday.' + k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem('pharaday.' + k, JSON.stringify(v)),
};

// ---------------------------------------------------------------- backup code (copy / paste)
// PHARADAY1.<base64url(json)>: { role, address, key: scrypt keystore (stronger N for backups),
//   data: AES-GCM(sha256(privateKey)) of this account's local records (space, invite links, nicknames) }.
// The key and the records can only be opened with the PIN. A short PIN slows a thief down, it does not stop one:
// keep the code private. Test money only.
const B64 = { enc: (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  dec: (s) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/')))) };
const bytesToB64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b)));
const b64ToBytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function aesKey(privateKey) {
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('pharaday-backup:' + privateKey));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
const localRecords = (address) => {
  const out = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k.startsWith('pharaday.') && !k.startsWith('pharaday.key.') && k.toLowerCase().includes(address.toLowerCase())) out[k] = localStorage.getItem(k);
  }
  return out;
};

export async function makeBackup(role, pin, onProgress) {
  const w = await Wallet.fromEncryptedJson(localStorage.getItem(K(role)), pin);
  const key = await encryptKeystoreJson({ address: w.address, privateKey: w.privateKey }, pin, { scrypt: { N: 1 << 16 }, progressCallback: onProgress });
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(w.privateKey), new TextEncoder().encode(JSON.stringify(localRecords(w.address))));
  return 'PHARADAY1.' + B64.enc(JSON.stringify({ role, address: w.address, key, data: { iv: bytesToB64(iv), ct: bytesToB64(ct) } }));
}

export function readBackup(code) {
  const m = String(code).trim().match(/^PHARADAY1\.([A-Za-z0-9_-]+)$/);
  if (!m) throw new Error('That is not a Pharaday backup code. It starts with PHARADAY1.');
  const b = JSON.parse(B64.dec(m[1]));
  if (!['member', 'payer'].includes(b.role) || !b.key) throw new Error('This backup code is damaged.');
  return b; // { role, address, key, data }
}

/** Restore onto this device. Replaces any account of the same role here (the caller warns first). */
export async function restoreBackup(code, pin, onProgress) {
  const b = readBackup(code);
  let w;
  try { w = await Wallet.fromEncryptedJson(b.key, pin, onProgress); } catch { throw new Error('Wrong PIN for this backup.'); }
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBytes(b.data.iv) }, await aesKey(w.privateKey), b64ToBytes(b.data.ct));
    for (const [k, v] of Object.entries(JSON.parse(new TextDecoder().decode(plain)))) localStorage.setItem(k, v);
  } catch { /* records are optional */ }
  const json = await encryptKeystoreJson({ address: w.address, privateKey: w.privateKey }, pin, { scrypt: { N: 1 << 13 } });
  localStorage.setItem(K(b.role), json);
  session[b.role] = new Wallet(w.privateKey);
  return { role: b.role, wallet: session[b.role] };
}

/** The raw private key, after re-checking the PIN. Whoever has it owns the account. */
export async function revealKey(role, pin) {
  return (await Wallet.fromEncryptedJson(localStorage.getItem(K(role)), pin)).privateKey;
}

/** Use a private key from elsewhere (e.g. one shown earlier) as this device's account for a role. */
export async function importKey(role, privateKey, pin) {
  const w = new Wallet(privateKey.trim());
  localStorage.setItem(K(role), await encryptKeystoreJson({ address: w.address, privateKey: w.privateKey }, pin, { scrypt: { N: 1 << 13 } }));
  session[role] = new Wallet(w.privateKey);
  return w;
}
