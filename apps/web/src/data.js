// Everything that happened in Pharaday, from the chain.
// Starts from evidence/stats.json (rebuilt hourly by GitHub Actions from the same logs),
// then reads only the newest blocks live, so the page is up to date without a long scan.
import { Interface, getAddress } from 'ethers';
import { ATLANTIC } from '@pharaday/sdk';
import { ADDR, rpc } from './chain.js';

export const FEEDBACK = '0x2d4e1Efe38F0e0DE3977a745603051ba5d765589';
export const STATS_URL = 'https://raw.githubusercontent.com/Bigmanmarsh/pharaday/main/evidence/stats.json';
export const KINDS = ['Problem', 'Idea', 'Praise', 'What I need to use it for real'];
export const ROLES = ['visitor', 'member', 'payer'];

export const fbI = new Interface([
  'function leave(uint8 rating, uint8 kind, string text, uint256 payerOfSpace)',
  'event Note(address indexed from, uint256 indexed space, uint8 role, uint8 rating, uint8 kind, string text)',
]);
const all = new Interface([
  'event SpaceCreated(uint256 indexed space, address indexed admin)',
  'event Joined(uint256 indexed space, address indexed member, address inviteKey)',
  'event Sent(address indexed from, address indexed to, uint256 amount, uint32 sendsLeft)',
  'event SendRefused(address indexed from, address indexed to, uint256 amount, uint8 reason)',
  'event Payday(uint256 indexed space, uint32 period, uint256 people, uint256 total)',
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'event Note(address indexed from, uint256 indexed space, uint8 role, uint8 rating, uint8 kind, string text)',
]);
const SPONSORS = { [ATLANTIC.faucetSponsor.toLowerCase()]: 'FaucetSponsor', [ATLANTIC.targetedSponsor.toLowerCase()]: 'TargetedSponsor', [ADDR.pharaday.toLowerCase()]: 'Pharaday gas pool' };
const hex = (n) => '0x' + BigInt(n).toString(16);
// ~225,000 blocks (~2.8 days). The hourly job keeps the gap small, but if it lags we still read
// every missing block (batched, ~13 round trips at the limit) rather than skip some.
const MAX_LIVE_CHUNKS = 250;

/**
 * Load all events. wantTx(ev) says which transactions need gas details (each costs 3 reads).
 * Returns { events, txs, upTo, stale }.
 */
