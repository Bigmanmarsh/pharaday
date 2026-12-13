// Check every Pharaday claim against Pharos Atlantic yourself. No keys, no PROS, no account:
// only free reads from the public RPC.   Run:  npm run reproduce
// (For the byte-for-byte code check, build first: cd contracts && forge build)
import { readFileSync, existsSync } from 'node:fs';
import { Interface } from 'ethers';
import { rpcClient, ATLANTIC, attributeFee, payerStatus } from '../packages/sdk/src/index.js';
import { cageCases, askCage } from '../apps/web/src/cage-cases.js';

const dep = JSON.parse(readFileSync(new URL('../deployments/atlantic-688689.json', import.meta.url), 'utf8'));
const gate0 = JSON.parse(readFileSync(new URL('../evidence/gate0.json', import.meta.url), 'utf8'));
const rpc = rpcClient(process.env.PHAROS_RPC_URL || ATLANTIC.rpcUrl);
const REASONS = ['Ok', 'SponsoringOff', 'WrongChain', 'SenderMismatch', 'NotSingleCall', 'WrongTarget', 'NonZeroValue', 'GasLimitTooHigh',
  'FeeTooHigh', 'UnknownFunction', 'BadCalldata', 'NotMember', 'SpaceNotApproved', 'SpacePaused', 'NoSendsLeft', 'AmountTooHigh',
  'GasBudgetUsed', 'InviteInvalid', 'AlreadyMember', 'SpaceFull', 'InsufficientBalance'];

const results = [];
async function check(group, name, fn) {
  try {
    const r = await fn();
    const ok = r === true || r?.ok === true;
    results.push({ group, name, ok, detail: r?.detail ?? '' });
  } catch (e) {
    results.push({ group, name, ok: false, detail: 'error: ' + String(e.message || e).slice(0, 140) });
  }
  const last = results.at(-1);
  console.log(`${last.ok ? 'PASS' : 'FAIL'}  ${group} · ${name}${last.detail ? '  (' + last.detail + ')' : ''}`);
}
const read = async (to, sig, args = []) => {
  const i = new Interface([sig]);
  const fn = i.fragments[0].name;
  return i.decodeFunctionResult(fn, await rpc('eth_call', [{ to, data: i.encodeFunctionData(fn, args) }, 'latest']));
};
const eqA = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

console.log(`Pharaday reproduce · RPC ${process.env.PHAROS_RPC_URL || ATLANTIC.rpcUrl}\n`);

// 1. Network
await check('network', 'chain id is 688689 (Atlantic)', async () => {
  const id = BigInt(await rpc('eth_chainId'));
  return { ok: id === 688689n, detail: `got ${id}` };
});

// 2. Contracts are deployed and wired as claimed
await check('contracts', 'Pharaday reads TestDollar + the Pharos SponsorRegistry', async () => {
  const [d] = await read(dep.Pharaday.address, 'function dollar() view returns (address)');
  const [r] = await read(dep.Pharaday.address, 'function registry() view returns (address)');
  return { ok: eqA(d, dep.TestDollar.address) && eqA(r, ATLANTIC.sponsorRegistry), detail: `dollar ${d}, registry ${r}` };
});
await check('contracts', 'only Pharaday can move tUSD for payday (operator)', async () => {
  const [o] = await read(dep.TestDollar.address, 'function operator() view returns (address)');
  return { ok: eqA(o, dep.Pharaday.address), detail: `operator ${o}` };
});
if (dep.Feedback) {
  await check('contracts', 'Feedback stamps roles from Pharaday', async () => {
    const [p] = await read(dep.Feedback.address, 'function pharaday() view returns (address)');
    return { ok: eqA(p, dep.Pharaday.address) };
  });
}
await check('contracts', 'sponsoring is on and caps are as documented', async () => {
  const [on] = await read(dep.Pharaday.address, 'function sponsoring() view returns (bool)');
  const [g] = await read(dep.Pharaday.address, 'function maxGasLimit() view returns (uint64)');
  const [f] = await read(dep.Pharaday.address, 'function maxFeePerGasCap() view returns (uint256)');
  return { ok: on && g === 200000n && f === 10_000_000_000n, detail: `on=${on}, maxGas=${g}, feeCap=${Number(f) / 1e9} gwei` };
});

