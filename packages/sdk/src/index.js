// @pharaday/sdk — Pharos Atlantic 0x53 sponsored transactions.
// Pure ethers v6 (RLP + secp256k1), so the same code runs in a browser tab and in Node.
// Encoding follows the official kit skill (pharos-sponsored-tx, Atlantic v0.19.0).
import {
  AbiCoder, Interface, decodeRlp, Signature, concat, encodeRlp, getAddress, getBytes, hexlify,
  keccak256, toBeHex, zeroPadValue,
} from 'ethers';

export const ATLANTIC = Object.freeze({
  chainId: 688689n,
  rpcUrl: 'https://atlantic.dplabs-internal.com',
  explorer: 'https://atlantic.pharosscan.xyz',
  sponsorRegistry: '0x6971878d08a820dcd2ac83a879752788ade4f6c5',
  faucetSponsor: '0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356',
  targetedSponsor: '0x78e4F60a08118F57b63f063bAC296cC38a4adA66',
  challengeSponsor: '0xfa219F1493D5ee63cEbC266327E40F0A299D431B',
  referenceApp: '0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983',
});

export const TX_TYPE = 0x53;
export const WILLPAY_SELECTOR = '0x1e0cf379';
export const PAYMENT_CONTEXT =
  'tuple(uint256 chainId, address sender, uint64 nonce, uint64 gasLimit, uint256 maxFeePerGas, uint256 effectivePriorityFeePerGas, tuple(address to, uint256 value, bytes data)[] calls, bytes payerData)';
export const willPayIface = new Interface([`function willPay(${PAYMENT_CONTEXT} ctx) returns (bool)`]);
const registryIface = new Interface([
  'function lockedBalanceOf(address) view returns (uint256)',
  'function maxGasPriceOf(address) view returns (uint256)',
  'function withdrawalOf(address) view returns (uint256,uint256)',
]);

// ---------- encoding ----------
const rlpUint = (v) => (BigInt(v) === 0n ? '0x' : toBeHex(BigInt(v)));
const rlpAddr = (a) => (a ? getAddress(a).toLowerCase() : '0x');
const rlpAccessList = (list) => (list || []).map(({ address, storageKeys }) =>
  [rlpAddr(address), (storageKeys || []).map((k) => zeroPadValue(k, 32))]);

function body(tx, payerData) {
  return [
    rlpUint(tx.chainId), rlpUint(tx.nonce),
    rlpUint(tx.maxPriorityFeePerGas), rlpUint(tx.maxFeePerGas), rlpUint(tx.gasLimit),
    rlpAddr(tx.to), rlpUint(tx.value || 0), hexlify(tx.data || '0x'),
    rlpAccessList(tx.accessList), rlpAddr(tx.payer), hexlify(payerData),
  ];
}

/** keccak256(0x53 ‖ rlp([...11 fields])) — what the sender signs. */
export function senderDigest(tx) {
  const payerData = getBytes(tx.payerData ?? '0x');
  return keccak256(concat([new Uint8Array([TX_TYPE]), encodeRlp(body(tx, payerData))]));
}

/**
 * Sign a 0x53 tx for a CONTRACT payer (sponsor). `signer` is anything with
 * `.signingKey.sign(digest)` (ethers Wallet / SigningKey wrapper) — e.g. a key made in the browser.
 * tx: { chainId, nonce, maxPriorityFeePerGas, maxFeePerGas, gasLimit, to, value, data, accessList, payer, payerData }
 */
export function signSponsoredTx(signer, tx) {
  if (!tx.payer) throw new Error('tx.payer is required');
  const payerData = getBytes(tx.payerData ?? '0x');
  const key = signer.signingKey ?? signer;
  const sig = Signature.from(key.sign(senderDigest(tx)));
  const raw = concat([new Uint8Array([TX_TYPE]), encodeRlp([
    ...body(tx, payerData),
    rlpUint(sig.yParity), rlpUint(sig.r), rlpUint(sig.s), // minimal ints: strips leading zeros
  ])]);
  return { raw: hexlify(raw), hash: keccak256(raw), sender: signer.address, payer: getAddress(tx.payer) };
}

