// Bonus C: two concurrent requests for ONE slot, against Pharaday's own sponsor (payer = Pharaday).
// The team space (#3, payer = deployer) is set to have exactly one free seat. Pharos's pack accounts A and B
// each hold a valid invite to it. Both 0x53 joins are signed first (both previews say yes, since the seat is
// free), then sent at the same moment. Receipts show how many were approved and who paid for the loser.
// Team-only accounts (evidence/team.json). Two transactions, no flooding. Writes evidence/race-proof.json.
// Run: node scripts/race-proof.mjs
import { Wallet, JsonRpcProvider, Contract, Interface, getBytes, formatEther } from 'ethers';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { rpcClient, sendSponsored, waitReceipt, attributeFee, ATLANTIC, decodeSponsoredTx } from '../packages/sdk/src/index.js';

const SECRETS = process.env.SECRETS_DIR || 'C:/hack10/.secrets';
const dep = JSON.parse(readFileSync(new URL('../deployments/atlantic-688689.json', import.meta.url), 'utf8'));
const PHARADAY = dep.Pharaday.address;
const envOf = (f) => Object.fromEntries(readFileSync(`${SECRETS}/${f}`, 'utf8').split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => l.split(/=(.*)/s).slice(0, 2)));
const provider = new JsonRpcProvider(ATLANTIC.rpcUrl, 688689, { staticNetwork: true, batchMaxCount: 1 });
const rpc = rpcClient(ATLANTIC.rpcUrl);
const owner = new Wallet(envOf('deployer.env').PRIVATE_KEY, provider);
const acc = envOf('accounts.env');
const racers = [new Wallet(acc.PRIVATE_KEY_A, provider), new Wallet(acc.PRIVATE_KEY_B, provider)];
const fee = { maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 0n };

// two invite keys, made once, kept in .secrets (never printed)
const IF = `${SECRETS}/race-invites.env`;
if (!existsSync(IF)) writeFileSync(IF, `# Invite keys for the race proof. NEVER commit.\nINVITE_1=${Wallet.createRandom().privateKey}\nINVITE_2=${Wallet.createRandom().privateKey}\n`);
const iv = envOf('race-invites.env');
const invites = [new Wallet(iv.INVITE_1), new Wallet(iv.INVITE_2)];

const appAbi = [
  'function approveSpace(uint256,uint16)', 'function addInvites(uint256,address[])', 'function join(bytes)',
  'function joinDigest(address) view returns (bytes32)', 'function inviteSpace(address) view returns (uint256)', 'function spaceCount() view returns (uint256)',
  'function members(address) view returns (uint64 space, uint32 period, uint32 sendsUsed, uint128 gasReservedWei)',
  'function spaces(uint256) view returns (address admin, uint32 period, uint32 sendsPerPeriod, uint16 seats, uint16 memberCount, bool paused, uint128 maxPerSend, uint128 gasBudgetWei, uint64 lastPayday)',
];
const app = new Contract(PHARADAY, appAbi, owner);
const appI = new Interface(appAbi);
const registry = new Contract(ATLANTIC.sponsorRegistry, ['function lockedBalanceOf(address) view returns (uint256)'], provider);
const log = (...a) => console.log(...a);

// 1. the team space, with exactly one free seat
let space = 0n;
for (let i = await app.spaceCount(); i >= 1n && !space; i--) if ((await app.spaces(i)).admin === owner.address) space = i;
if (!space) throw new Error('no team space; run scripts/pool-proof.mjs first');
for (const r of racers) if ((await app.members(r.address)).space !== 0n) throw new Error(`${r.address} is already a member; the race was already run`);
let s = await app.spaces(space);
const seats = Number(s.memberCount) + 1;
if (Number(s.seats) !== seats) { const t = await app.approveSpace(space, seats, fee); await t.wait(); log(`space ${space}: seats set to ${seats} (one free)`, t.hash); }
const missing = invites.map((w) => w.address);
const toAdd = [];
for (const a of missing) if ((await app.inviteSpace(a)) === 0n) toAdd.push(a);
if (toAdd.length) { const t = await app.addInvites(space, toAdd, fee); await t.wait(); log('invites added', t.hash); }
s = await app.spaces(space);
log(`space ${space}: ${s.memberCount}/${s.seats} seats used`);

// 2. sign both joins first; both previews see a free seat
const signed = [];
for (let i = 0; i < 2; i++) {
  const sig = await invites[i].signMessage(getBytes(await app.joinDigest(racers[i].address)));
  const r = await sendSponsored(rpc, racers[i], { to: PHARADAY, data: appI.encodeFunctionData('join', [sig]), payer: PHARADAY, gasLimit: 150_000n, maxFeePerGas: 2_000_000_000n, dryRun: true });
  log(`racer ${'AB'[i]} preview: willPay=${r.preview.willPay}`);
  signed.push(r);
}
const lockedBefore = await registry.lockedBalanceOf(PHARADAY);
const startBlock = await provider.getBlockNumber();

// 3. fire both at once
const sent = await Promise.allSettled(signed.map((r) => rpc('eth_sendRawTransaction', [r.raw])));
const hashes = sent.map((x, i) => (x.status === 'fulfilled' ? x.value : null));
sent.forEach((x, i) => log(`racer ${'AB'[i]} send:`, x.status === 'fulfilled' ? x.value : String(x.reason?.message || x.reason)));

// 4. receipts, order, who paid
const results = [];
for (let i = 0; i < 2; i++) {
  if (!hashes[i]) { results.push({ racer: 'AB'[i], address: racers[i].address, sent: false, error: String(sent[i].reason?.message || sent[i].reason).slice(0, 200) }); continue; }
  const rc = await waitReceipt(rpc, hashes[i]);
  const a = await attributeFee(rpc, rc);
  const m = await app.members(racers[i].address);
  results.push({
    racer: 'AB'[i], address: racers[i].address, tx: hashes[i], payer: decodeSponsoredTx(signed[i].raw).payer,
    block: Number(BigInt(rc.blockNumber)), index: Number(BigInt(rc.transactionIndex)), status: Number(BigInt(rc.status)),
    verdict: a.verdict, feePros: formatEther(a.feeWei), senderPaidWei: String(-a.senderDeltaWei), joined: m.space === space,
  });
}
results.sort((x, y) => (x.block - y.block) || (x.index - y.index));
const lockedAfter = await registry.lockedBalanceOf(PHARADAY);
s = await app.spaces(space);
const approved = results.filter((r) => r.verdict === 'SPONSORED_SUCCESS' || r.verdict === 'SPONSORED_BUT_APP_REVERTED').length;
const out = {
  what: 'Two invitees race for the last seat; payer = Pharaday (its own funded sponsor)',
  pharaday: PHARADAY, space: String(space), startBlock, seatsAfter: `${s.memberCount}/${s.seats}`,
  results, approvedCount: approved, joinedCount: results.filter((r) => r.joined).length,
  vaultDeltaPros: formatEther(lockedAfter - lockedBefore),
  verdict: { atMostOneApproved: approved <= 1, exactlyOneJoined: results.filter((r) => r.joined).length === 1, seatNeverOversold: s.memberCount <= s.seats },
  at: new Date().toISOString(),
};
writeFileSync(new URL('../evidence/race-proof.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
log(JSON.stringify(out, null, 2));
provider.destroy();