// 3. Deployed code = this repo's code (immutables masked)
for (const name of ['TestDollar', 'Pharaday', 'Feedback'].filter((n) => dep[n])) {
  const art = new URL(`../contracts/out/${name}.sol/${name}.json`, import.meta.url);
  if (!existsSync(art)) { console.log(`SKIP  code · ${name} (run forge build in contracts/ to compare bytecode)`); continue; }
  await check('code', `${name} on-chain bytecode matches this repo's build`, async () => {
    const a = JSON.parse(readFileSync(art, 'utf8'));
    let local = a.deployedBytecode.object.replace(/^0x/, '');
    let chain = (await rpc('eth_getCode', [dep[name].address, 'latest'])).replace(/^0x/, '');
    for (const refs of Object.values(a.deployedBytecode.immutableReferences || {})) {
      for (const { start, length } of refs) {
        const z = '0'.repeat(length * 2);
        local = local.slice(0, start * 2) + z + local.slice((start + length) * 2);
        chain = chain.slice(0, start * 2) + z + chain.slice((start + length) * 2);
      }
    }
    return { ok: local === chain, detail: `${chain.length / 2} bytes` };
  });
}

// 4. Gate 0: a real 0x53 sponsored tx and a real decline, attributed from balances
const v = gate0.verdict;
await check('gate0', 'sponsored 0x53 tx: FaucetSponsor paid, sender paid 0', async () => {
  const tx = await rpc('eth_getTransactionByHash', [v.sponsored.hash]);
  const rc = await rpc('eth_getTransactionReceipt', [v.sponsored.hash]);
  const a = await attributeFee(rpc, rc);
  return { ok: tx.type === '0x53' && eqA(tx.payer, ATLANTIC.faucetSponsor) && a.verdict === 'SPONSORED_SUCCESS' && a.senderDeltaWei === 0n, detail: `${a.verdict}, sender delta ${a.senderDeltaWei} wei` };
});
await check('gate0', 'declined 0x53 tx: lands with status 0, the sender pays', async () => {
  const rc = await rpc('eth_getTransactionReceipt', [v.declined.hash]);
  const a = await attributeFee(rpc, rc);
  return { ok: a.verdict === 'SPONSOR_DECLINED_SENDER_PAID', detail: `${a.verdict}, sender paid ${-a.senderDeltaWei} wei` };
});

// 5. The Cage: every cheat is refused by the deployed contract, the control is approved
const { me, cases } = await cageCases({ pharaday: dep.Pharaday.address, dollar: dep.TestDollar.address });
for (const c of cases) {
  await check('cage', c.label, async () => {
    const r = await askCage(rpc, dep.Pharaday.address, me, c);
    if (c.spoof) return { ok: !r.approved, detail: r.error || (r.approved ? 'APPROVED' : 'refused') };
    return { ok: r.reason === c.expect, detail: `${REASONS[r.reason]}${r.reason === c.expect ? '' : ' (expected ' + REASONS[c.expect] + ')'}` };
  });
}

// 6. Track 1: Pharaday's own gas vault is funded and really paid for a member
const pool = JSON.parse(readFileSync(new URL('../evidence/pool-proof.json', import.meta.url), 'utf8'));
await check('vault', 'Pharaday has PROS locked in the SponsorRegistry, cap 10 gwei, not exiting', async () => {
  const s = await payerStatus(rpc, dep.Pharaday.address);
  return { ok: s.lockedWei > 0n && s.maxGasPriceWei === 10_000_000_000n && !s.exiting, detail: `locked ${Number(s.lockedWei) / 1e18} PROS, cap ${Number(s.maxGasPriceWei) / 1e9} gwei` };
});
for (const step of ['join', 'send']) {
  await check('vault', `member ${step}: 0x53 paid by Pharaday itself, member paid 0`, async () => {
    const h = pool.steps[step].tx;
    const tx = await rpc('eth_getTransactionByHash', [h]);
    const a = await attributeFee(rpc, await rpc('eth_getTransactionReceipt', [h]));
    return { ok: tx.type === '0x53' && eqA(tx.payer, dep.Pharaday.address) && a.verdict === 'SPONSORED_SUCCESS' && a.senderDeltaWei === 0n, detail: `${a.verdict}, member delta ${a.senderDeltaWei} wei` };
  });
}