/** Decode a raw 0x53 tx back into fields (for logging / the judge page). */
export function decodeSponsoredTx(raw) {
  const b = getBytes(raw);
  if (b[0] !== TX_TYPE) throw new Error('not a 0x53 tx');
  const f = decodeRlp(b.slice(1));
  const n = (h) => (h === '0x' ? 0n : BigInt(h));
  return {
    chainId: n(f[0]), nonce: n(f[1]), maxPriorityFeePerGas: n(f[2]), maxFeePerGas: n(f[3]),
    gasLimit: n(f[4]), to: f[5] === '0x' ? null : getAddress(f[5]), value: n(f[6]), data: f[7],
    accessList: f[8], payer: getAddress(f[9]), payerData: f[10], yParity: n(f[11]), r: f[12], s: f[13],
  };
}

// ---------- context + preview ----------
export function paymentContext(tx, sender) {
  return {
    chainId: BigInt(tx.chainId), sender: getAddress(sender), nonce: BigInt(tx.nonce),
    gasLimit: BigInt(tx.gasLimit), maxFeePerGas: BigInt(tx.maxFeePerGas),
    effectivePriorityFeePerGas: BigInt(tx.maxPriorityFeePerGas || 0),
    calls: [{ to: getAddress(tx.to), value: BigInt(tx.value || 0), data: hexlify(tx.data || '0x') }],
    payerData: hexlify(tx.payerData ?? '0x'),
  };
}

/** Minimal JSON-RPC client usable in any browser (fetch) — no provider object needed. */
// The public Atlantic RPC also has a per-second cap (errcode -32011 "Request too fast per second"),
// so requests are paced, batched when made together, and a -32011 waits and tries again (max 4 times).
export function rpcClient(url = ATLANTIC.rpcUrl, fetchImpl = globalThis.fetch, { minGapMs = 120, maxRetries = 4, batchWindowMs = 8, maxBatch = 20 } = {}) {
  // Calls made close together (e.g. inside one Promise.all) go out as ONE JSON-RPC batch: one round trip
  // instead of many. Batches are still paced (minGapMs) and a "too fast" (-32011) item is retried alone
  // with backoff, so the public RPC's rate limits are respected.
  let id = 0, last = 0, queue = [], timer = null, sending = Promise.resolve();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const pace = async () => {
    const wait = last + minGapMs - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
  };
  const toError = (method, err) => {
    const e = new Error(`${method}: ${err.message}`);
    e.code = err.code; e.data = err.data; e.rpcError = err;
    return e;
  };
  async function post(body) {
    const res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return res.json();
  }
  async function single(method, params) {
    for (let i = 0; ; i++) {
      await pace();
      const j = await post({ jsonrpc: '2.0', id: ++id, method, params });
      if (!j.error) return j.result;
      if (j.error.code !== -32011 || i >= maxRetries) throw toError(method, j.error);
      await sleep(400 * 2 ** i);
    }
  }
  async function flush(items) {
    if (items.length === 1) {
      const it = items[0];
      return single(it.method, it.params).then(it.resolve, it.reject);
    }
    await pace();
    const reqs = items.map((it) => ({ jsonrpc: '2.0', id: (it.id = ++id), method: it.method, params: it.params }));
    let out;
    try { out = await post(reqs); } catch (e) { items.forEach((it) => it.reject(e)); return; }
    if (!Array.isArray(out)) { // batch refused as a whole: fall back to one by one
      for (const it of items) await single(it.method, it.params).then(it.resolve, it.reject);
      return;
    }
    const byId = new Map(out.map((r) => [r.id, r]));
    for (const it of items) {
      const r = byId.get(it.id);
      if (r && !r.error) it.resolve(r.result);
      else if (!r || r.error.code === -32011) await single(it.method, it.params).then(it.resolve, it.reject);
      else it.reject(toError(it.method, r.error));
    }
  }
  function rpc(method, params = []) {
    return new Promise((resolve, reject) => {
      queue.push({ method, params, resolve, reject });
      if (!timer) timer = setTimeout(() => {
        timer = null;
        const all = queue; queue = [];
        for (let i = 0; i < all.length; i += maxBatch) {
          const part = all.slice(i, i + maxBatch);
          sending = sending.then(() => flush(part));
        }
      }, batchWindowMs);
    });
  }
  return rpc;
}

