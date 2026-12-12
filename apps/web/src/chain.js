// Everything that talks to Pharos Atlantic. Uses @pharaday/sdk for 0x53.
import { Interface, Wallet, formatUnits, parseUnits, getAddress, getBytes } from 'ethers';
import { rpcClient, sendSponsored, waitReceipt, attributeFee, activationStatus, estimateSponsoredGas, ATLANTIC } from '@pharaday/sdk';

export const ADDR = {
  pharaday: '0x52B787f35Def4297538e63284Da50Ad93dA6D08d',
  dollar: '0xFFeb8e73d9E5Fd171EE02f8416F12dF02414314B',
  deployBlock: 34487500,
};
export const EXPLORER = ATLANTIC.explorer;
export const rpc = rpcClient(ATLANTIC.rpcUrl);

export const appI = new Interface([
  'function join(bytes inviteSig)',
  'function send(address to, uint256 amount) returns (bool)',
  'function leave()',
  'function createSpace(uint32 sendsPerPeriod, uint128 maxPerSend, uint128 gasBudgetWei) returns (uint256)',
  'function addInvites(uint256 id, address[] keys)',
  'function revokeInvite(uint256 id, address key)',
  'function removeMember(uint256 id, address member)',
  'function payday(uint256 id, address[] to, uint256[] amounts)',
  'function spaceCount() view returns (uint256)',
  'function spaces(uint256) view returns (address admin, uint32 period, uint32 sendsPerPeriod, uint16 seats, uint16 memberCount, bool paused, uint128 maxPerSend, uint128 gasBudgetWei, uint64 lastPayday)',
  'function members(address) view returns (uint64 space, uint32 period, uint32 sendsUsed, uint128 gasReservedWei)',
  'function inviteSpace(address) view returns (uint256)',
  'function chargeLeft(address) view returns (uint32 sendsLeft, uint256 gasLeftWei)',
  'function joinDigest(address) view returns (bytes32)',
  'event SpaceCreated(uint256 indexed space, address indexed admin)',
  'event Joined(uint256 indexed space, address indexed member, address inviteKey)',
  'event Sent(address indexed from, address indexed to, uint256 amount, uint32 sendsLeft)',
  'event SendRefused(address indexed from, address indexed to, uint256 amount, uint8 reason)',
  'event Payday(uint256 indexed space, uint32 period, uint256 people, uint256 total)',
  'error Refused(uint8 reason)',
  'error NotAdmin()',
  'error TooSoon()',
  'error BadLimits()',
]);
export const usdI = new Interface([
  'function balanceOf(address) view returns (uint256)',
  'function drip()',
  'event Transfer(address indexed from, address indexed to, uint256 value)',
]);

export const REASONS = ['Ok', 'Sponsoring is off', 'Wrong chain', 'Sender mismatch', 'Not a single call', 'Wrong target',
  'Value not allowed', 'Gas limit too high', 'Fee too high', 'Function not allowed', 'Bad call data', 'Not a member',
  'Space not approved yet', 'Space paused', 'No free sends left this period', 'Amount above the limit',
  'Gas budget used up', 'Invite not valid (used, revoked or wrong)', 'Already a member', 'Space is full', 'Not enough tUSD'];

export const usd = (v) => Number(formatUnits(v, 6)).toLocaleString(undefined, { maximumFractionDigits: 2 });
export const toUsd = (s) => parseUnits(String(s || '0'), 6);

async function read(to, iface, fn, args = [], block = 'latest') {
  const ret = await rpc('eth_call', [{ to, data: iface.encodeFunctionData(fn, args) }, block]);
  return iface.decodeFunctionResult(fn, ret);
}
export const readApp = (fn, args, block) => read(ADDR.pharaday, appI, fn, args, block);
const hexBlock = (n) => '0x' + BigInt(n).toString(16);

/** Atlantic's eth_getLogs only accepts ranges under 1,000 blocks, so ask in chunks. */
export async function getLogsRange(filter, from, to, step = 900n) {
  const out = [];
  for (let a = BigInt(from); a <= BigInt(to); a += step) {
    const b = a + step - 1n < BigInt(to) ? a + step - 1n : BigInt(to);
    out.push(...(await rpc('eth_getLogs', [{ ...filter, fromBlock: hexBlock(a), toBlock: hexBlock(b) }])));
  }
  return out;
}

/**
 * Who used this invite? Binary-search the block where inviteSpace(invite) went from set to 0
 * (about 20 reads), then read that one block's Joined log. No long log scans needed.
 */
export async function findInviteUse(inviteAddr, addedBlock) {
  const head = BigInt(await rpc('eth_blockNumber'));
  const used = async (b) => (await readApp('inviteSpace', [inviteAddr], hexBlock(b)))[0] === 0n;
  if (!(await used(head))) return null;
  let lo = BigInt(addedBlock), hi = head; // invariant: unused at lo, used at hi
  while (hi - lo > 1n) {
    const mid = (lo + hi) / 2n;
    if (await used(mid)) hi = mid; else lo = mid;
  }
  const logs = await rpc('eth_getLogs', [{ address: ADDR.pharaday, fromBlock: hexBlock(hi), toBlock: hexBlock(hi), topics: [appI.getEvent('Joined').topicHash] }]);
  for (const l of logs) {
    const e = appI.parseLog(l);
    if (e.args.inviteKey.toLowerCase() === inviteAddr.toLowerCase()) return { member: getAddress(e.args.member), block: Number(hi) };
  }
  return null;
}
export const usdBalance = async (a) => (await read(ADDR.dollar, usdI, 'balanceOf', [a]))[0];
export const isActivated = async (a) => (await activationStatus(rpc, a)).activated;

