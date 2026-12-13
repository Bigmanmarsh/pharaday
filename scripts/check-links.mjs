// Every tx hash and address linked in our docs must exist on Atlantic. Free reads only.  Run: node scripts/check-links.mjs
import { readFileSync, readdirSync } from 'node:fs';
import { rpcClient, ATLANTIC } from '../packages/sdk/src/index.js';
const rpc = rpcClient(process.env.PHAROS_RPC_URL || ATLANTIC.rpcUrl);
const docs = readdirSync(new URL('..', import.meta.url)).filter((f) => f.endsWith('.md'));
const txs = new Map(), addrs = new Map();
for (const f of docs) {
  const s = readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  for (const m of s.matchAll(/pharosscan\.xyz\/tx\/(0x[0-9a-fA-F]{64})/g)) txs.set(m[1].toLowerCase(), f);
  for (const m of s.matchAll(/pharosscan\.xyz\/address\/(0x[0-9a-fA-F]{40})/g)) addrs.set(m[1].toLowerCase(), f);
}
let bad = 0;
const rcs = await Promise.all([...txs.keys()].map((h) => rpc('eth_getTransactionReceipt', [h]).catch(() => null)));
[...txs].forEach(([h, f], i) => { if (!rcs[i]) { bad++; console.log(`MISSING tx ${h} (${f})`); } });
const codes = await Promise.all([...addrs.keys()].map((a) => rpc('eth_getCode', [a, 'latest']).catch(() => null)));
const bals = await Promise.all([...addrs.keys()].map((a) => rpc('eth_getTransactionCount', [a, 'latest']).catch(() => null)));
[...addrs].forEach(([a, f], i) => { if ((codes[i] ?? '0x') === '0x' && BigInt(bals[i] ?? 0) === 0n) { bad++; console.log(`EMPTY address ${a} (${f})`); } });
console.log(`${txs.size} tx links, ${addrs.size} address links in ${docs.length} docs · ${bad ? bad + ' problems' : 'all found on-chain'}`);
process.exit(bad ? 1 : 0);