const hx = (v) => toBeHex(BigInt(v));

/** The price the chain will actually charge: baseFee + min(tip, maxFee - baseFee). */
export async function effectiveGasPrice(rpc, tx) {
  const blk = await rpc('eth_getBlockByNumber', ['latest', false]);
  const base = BigInt(blk.baseFeePerGas ?? 0);
  const max = BigInt(tx.maxFeePerGas), tip = BigInt(tx.maxPriorityFeePerGas || 0);
  return max <= base ? max : base + (tip < max - base ? tip : max - base);
}

/**
 * Ask the sponsor's willPay, as the real sender, with the exact fields we will sign.
 * The call carries gasPrice = the effective price: some sponsors (FaucetSponsor, seen 12 Dec 2026)
 * price their reserve from tx.gasprice, not ctx.maxFeePerGas. Without it an eth_call runs at
 * gasprice 0 and says yes to transactions the chain will decline (PHAROS-FINDINGS #3).
 */
export async function previewWillPay(rpc, tx, sender) {
  const data = willPayIface.encodeFunctionData('willPay', [paymentContext(tx, sender)]);
  try {
    const gasPrice = await effectiveGasPrice(rpc, tx);
    // A priced eth_call needs the sender to afford gas x gasPrice, or the node answers only
    // "Generic execution failure". New users hold 1 wei, so we override their balance for the call.
    const override = { [sender]: { balance: hx(10n ** 21n) } };
    const ret = await rpc('eth_call', [{ from: sender, to: tx.payer, data, gas: hx(1_000_000), gasPrice: hx(gasPrice) }, 'latest', override]);
    const ok = ret && ret.length === 66 && BigInt(ret) === 1n;
    return { willPay: ok, raw: ret };
  } catch (e) {
    return { willPay: false, error: e.message };
  }
}

/** eth_estimateGas including payer + payerData (so willPay is counted). */
export async function estimateSponsoredGas(rpc, tx, sender, { capGas } = {}) {
  const call = { from: sender, to: tx.to, data: hexlify(tx.data || '0x'), value: hx(tx.value || 0), payer: tx.payer, payerData: hexlify(tx.payerData ?? '0x') };
  if (capGas) call.gas = hx(capGas);
  return BigInt(await rpc('eth_estimateGas', [call]));
}

/** Pharos needs the sender to exist in state before 0x53 works (errcode 80004 otherwise). */
export async function activationStatus(rpc, address) {
  const [bal, nonce] = await Promise.all([
    rpc('eth_getBalance', [address, 'latest']), rpc('eth_getTransactionCount', [address, 'latest']),
  ]);
  let exists = null;
  try {
    const p = await rpc('eth_getProof', [address, [], 'latest']);
    if (p && typeof p.isExist === 'boolean') exists = p.isExist;
  } catch { /* not every node serves proofs */ }
  const balance = BigInt(bal), n = BigInt(nonce);
  return { address, balance, nonce: n, exists, activated: exists ?? (balance > 0n || n > 0n) };
}

export async function payerStatus(rpc, payer) {
  const c = (fn) => rpc('eth_call', [{ to: ATLANTIC.sponsorRegistry, data: registryIface.encodeFunctionData(fn, [payer]) }, 'latest']);
  const [locked, cap, wd] = await Promise.all([c('lockedBalanceOf'), c('maxGasPriceOf'), c('withdrawalOf')]);
  const [exitAmount, readyBlock] = registryIface.decodeFunctionResult('withdrawalOf', wd);
  return { payer, lockedWei: BigInt(locked), maxGasPriceWei: BigInt(cap), exiting: exitAmount !== 0n, exitReadyBlock: readyBlock };
}

