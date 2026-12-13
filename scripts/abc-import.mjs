// Copies PRIVATE_KEY_A/B/C from a given env file into C:\hack10\.secrets\accounts.env
// and prints only the derived addresses + on-chain state. Never prints keys.
import fs from 'node:fs';
import { ethers } from 'ethers';
const src = process.argv[2];
const dst = 'C:/hack10/.secrets/accounts.env';
const read = f => Object.fromEntries(fs.readFileSync(f, 'utf8').split(/\r?\n/)
  .filter(l => /^\w+=/.test(l)).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const s = read(src);
let out = fs.readFileSync(dst, 'utf8');
for (const k of ['PRIVATE_KEY_A', 'PRIVATE_KEY_B', 'PRIVATE_KEY_C']) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(s[k] || '')) throw new Error(k + ' missing/bad');
  out = out.replace(new RegExp('^' + k + '=.*$', 'm'), k + '=' + s[k]);
}
fs.writeFileSync(dst, out);
const p = new ethers.JsonRpcProvider('https://atlantic.dplabs-internal.com');
for (const k of ['A', 'B', 'C']) {
  const w = new ethers.Wallet(s['PRIVATE_KEY_' + k]);
  const [bal, nonce] = await Promise.all([p.getBalance(w.address), p.getTransactionCount(w.address)]);
  console.log(k, w.address, 'balance', ethers.formatEther(bal), 'PROS', 'nonce', nonce);
}
