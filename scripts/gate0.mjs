// Gate 0: a fresh browser-style key with 0 PROS gets dust-activated, then sends a real 0x53 tx
// paid by the public FaucetSponsor. Plus one declined case with its receipt.
// Keys are read from C:\hack10\.secrets (never in git). Evidence → evidence/gate0.json.
import { Wallet } from 'ethers';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  ATLANTIC, rpcClient, activationStatus, sendSponsored, waitReceipt, attributeFee, signSponsoredTx,
  previewWillPay, toJson,
} from '../packages/sdk/src/index.js';

const SECRETS = 'C:/hack10/.secrets';
const envKey = (name) => {
  const f = `${SECRETS}/${name}.env`;
  if (!existsSync(f)) return null;
  const m = readFileSync(f, 'utf8').match(/^PRIVATE_KEY=(0x[0-9a-fA-F]{64})/m);
  return m ? m[1] : null;
};
const rpcUrl = (() => {
  try { return readFileSync(`${SECRETS}/accounts.env`, 'utf8').match(/^PHAROS_RPC_URL=(\S+)/m)?.[1] || ATLANTIC.rpcUrl; }
  catch { return ATLANTIC.rpcUrl; }
})();
const rpc = rpcClient(rpcUrl);
const step = process.argv[2] || 'all';
const evFile = new URL('../evidence/gate0.json', import.meta.url);
const ev = existsSync(evFile) ? JSON.parse(readFileSync(evFile, 'utf8')) : { gate: 0, network: 'Pharos Atlantic 688689', steps: [] };
const log = (label, data) => { const e = { label, at: new Date().toISOString(), ...data }; ev.steps.push(e); console.log(toJson(e)); };
const save = () => writeFileSync(evFile, toJson(ev));
const block = async () => BigInt(await rpc('eth_blockNumber'));
const CURRENT_PERIOD = '0x06040618'; // FaucetSponsor.currentPeriod() — read-only target the kit also uses

const deployer = new Wallet(envKey('deployer'));
let fresh = envKey('gate0-browser');
if (!fresh) {
  const w = Wallet.createRandom();
  writeFileSync(`${SECRETS}/gate0-browser.env`, `# Gate 0 browser-style key. NEVER commit.\nPRIVATE_KEY=${w.privateKey}\nADDRESS=${w.address}\n`);
  fresh = w.privateKey;
}
const browser = new Wallet(fresh);
ev.addresses = { deployer: deployer.address, browserKey: browser.address, payer: ATLANTIC.faucetSponsor };