export async function loadChain({ wantTx = () => true, onStep = () => {} } = {}) {
  onStep('Reading the saved record…');
  let db = { cursor: ADDR.deployBlock - 1, events: [], txs: {} };
  const [saved, headHex] = await Promise.all([
    fetch(`${STATS_URL}?t=${Math.floor(Date.now() / 60000)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    rpc('eth_blockNumber'),
  ]);
  if (saved) db = saved;
  const head = BigInt(headHex);
  let from = BigInt(db.cursor) + 1n;
  let stale = false;
  if (head - from > BigInt(MAX_LIVE_CHUNKS * 900)) { stale = true; from = head - BigInt(MAX_LIVE_CHUNKS * 900); }
  const fresh = [];
  onStep('Reading new blocks…');
  const ranges = [];
  for (let a = from; a <= head; a += 900n) ranges.push([a, a + 899n < head ? a + 899n : head]);
  // all ranges at once: the SDK batches them into a few round trips
  const chunks = await Promise.all(ranges.map(([a, b]) => rpc('eth_getLogs', [{ address: [ADDR.pharaday, ADDR.dollar, FEEDBACK], fromBlock: hex(a), toBlock: hex(b) }])));
  for (const logs of chunks) {
    for (const l of logs) {
      let e;
      try { e = all.parseLog(l); } catch { continue; }
      if (!e) continue;
      const ev = { type: e.name, contract: l.address.toLowerCase(), block: Number(BigInt(l.blockNumber)), tx: l.transactionHash, logIndex: Number(BigInt(l.logIndex)) };
      for (const [k, v] of Object.entries(e.args.toObject())) ev[k] = typeof v === 'bigint' ? v.toString() : v;
      fresh.push(ev);
    }
  }
  const events = [...db.events, ...fresh];
  const txs = { ...db.txs };
  const need = [...new Set(fresh.filter((ev) => !txs[ev.tx] && wantTx(ev)).map((ev) => ev.tx))];
  onStep('Reading gas details…');
  const details = await Promise.all(need.map(async (h) => {
    const [tx, rc] = await Promise.all([rpc('eth_getTransactionByHash', [h]), rpc('eth_getTransactionReceipt', [h])]);
    const blk = await rpc('eth_getBlockByNumber', [rc.blockNumber, false]);
    return { ev: { tx: h, block: Number(BigInt(rc.blockNumber)) }, tx, rc, blk };
  }));
  for (const { ev, tx, rc, blk } of details) {
    txs[ev.tx] = {
      from: getAddress(tx.from), type: tx.type, payer: tx.payer ? getAddress(tx.payer) : null,
      sponsor: tx.payer ? SPONSORS[tx.payer.toLowerCase()] || 'other' : 'self-paid',
      status: Number(BigInt(rc.status)), gasUsed: Number(BigInt(rc.gasUsed)), gasPrice: BigInt(rc.effectiveGasPrice ?? 0).toString(),
      block: ev.block, time: Number(BigInt(blk.timestamp)),
    };
  }
  return { events, txs, upTo: Number(head), stale };
}

/** Every tUSD move to or from one address since Pharaday was deployed, newest first. */
export async function tusdHistory(address) {
  const a = address.toLowerCase();
  const data = await loadChain({ wantTx: () => false });
  const seen = new Set();
  return data.events
    .filter((e) => e.type === 'Transfer' && e.contract === ADDR.dollar.toLowerCase() && (e.from.toLowerCase() === a || e.to.toLowerCase() === a))
    .filter((e) => { const k = e.tx + ':' + e.logIndex; if (seen.has(k)) return false; seen.add(k); return true; })
    .map((e) => ({ hash: e.tx, block: e.block, from: getAddress(e.from), to: getAddress(e.to), amount: BigInt(e.value) }))
    .sort((x, y) => y.block - x.block);
}

/** Everything a payer wants to know about the people in one space. */
export function spaceReport({ events, txs }, spaceId) {
  const sid = String(spaceId);
  const created = events.find((e) => e.type === 'SpaceCreated' && String(e.space) === sid);
  const admin = created?.admin?.toLowerCase();
  const people = new Map();
  const person = (a) => {
    const k = a.toLowerCase();
    if (!people.has(k)) people.set(k, { address: getAddress(a), joinedTx: null, received: 0n, paydays: 0, sentCount: 0, sentTotal: 0n, refused: 0, txs: 0, gaslessTxs: 0, selfPaidTxs: 0, gasWei: 0n, sponsors: {}, lastTime: 0 });
    return people.get(k);
  };
  for (const e of events) if (e.type === 'Joined' && String(e.space) === sid) person(e.member).joinedTx = e.tx;
  const isMine = (a) => a && people.has(a.toLowerCase());
  const paydays = [];
  for (const e of events) {
    if (e.type === 'Transfer' && e.from?.toLowerCase() === admin && isMine(e.to)) {
      const p = person(e.to); p.received += BigInt(e.value); p.paydays++;
    } else if (e.type === 'Sent' && isMine(e.from)) {
      const p = person(e.from); p.sentCount++; p.sentTotal += BigInt(e.amount);
    } else if (e.type === 'SendRefused' && isMine(e.from)) {
      person(e.from).refused++;
    } else if (e.type === 'Payday' && String(e.space) === sid) {
      paydays.push({ tx: e.tx, people: Number(e.people), total: BigInt(e.total), time: txs[e.tx]?.time });
    }
  }
  const seen = new Set();
  for (const [h, t] of Object.entries(txs)) {
    if (seen.has(h) || !isMine(t.from)) continue;
    seen.add(h);
    const p = person(t.from);
    p.txs++;
    if (t.payer) { p.gaslessTxs++; p.sponsors[t.sponsor] = (p.sponsors[t.sponsor] || 0) + 1; p.gasWei += BigInt(t.gasUsed) * BigInt(t.gasPrice); } else p.selfPaidTxs++;
    p.lastTime = Math.max(p.lastTime, t.time || 0);
    if (p.joinedTx === h) p.joinedTime = t.time;
  }
  const list = [...people.values()];
  const sum = (f) => list.reduce((a, p) => a + f(p), 0n);
  const notes = events.filter((e) => e.type === 'Note' && String(e.space) === sid);
  return {
    admin: created?.admin, people: list, paydays,
    totals: {
      people: list.length,
      paidOut: sum((p) => p.received),
      sentOn: sum((p) => p.sentTotal),
      sends: list.reduce((a, p) => a + p.sentCount, 0),
      gaslessTxs: list.reduce((a, p) => a + p.gaslessTxs, 0),
      selfPaidTxs: list.reduce((a, p) => a + p.selfPaidTxs, 0),
      gasWei: sum((p) => p.gasWei),
      active: list.filter((p) => p.sentCount > 0).length,
    },
    notes,
  };
}

export const allNotes = ({ events }) => events.filter((e) => e.type === 'Note').sort((a, b) => b.block - a.block);
