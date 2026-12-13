// Track 1 proof: Pharaday's own vault (205 PROS locked in the SponsorRegistry) pays a member's gas.
// Team-only accounts (listed in evidence/team.json, so they never count as real users):
//   payer = the deployer; member = a fresh key kept in C:\hack10\.secrets\pool-member.env.
// Steps (each skipped if already done): payer opens + gets approval for a team space, invites the member,
// member is activated (1 wei), joins with payer = Pharaday, gets paid, then sends with payer = Pharaday.
// Writes evidence/pool-proof.json. Run: node scripts/pool-proof.mjs
import { Wallet, JsonRpcProvider, Contract, Interface, getBytes, formatEther } from 'ethers';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { rpcClient, sendSponsored, waitReceipt, attributeFee, ATLANTIC } from '../packages/sdk/src/index.js';

const SECRETS = process.env.SECRETS_DIR || 'C:/hack10/.secrets';
const dep = JSON.parse(readFileSync(new URL('../deployments/atlantic-688689.json', import.meta.url), 'utf8'));
const PHARADAY = dep.Pharaday.address, DOLLAR = dep.TestDollar.address;
const envOf = (f) => Object.fromEntries(readFileSync(`${SECRETS}/${f}`, 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => l.split(/=(.*)/s).slice(0, 2)));
const provider = new JsonRpcProvider(ATLANTIC.rpcUrl, 688689, { staticNetwork: true, batchMaxCount: 1 });
const rpc = rpcClient(ATLANTIC.rpcUrl);
const payer = new Wallet(envOf('deployer.env').PRIVATE_KEY, provider);
const fee = { maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 0n };

// member + invite keys: made once, kept in .secrets (never printed)
const MF = `${SECRETS}/pool-member.env`;
if (!existsSync(MF)) {
  const m = Wallet.createRandom(), i = Wallet.createRandom();
  writeFileSync(MF, `# Team member for the Track 1 pool proof. NEVER commit, NEVER paste in chat.\nMEMBER_KEY=${m.privateKey}\nINVITE_KEY=${i.privateKey}\n`);
}
const ms = envOf('pool-member.env');
const member = new Wallet(ms.MEMBER_KEY, provider), invite = new Wallet(ms.INVITE_KEY);

const appAbi = [
  'function createSpace(uint32,uint128,uint128) returns (uint256)', 'function approveSpace(uint256,uint16)', 'function addInvites(uint256,address[])',
  'function payday(uint256,address[],uint256[])', 'function join(bytes)', 'function send(address,uint256) returns (bool)',
  'function joinDigest(address) view returns (bytes32)', 'function inviteSpace(address) view returns (uint256)', 'function spaceCount() view returns (uint256)',
  'function members(address) view returns (uint64 space, uint32 period, uint32 sendsUsed, uint128 gasReservedWei)',
  'function spaces(uint256) view returns (address admin, uint32 period, uint32 sendsPerPeriod, uint16 seats, uint16 memberCount, bool paused, uint128 maxPerSend, uint128 gasBudgetWei, uint64 lastPayday)',
  'event SpaceCreated(uint256 indexed space, address indexed admin)',
];
const app = new Contract(PHARADAY, appAbi, payer);
const appI = new Interface(appAbi);
const usd = new Contract(DOLLAR, ['function drip()', 'function balanceOf(address) view returns (uint256)'], payer);
const registry = new Contract(ATLANTIC.sponsorRegistry, ['function lockedBalanceOf(address) view returns (uint256)'], provider);
const log = (...a) => console.log(...a);
const out = { pharaday: PHARADAY, payer: payer.address, member: member.address, steps: {} };

// 1. the team space (find ours, else open one) and its approval
let space = 0n;
const n = await app.spaceCount();
for (let i = n; i >= 1n && !space; i--) { const s = await app.spaces(i); if (s.admin === payer.address) space = i; }
if (!space) {
  const t = await app.createSpace(20, 500_000_000n, 2_000_000_000_000_000n, fee); const r = await t.wait();
  space = r.logs.map((l) => { try { return appI.parseLog(l); } catch { return null; } }).find((e) => e?.name === 'SpaceCreated').args.space;
  log('opened team space', space, t.hash);
}
if ((await app.spaces(space)).seats === 0n) { const t = await app.approveSpace(space, 5, fee); await t.wait(); log('approved space', space, t.hash); }
out.space = String(space);

// 2. invite + activation + join paid by Pharaday
if ((await app.members(member.address)).space === 0n) {
  if ((await app.inviteSpace(invite.address)) === 0n) { const t = await app.addInvites(space, [invite.address], fee); await t.wait(); log('invite added', t.hash); }
  if ((await provider.getBalance(member.address)) === 0n) {
    const t = await payer.sendTransaction({ to: member.address, value: 1n, gasLimit: 21000n, ...fee }); await t.wait(); log('member activated with 1 wei', t.hash);
  }
  const sig = await invite.signMessage(getBytes(await app.joinDigest(member.address)));
  out.steps.join = await sponsored('join', appI.encodeFunctionData('join', [sig]));
}

// 3. payday (payer pays itself, normal tx), then a send paid by Pharaday
if ((await usd.balanceOf(payer.address)) < 50_000_000n) { const t = await usd.drip(fee); await t.wait(); }
if ((await usd.balanceOf(member.address)) < 5_000_000n) {
  const s = await app.spaces(space);
  const now = (await provider.getBlock('latest')).timestamp;
  if (s.lastPayday === 0n || now >= Number(s.lastPayday) + 86400) {
    const t = await app.payday(space, [member.address], [50_000_000n], fee); await t.wait(); log('payday 50 tUSD', t.hash); out.steps.payday = t.hash;
  } else log('payday was too recent, skipping');
}
out.steps.send = await sponsored('send', appI.encodeFunctionData('send', [payer.address, 1_000_000n]));
out.lockedAfterPros = formatEther(await registry.lockedBalanceOf(PHARADAY));
out.at = new Date().toISOString();
writeFileSync(new URL('../evidence/pool-proof.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
log(JSON.stringify(out, null, 2));
provider.destroy();

/** One 0x53 tx from the member with payer = Pharaday itself. gasLimit capped under the Cage's 200k cap. */
async function sponsored(name, data) {
  const lockedBefore = await registry.lockedBalanceOf(PHARADAY);
  const r = await sendSponsored(rpc, member, { to: PHARADAY, data, payer: PHARADAY, maxFeePerGas: 2_000_000_000n, capGas: 200_000n });
  if (!r.sent) throw new Error(`${name}: Pharaday's willPay said no (${r.preview.error || 'declined'}); nothing sent`);
  const rc = await waitReceipt(rpc, r.sentHash);
  const who = await attributeFee(rpc, rc);
  const lockedAfter = await registry.lockedBalanceOf(PHARADAY);
  const step = { tx: r.sentHash, block: Number(BigInt(rc.blockNumber)), verdict: who.verdict, feePros: formatEther(who.feeWei), memberPaidWei: String(-who.senderDeltaWei), vaultDeltaPros: formatEther(lockedAfter - lockedBefore) };
  log(name, step);
  return step;
}