/** Build, preview, sign and (optionally) send. Never sends if the preview says no, unless force. */
export async function sendSponsored(rpc, signer, { to, data = '0x', value = 0n, payer, payerData = '0x', gasLimit, maxFeePerGas, bufferBps = 12000n, capGas, force = false, dryRun = false }) {
  const sender = signer.address;
  const [chainId, nonce, gasPrice] = await Promise.all([
    rpc('eth_chainId'), rpc('eth_getTransactionCount', [sender, 'pending']), rpc('eth_gasPrice'),
  ]);
  const tx = {
    chainId: BigInt(chainId), nonce: BigInt(nonce), maxPriorityFeePerGas: 0n,
    maxFeePerGas: BigInt(maxFeePerGas ?? gasPrice), to, value: BigInt(value), data, accessList: [], payer, payerData,
  };
  let estimate = null;
  if (gasLimit == null) {
    estimate = await estimateSponsoredGas(rpc, tx, sender, { capGas });
    tx.gasLimit = (estimate * BigInt(bufferBps)) / 10000n;
  } else tx.gasLimit = BigInt(gasLimit);
  const preview = await previewWillPay(rpc, tx, sender);
  const signed = signSponsoredTx(signer, tx);
  const out = { tx, estimate, preview, hash: signed.hash, raw: signed.raw, sent: false };
  if (dryRun || (!preview.willPay && !force)) return out;
  out.sentHash = await rpc('eth_sendRawTransaction', [signed.raw]);
  out.sent = true;
  return out;
}

export async function waitReceipt(rpc, hash, { timeoutMs = 90_000, everyMs = 2_000 } = {}) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const r = await rpc('eth_getTransactionReceipt', [hash]);
    if (r) return r;
    await new Promise((res) => setTimeout(res, everyMs));
  }
  throw new Error(`no receipt for ${hash} after ${timeoutMs} ms`);
}

/**
 * Who paid? Compare the sender's balance one block before and at the receipt's block.
 * A 0x0 receipt looks the same for "sponsor declined" and "approved, app reverted";
 * the sender's balance tells them apart (Pharos names the sponsor as payer in both).
 */
export async function attributeFee(rpc, receipt, { value = 0n } = {}) {
  const sender = receipt.from;
  const block = BigInt(receipt.blockNumber);
  const [before, after] = await Promise.all([
    rpc('eth_getBalance', [sender, hx(block - 1n)]), rpc('eth_getBalance', [sender, hx(block)]),
  ]);
  const senderDelta = BigInt(after) - BigInt(before) + BigInt(value);
  const fee = BigInt(receipt.gasUsed) * BigInt(receipt.effectiveGasPrice ?? 0);
  const status = BigInt(receipt.status);
  const senderPaid = senderDelta < 0n;
  let verdict;
  if (status === 1n) verdict = senderPaid ? 'SELF_PAID_SUCCESS' : 'SPONSORED_SUCCESS';
  else verdict = senderPaid ? 'SPONSOR_DECLINED_SENDER_PAID' : 'SPONSORED_BUT_APP_REVERTED';
  return {
    verdict, status: Number(status), gasUsed: BigInt(receipt.gasUsed), effectiveGasPrice: BigInt(receipt.effectiveGasPrice ?? 0),
    feeWei: fee, senderBalanceBefore: BigInt(before), senderBalanceAfter: BigInt(after), senderDeltaWei: senderDelta,
    note: 'Other txs from the same sender in the same block would blur the delta; send one at a time when attributing.',
  };
}

/** JSON.stringify that keeps bigints as decimal strings. */
export const toJson = (o) => JSON.stringify(o, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2);
export { AbiCoder };
