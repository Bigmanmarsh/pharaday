// Public usage stats, rebuilt from the chain only (anyone can re-run this; no keys).
// Scans Pharaday's events incrementally (Atlantic allows <1000-block log ranges), records who paid
// gas for each tx, and counts real people: team addresses and team spaces (evidence/team.json) excluded.
// Output: evidence/stats.json  (the app's Stats page reads it).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { Interface, getAddress } from 'ethers';
import { rpcClient, ATLANTIC } from '../packages/sdk/src/index.js';

const dep = JSON.parse(readFileSync(new URL('../deployments/atlantic-688689.json', import.meta.url), 'utf8'));
const team = JSON.parse(readFileSync(new URL('../evidence/team.json', import.meta.url), 'utf8'));
const OUT = new URL('../evidence/stats.json', import.meta.url);
const rpc = rpcClient(process.env.PHAROS_RPC_URL || ATLANTIC.rpcUrl);
const app = new Interface([
  'event SpaceCreated(uint256 indexed space, address indexed admin)',
  'event Joined(uint256 indexed space, address indexed member, address inviteKey)',
  'event Sent(address indexed from, address indexed to, uint256 amount, uint32 sendsLeft)',
  'event SendRefused(address indexed from, address indexed to, uint256 amount, uint8 reason)',
  'event Payday(uint256 indexed space, uint32 period, uint256 people, uint256 total)',
  'event Sponsored(address indexed member, uint64 nonce, bytes4 indexed fn, uint256 reservedWei)',
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'event Note(address indexed from, uint256 indexed space, uint8 role, uint8 rating, uint8 kind, string text)',
]);
const WATCH = [dep.Pharaday.address, dep.TestDollar.address, ...(dep.Feedback ? [dep.Feedback.address] : [])];
const SPONSORS = { [ATLANTIC.faucetSponsor.toLowerCase()]: 'FaucetSponsor', [ATLANTIC.targetedSponsor.toLowerCase()]: 'TargetedSponsor', [dep.Pharaday.address.toLowerCase()]: 'Pharaday gas pool' };

const db = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : { cursor: dep.Pharaday.block - 1, events: [], txs: {} };
const head = BigInt(await rpc('eth_blockNumber')) - 2n;
const hex = (n) => '0x' + BigInt(n).toString(16);
let scanned = 0;
for (let a = BigInt(db.cursor) + 1n; a <= head; a += 900n) {
  const b = a + 899n < head ? a + 899n : head;
  const logs = await rpc('eth_getLogs', [{ address: WATCH, fromBlock: hex(a), toBlock: hex(b) }]);
  for (const l of logs) {
    let e;
    try { e = app.parseLog(l); } catch { continue; }
    if (!e) continue;
    const ev = { type: e.name, contract: l.address.toLowerCase(), block: Number(BigInt(l.blockNumber)), tx: l.transactionHash, logIndex: Number(BigInt(l.logIndex)) };
    if (db.events.some((x) => x.tx === ev.tx && x.logIndex === ev.logIndex)) continue;
    for (const [k, v] of Object.entries(e.args.toObject())) ev[k] = typeof v === 'bigint' ? v.toString() : v;
    db.events.push(ev);
    if (!db.txs[l.transactionHash]) {
      const [tx, rc, blk] = [await rpc('eth_getTransactionByHash', [l.transactionHash]), await rpc('eth_getTransactionReceipt', [l.transactionHash]), await rpc('eth_getBlockByNumber', [l.blockNumber, false])];
      db.txs[l.transactionHash] = {
        from: getAddress(tx.from), type: tx.type, payer: tx.payer ? getAddress(tx.payer) : null,
        sponsor: tx.payer ? SPONSORS[tx.payer.toLowerCase()] || 'other' : 'self-paid',
        status: Number(BigInt(rc.status)), gasUsed: Number(BigInt(rc.gasUsed)), gasPrice: BigInt(rc.effectiveGasPrice ?? 0).toString(), block: ev.block, time: Number(BigInt(blk.timestamp)),
      };
    }
  }
  db.cursor = Number(b);
  scanned++;
}

// ---- summary (team excluded)
const teamAddr = new Set(team.addresses.map((x) => x.toLowerCase()));
const teamSpaces = new Set(team.spaces.map(String));
const spaceOf = {};
for (const e of db.events) if (e.type === 'Joined') spaceOf[e.member.toLowerCase()] = String(e.space);
for (const e of db.events) if (e.type === 'SpaceCreated' && teamSpaces.has(String(e.space))) teamAddr.add(e.admin.toLowerCase());
const isTeam = (a) => teamAddr.has(a.toLowerCase()) || teamSpaces.has(spaceOf[a.toLowerCase()]);
const real = Object.entries(db.txs).filter(([, t]) => !isTeam(t.from));
const people = new Set(real.filter(([, t]) => t.payer && t.status === 1).map(([, t]) => t.from.toLowerCase()));
const bySponsor = {};
let gasWei = 0n;
for (const [, t] of real) if (t.payer) { bySponsor[t.sponsor] = (bySponsor[t.sponsor] || 0) + 1; gasWei += BigInt(t.gasUsed) * BigInt(t.gasPrice); }
const count = (type) => db.events.filter((e) => e.type === type && !isTeam(e.from || e.member || e.admin || '0x0000000000000000000000000000000000000000') && !teamSpaces.has(String(e.space ?? spaceOf[(e.from || '').toLowerCase()]))).length;
db.summary = {
  updatedAt: new Date().toISOString(), upToBlock: db.cursor,
  realPeopleWhoSentGasless: people.size,
  realSponsoredTxs: real.filter(([, t]) => t.payer).length,
  realSponsoredTxsSucceeded: real.filter(([, t]) => t.payer && t.status === 1).length,
  realSpaces: count('SpaceCreated'), realJoins: count('Joined'), realSends: count('Sent'), realRefusedSends: count('SendRefused'), realPaydays: count('Payday'), realFeedback: db.events.filter((e) => e.type === 'Note' && !isTeam(e.from)).length,
  realSponsoredBy: bySponsor,
  realGasSponsoredPros: Number(gasWei) / 1e18,
  realUserGasPaidPros: 0,
  teamTxsExcluded: Object.keys(db.txs).length - real.length,
  note: 'Real = not in evidence/team.json and not in a team space. Re-run: node scripts/stats.mjs',
};
writeFileSync(OUT, JSON.stringify(db, null, 1));
console.log(JSON.stringify(db.summary, null, 2), `\nchunks scanned: ${scanned}`);