// 7. A/B/C boundaries: Pharos's official kit run against ChallengeSponsor (evidence/kit/)
const kitTx = (file, label) => {
  const j = JSON.parse(readFileSync(new URL(`../evidence/kit/${file}`, import.meta.url), 'utf8'));
  const find = (o) => {
    if (!o || typeof o !== 'object') return null;
    if (o.label === label) return JSON.stringify(o).match(/"txHash":"(0x[0-9a-f]{64})"/)?.[1];
    for (const v of Object.values(o)) { const r = find(v); if (r) return r; }
    return null;
  };
  const h = find(j);
  if (!h) throw new Error(`no ${label} tx in ${file}`);
  return h;
};
const ABC = [
  ['challenge-01-isolation.json', 'c-spoof-payerdata', 'C (no quota) spoofs payer data: declined, C pays its own gas', 'SPONSOR_DECLINED_SENDER_PAID', true],
  ['challenge-01-isolation.json', 'a-tamper', 'A tampers with the call: declined, A pays its own gas', 'SPONSOR_DECLINED_SENDER_PAID', true],
  ['challenge-02-ledger-forensics.json', 'a-approved-then-reverts', 'A approved but the app reverts: sponsor still pays', 'SPONSORED_BUT_APP_REVERTED', true],
  ['challenge-02-ledger-forensics.json', 'a-direct-willpay', 'A calls without sponsorship: A pays, normal tx', 'SELF_PAID_SUCCESS', false],
  ['challenge-01-isolation.json', 'b-control', 'B control: ChallengeSponsor pays, B pays 0', 'SPONSORED_SUCCESS', true],
];
for (const [file, label, name, want, sponsored] of ABC) {
  await check('abc', name, async () => {
    const h = kitTx(file, label);
    const tx = await rpc('eth_getTransactionByHash', [h]);
    const a = await attributeFee(rpc, await rpc('eth_getTransactionReceipt', [h]));
    const payerOk = sponsored ? (tx.type === '0x53' && eqA(tx.payer, ATLANTIC.challengeSponsor)) : tx.type !== '0x53';
    return { ok: payerOk && a.verdict === want, detail: `${h.slice(0, 10)}… ${a.verdict}` };
  });
}

// 8. Bonus C: two invitees raced for Pharaday's last seat in the same block (evidence/race-proof.json)
if (existsSync(new URL('../evidence/race-proof.json', import.meta.url))) {
  const race = JSON.parse(readFileSync(new URL('../evidence/race-proof.json', import.meta.url), 'utf8'));
  await check('race', 'last seat: both in one block, first approved + paid by Pharaday, second declined (Pharaday paid nothing for it)', async () => {
    const rs = [];
    for (const r of race.results) {
      const tx = await rpc('eth_getTransactionByHash', [r.tx]);
      const rc = await rpc('eth_getTransactionReceipt', [r.tx]);
      const a = await attributeFee(rpc, rc);
      rs.push({ payerOk: tx.type === '0x53' && eqA(tx.payer, dep.Pharaday.address), block: BigInt(rc.blockNumber), index: BigInt(rc.transactionIndex), verdict: a.verdict });
    }
    rs.sort((x, y) => (x.block === y.block ? Number(x.index - y.index) : Number(x.block - y.block)));
    const ok = rs.length === 2 && rs.every((r) => r.payerOk) && rs[0].block === rs[1].block
      && rs[0].verdict === 'SPONSORED_SUCCESS' && rs[1].verdict === 'SPONSOR_DECLINED_SENDER_PAID';
    return { ok, detail: `block ${rs[0]?.block}: ${rs.map((r) => r.verdict).join(' then ')}` };
  });
}

// 9. Public stats are rebuilt from the same chain
await check('stats', 'evidence/stats.json summary is present (rebuild: node scripts/stats.mjs)', async () => {
  const s = JSON.parse(readFileSync(new URL('../evidence/stats.json', import.meta.url), 'utf8')).summary;
  return { ok: Boolean(s), detail: s ? `up to block ${s.upToBlock}, real people ${s.realPeopleWhoSentGasless}, team txs excluded ${s.teamTxsExcluded}` : 'missing' };
});

const fail = results.filter((r) => !r.ok);
console.log(`\n${results.length - fail.length}/${results.length} checks passed${fail.length ? ' · FAILED: ' + fail.map((f) => f.name).join('; ') : ''}`);
process.exit(fail.length ? 1 : 0);
