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