try {
  if (step === 'all' || step === 'status') {
    log('status', { block: await block(), deployer: await activationStatus(rpc, deployer.address), browser: await activationStatus(rpc, browser.address) });
  }
  if (step === 'all' || step === 'unactivated') {
    // Before activation: the node should refuse a 0x53 from an account that doesn't exist in state.
    const r = await sendSponsored(rpc, browser, { to: ATLANTIC.faucetSponsor, data: CURRENT_PERIOD, payer: ATLANTIC.faucetSponsor, gasLimit: 80000n, force: true })
      .catch((e) => ({ error: e.message, code: e.code, data: e.data }));
    log('0x53 before activation (expect RPC refusal, no nonce used)', { result: r });
  }
  if (step === 'all' || step === 'activate') {
    const st = await activationStatus(rpc, browser.address);
    if (!st.activated) {
      // Activation = send dust. Plain self-paid type-2 tx from the deployer.
      const deployerC = deployer.connect(new (await import('ethers')).JsonRpcProvider(rpcUrl, 688689, { staticNetwork: true }));
      const gp = BigInt(await rpc('eth_gasPrice'));
      const t = await deployerC.sendTransaction({ to: browser.address, value: 1n, gasLimit: 21000n, maxFeePerGas: gp, maxPriorityFeePerGas: 0n });
      const rc = await waitReceipt(rpc, t.hash);
      log('activate browser key with 1 wei (self-paid by deployer)', { hash: t.hash, status: Number(BigInt(rc.status)), block: BigInt(rc.blockNumber), after: await activationStatus(rpc, browser.address) });
    } else log('already activated', { st });
  }
  if (step === 'all' || step === 'sponsored') {
    const before = await activationStatus(rpc, browser.address);
    const r = await sendSponsored(rpc, browser, { to: ATLANTIC.faucetSponsor, data: CURRENT_PERIOD, payer: ATLANTIC.faucetSponsor });
    const out = { preview: r.preview, estimate: r.estimate, gasLimit: r.tx.gasLimit, maxFeePerGas: r.tx.maxFeePerGas, sent: r.sent, hash: r.sentHash || r.hash, senderBalanceBefore: before.balance };
    if (r.sent) {
      ev.pending = { label: 'sponsored', hash: r.sentHash }; save(); // keep the hash even if the next calls fail
      const rc = await waitReceipt(rpc, r.sentHash);
      out.receipt = { status: Number(BigInt(rc.status)), block: BigInt(rc.blockNumber), gasUsed: BigInt(rc.gasUsed), from: rc.from, type: rc.type, logs: rc.logs.length };
      out.attribution = await attributeFee(rpc, rc);
    }
    log('GATE 0 #1: browser key (1 wei) sends 0x53, FaucetSponsor pays', out);
  }
  if (step === 'all' || step === 'declined') {
    // Over the faucet's daily allowance: willPay says no. Sent anyway (force) to get the receipt.
    // Sender = deployer (has PROS), because a declined tx charges the sender.
    // Found 12 Dec: FaucetSponsor reserves gasLimit x the price actually charged (1 gwei), not x maxFeePerGas,
    // so the kit's 0.015/eth_gasPrice sizing is NOT over quota. Override with GAS / FEE env vars.
    const gp = process.env.FEE ? BigInt(process.env.FEE) : BigInt(await rpc('eth_gasPrice'));
    const overQuotaGas = process.env.GAS ? BigInt(process.env.GAS) : 15_000_000_000_000_000n / gp;
    const r = await sendSponsored(rpc, deployer, { to: ATLANTIC.faucetSponsor, data: CURRENT_PERIOD, payer: ATLANTIC.faucetSponsor, gasLimit: overQuotaGas, maxFeePerGas: gp, force: true });
    const out = { preview: r.preview, gasLimit: r.tx.gasLimit, maxFeePerGas: gp, sent: r.sent, hash: r.sentHash || r.hash };
    if (r.sent) {
      ev.pending = { label: 'declined', hash: r.sentHash }; save();
      const rc = await waitReceipt(rpc, r.sentHash);
      out.receipt = { status: Number(BigInt(rc.status)), block: BigInt(rc.blockNumber), gasUsed: BigInt(rc.gasUsed), from: rc.from };
      out.attribution = await attributeFee(rpc, rc);
    }
    log('GATE 0 #2: over-quota 0x53, FaucetSponsor declines, sender pays', out);
  }
  if (step === 'attribute') {
    // Re-read a tx already sent: receipt + who paid. Usage: gate0.mjs attribute <hash> <label>
    const hash = process.argv[3], label = process.argv[4] || 'attribute';
    const rc = await waitReceipt(rpc, hash);
    const tx = await rpc('eth_getTransactionByHash', [hash]);
    log(label, { hash, type: tx.type, payer: tx.payer ?? null, gasLimit: BigInt(tx.gas), maxFeePerGas: BigInt(tx.maxFeePerGas ?? tx.gasPrice),
      receipt: { status: Number(BigInt(rc.status)), block: BigInt(rc.blockNumber), gasUsed: BigInt(rc.gasUsed), from: rc.from, logs: rc.logs.length },
      attribution: await attributeFee(rpc, rc) });
  }
} catch (e) {
  log('error', { error: e.message, code: e.code, data: e.data });
  process.exitCode = 1;
} finally {
  save();
  console.log('sha256', createHash('sha256').update(readFileSync(evFile)).digest('hex'));
}