/** Explain a revert from estimateGas in plain words. */
export function explain(err) {
  const data = err?.data?.data ?? err?.data ?? err?.rpcError?.data;
  const hex = typeof data === 'string' ? data : (typeof data?.data === 'string' ? data.data : null);
  if (hex && hex.startsWith('0x') && hex.length >= 10) {
    try {
      const e = appI.parseError(hex);
      if (e?.name === 'Refused') return REASONS[Number(e.args[0])] || 'Refused';
      if (e) return { NotAdmin: 'Only the payer of this space can do that', TooSoon: 'Payday was too recent (once a day)', BadLimits: 'Those limits are above what Pharaday allows' }[e.name] || e.name;
    } catch { /* not ours */ }
  }
  const m = String(err?.message || err);
  if (/80004|INVALID_ACCOUNT/.test(m)) return 'This account is not activated yet';
  if (/too fast|cu limit/.test(m)) return 'The Pharos network is busy, try again in a few seconds';
  return m.replace(/^eth_\w+: /, '').slice(0, 160);
}

/**
 * Send a call with zero gas for the user. Tries TargetedSponsor first (pays for allowlisted apps),
 * then FaucetSponsor (a small daily allowance per person). Never sends a call that would be refused.
 * onStep(text) reports progress for the screen.
 */
export async function gasless(wallet, to, data, onStep = () => {}) {
  onStep('Checking the call…');
  // Estimate with a sponsor attached so willPay is counted; a revert here = the app would refuse.
  let gas;
  try {
    gas = await estimateSponsoredGas(rpc, { to, data, value: 0n, payer: ATLANTIC.faucetSponsor, payerData: '0x' }, wallet.address);
  } catch (e) {
    throw new Error(explain(e));
  }
  const gasLimit = (gas * 125n) / 100n;
  const sponsors = [
    ['Pharos TargetedSponsor', ATLANTIC.targetedSponsor],
    ['Pharos FaucetSponsor', ATLANTIC.faucetSponsor],
  ];
  // Track 1: Pharaday's own vault pays first, but only for calls to Pharaday and only once the vault is funded.
  // (Its willPay approves only member joins and sends; everything else falls through to Pharos's sponsors.)
  if (to.toLowerCase() === ADDR.pharaday.toLowerCase() && (await ownVaultReady(gasLimit))) sponsors.unshift(['Pharaday gas pool', ADDR.pharaday]);
  for (const [name, payer] of sponsors) {
    onStep(`Asking ${name} to pay…`);
    const r = await sendSponsored(rpc, wallet, { to, data, payer, gasLimit, maxFeePerGas: 2_000_000_000n });
    if (!r.sent) continue;
    onStep('Sent. Waiting for Pharos to include it…');
    const receipt = await waitReceipt(rpc, r.sentHash, { timeoutMs: 120_000 });
    const who = await attributeFee(rpc, receipt).catch(() => null);
    return { hash: r.sentHash, receipt, sponsor: name, who, logs: receipt.logs };
  }
  throw new Error('No sponsor will pay for this right now (daily allowance used up?). Try again tomorrow.');
}

const REGISTRY = ATLANTIC.sponsorRegistry;
const regI = new Interface(['function lockedBalanceOf(address) view returns (uint256)', 'function maxGasPriceOf(address) view returns (uint256)']);
let vaultCache = null;
/** Is Pharaday's own vault funded enough to cover this call at its max gas price? (cached 60 s) */
export async function ownVaultReady(gasLimit) {
  if (!vaultCache || Date.now() - vaultCache.at > 60_000) {
    try {
      const [l] = await read(REGISTRY, regI, 'lockedBalanceOf', [ADDR.pharaday]);
      const [p] = await read(REGISTRY, regI, 'maxGasPriceOf', [ADDR.pharaday]);
      vaultCache = { at: Date.now(), locked: l, price: p };
    } catch { return false; }
  }
  const { locked, price } = vaultCache;
  return price > 0n && locked >= 10n ** 18n && locked >= BigInt(gasLimit) * price * 100n;
}

export function parseLogs(logs) {
  const out = [];
  for (const l of logs || []) {
    if (l.address.toLowerCase() !== ADDR.pharaday.toLowerCase()) continue;
    try { out.push(appI.parseLog(l)); } catch { /* sponsor log */ }
  }
  return out;
}

export async function activate(body) {
  const r = await fetch('/api/activate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok || j.error) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}

/** Sign the join digest with the invite key (EIP-191). */
export async function inviteSignature(invitePk, member) {
  const [digest] = await readApp('joinDigest', [member]);
  return new Wallet(invitePk).signMessage(getBytes(digest));
}

/** tUSD moves for one address over the last ~9,000 blocks (payday money and sends), newest first. */
export async function history(address) {
  const head = BigInt(await rpc('eth_blockNumber'));
  const from = head > 9_000n ? head - 9_000n : 0n;
  const start = from > BigInt(ADDR.deployBlock) ? from : BigInt(ADDR.deployBlock);
  const pad = '0x' + address.slice(2).toLowerCase().padStart(64, '0');
  const transfer = usdI.getEvent('Transfer').topicHash;
  const q = (topics) => getLogsRange({ address: ADDR.dollar, topics }, start, head).catch(() => []);
  const out = await q([transfer, pad]);
  const inn = await q([transfer, null, pad]);
  return [...out, ...inn]
    .map((l) => ({ l, e: usdI.parseLog(l) }))
    .map(({ l, e }) => ({ hash: l.transactionHash, block: Number(BigInt(l.blockNumber)), from: getAddress(e.args.from), to: getAddress(e.args.to), amount: e.args.value }))
    .sort((a, b) => b.block - a.block);
}
