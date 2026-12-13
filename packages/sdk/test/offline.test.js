// Offline tests: a fake RPC stands in for Pharos, so these run with no network and no keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Wallet, AbiCoder, toBeHex } from 'ethers';
import {
  attributeFee, effectiveGasPrice, previewWillPay, estimateSponsoredGas, activationStatus, payerStatus,
  sendSponsored, waitReceipt, rpcClient, paymentContext, decodeSponsoredTx, toJson, willPayIface, ATLANTIC,
} from '../src/index.js';

const hx = (v) => toBeHex(BigInt(v));
const abi = AbiCoder.defaultAbiCoder();
const word = (v) => abi.encode(['uint256'], [v]);
// A fake RPC: `answers` maps method -> value or (params) => value. Records every call.
function fakeRpc(answers) {
  const calls = [];
  const rpc = async (method, params = []) => {
    calls.push({ method, params });
    if (!(method in answers)) throw new Error('unexpected ' + method);
    const a = answers[method];
    return typeof a === 'function' ? a(params) : a;
  };
  rpc.calls = calls;
  return rpc;
}
const SENDER = '0x6c4C5Bc5587D489458e5584384D9634c22f0Ef4E';
const receipt = (status, gasUsed = 30000n, price = 1_000_000_000n) =>
  ({ from: SENDER, blockNumber: hx(100), status: hx(status), gasUsed: hx(gasUsed), effectiveGasPrice: hx(price) });
const balances = (before, after) => ({ eth_getBalance: ([, tag]) => hx(BigInt(tag) === 99n ? before : after) });

// attributeFee: the four verdicts a judge sees
test('attributeFee: sponsored success, sender paid 0', async () => {
  const a = await attributeFee(fakeRpc(balances(5n, 5n)), receipt(1));
  assert.equal(a.verdict, 'SPONSORED_SUCCESS');
  assert.equal(a.senderDeltaWei, 0n);
  assert.equal(a.feeWei, 30000n * 1_000_000_000n);
});
test('attributeFee: sender paid on success = self paid', async () => {
  const a = await attributeFee(fakeRpc(balances(10n ** 15n, 10n ** 15n - 30000n * 10n ** 9n)), receipt(1));
  assert.equal(a.verdict, 'SELF_PAID_SUCCESS');
});
test('attributeFee: status 0 and sender paid = sponsor declined', async () => {
  const a = await attributeFee(fakeRpc(balances(1000n, 400n)), receipt(0));
  assert.equal(a.verdict, 'SPONSOR_DECLINED_SENDER_PAID');
  assert.equal(a.senderDeltaWei, -600n);
});
test('attributeFee: status 0 and sender paid 0 = approved but app reverted', async () => {
  const a = await attributeFee(fakeRpc(balances(1n, 1n)), receipt(0));
  assert.equal(a.verdict, 'SPONSORED_BUT_APP_REVERTED');
});
test('attributeFee: value sent out is not counted as a fee', async () => {
  const a = await attributeFee(fakeRpc(balances(1000n, 900n)), receipt(1), { value: 100n });
  assert.equal(a.verdict, 'SPONSORED_SUCCESS');
});
test('attributeFee: compares the block before with the receipt block', async () => {
  const rpc = fakeRpc(balances(1n, 1n));
  await attributeFee(rpc, receipt(1));
  assert.deepEqual(rpc.calls.map((c) => BigInt(c.params[1])).sort((x, y) => (x < y ? -1 : 1)), [99n, 100n]);
});

// effectiveGasPrice: EIP-1559 rule
const block = (base) => ({ eth_getBlockByNumber: { baseFeePerGas: hx(base) } });
test('effectiveGasPrice: base + tip when it fits under maxFee', async () => {
  assert.equal(await effectiveGasPrice(fakeRpc(block(100n)), { maxFeePerGas: 1000n, maxPriorityFeePerGas: 5n }), 105n);
});
test('effectiveGasPrice: capped at maxFee', async () => {
  assert.equal(await effectiveGasPrice(fakeRpc(block(100n)), { maxFeePerGas: 102n, maxPriorityFeePerGas: 5n }), 102n);
});
test('effectiveGasPrice: maxFee below base gives maxFee', async () => {
  assert.equal(await effectiveGasPrice(fakeRpc(block(500n)), { maxFeePerGas: 100n }), 100n);
});
test('effectiveGasPrice: missing baseFee counts as 0', async () => {
  assert.equal(await effectiveGasPrice(fakeRpc({ eth_getBlockByNumber: {} }), { maxFeePerGas: 7n, maxPriorityFeePerGas: 3n }), 3n);
});

// previewWillPay: priced, balance override, exact fields (finding #3 lesson)
const tx = {
  chainId: 688689n, nonce: 3n, maxPriorityFeePerGas: 0n, maxFeePerGas: 2_000_000_000n, gasLimit: 120000n,
  to: ATLANTIC.referenceApp, value: 0n, data: '0x1234', accessList: [], payer: ATLANTIC.challengeSponsor, payerData: '0x',
};
test('previewWillPay: yes only for an exact true word', async () => {
  const yes = await previewWillPay(fakeRpc({ ...block(1n), eth_call: word(1n) }), tx, SENDER);
  const no = await previewWillPay(fakeRpc({ ...block(1n), eth_call: word(0n) }), tx, SENDER);
  const odd = await previewWillPay(fakeRpc({ ...block(1n), eth_call: '0x01' }), tx, SENDER);
  assert.deepEqual([yes.willPay, no.willPay, odd.willPay], [true, false, false]);
});
test('previewWillPay: call is priced at the effective price and overrides the sender balance', async () => {
  const rpc = fakeRpc({ ...block(1_000_000_000n), eth_call: word(1n) });
  await previewWillPay(rpc, tx, SENDER);
  const [call, , override] = rpc.calls.find((c) => c.method === 'eth_call').params;
  assert.equal(BigInt(call.gasPrice), 1_000_000_000n);      // never basefee-0
  assert.equal(call.from, SENDER);
  assert.equal(call.to, tx.payer);
  assert.ok(BigInt(override[SENDER].balance) >= 10n ** 18n);
});
test('previewWillPay: encodes the exact context it will sign', async () => {
  const rpc = fakeRpc({ ...block(1n), eth_call: word(1n) });
  await previewWillPay(rpc, tx, SENDER);
  const data = rpc.calls.find((c) => c.method === 'eth_call').params[0].data;
  const [ctx] = willPayIface.decodeFunctionData('willPay', data);
  assert.equal(ctx.nonce, 3n);
  assert.equal(ctx.gasLimit, 120000n);
  assert.equal(ctx.maxFeePerGas, 2_000_000_000n);
  assert.equal(ctx.calls[0].data, '0x1234');
});
test('previewWillPay: an RPC error means no, never a throw', async () => {
  const r = await previewWillPay(fakeRpc({ ...block(1n), eth_call: () => { throw new Error('execution reverted'); } }), tx, SENDER);
  assert.equal(r.willPay, false);
  assert.match(r.error, /reverted/);
});

// estimateSponsoredGas: the gas ceiling (hackid's kit PR #3 lesson)
test('estimateSponsoredGas: passes payer, payerData and the gas cap', async () => {
  const rpc = fakeRpc({ eth_estimateGas: hx(55555) });
  assert.equal(await estimateSponsoredGas(rpc, tx, SENDER, { capGas: 300000n }), 55555n);
  const call = rpc.calls[0].params[0];
  assert.equal(call.payer, tx.payer);
  assert.equal(call.payerData, '0x');
  assert.equal(BigInt(call.gas), 300000n);
});
test('estimateSponsoredGas: no cap means no gas field', async () => {
  const rpc = fakeRpc({ eth_estimateGas: hx(1) });
  await estimateSponsoredGas(rpc, tx, SENDER);
  assert.equal(rpc.calls[0].params[0].gas, undefined);
});

// activationStatus
test('activationStatus: proof answer wins when the node gives one', async () => {
  const s = await activationStatus(fakeRpc({ eth_getBalance: '0x0', eth_getTransactionCount: '0x0', eth_getProof: { isExist: true } }), SENDER);
  assert.equal(s.activated, true);
});
test('activationStatus: no proof support falls back to balance or nonce', async () => {
  const none = await activationStatus(fakeRpc({ eth_getBalance: '0x0', eth_getTransactionCount: '0x0', eth_getProof: () => { throw new Error('nope'); } }), SENDER);
  const wei = await activationStatus(fakeRpc({ eth_getBalance: '0x1', eth_getTransactionCount: '0x0', eth_getProof: () => { throw new Error('nope'); } }), SENDER);
  assert.deepEqual([none.activated, wei.activated], [false, true]);
});

// payerStatus
test('payerStatus: reads locked, cap and exit from the registry', async () => {
  const { Interface } = await import('ethers');
  const i = new Interface(['function lockedBalanceOf(address) view returns (uint256)', 'function maxGasPriceOf(address) view returns (uint256)']);
  const L = i.getFunction('lockedBalanceOf').selector, M = i.getFunction('maxGasPriceOf').selector;
  const rpc = fakeRpc({ eth_call: ([c]) => {
    assert.equal(c.to, ATLANTIC.sponsorRegistry);
    const sel = c.data.slice(0, 10);
    return sel === L ? word(205n * 10n ** 18n) : sel === M ? word(10n ** 10n) : abi.encode(['uint256', 'uint256'], [0n, 0n]);
  } });
  const s = await payerStatus(rpc, SENDER);
  assert.equal(s.lockedWei, 205n * 10n ** 18n);
  assert.equal(s.maxGasPriceWei, 10n ** 10n);
  assert.equal(s.exiting, false);
});

// sendSponsored: never sends when the sponsor says no
const sendRpc = (willPay) => fakeRpc({
  eth_chainId: hx(688689), eth_getTransactionCount: '0x5', eth_gasPrice: hx(10n ** 9n), eth_estimateGas: hx(100000),
  ...block(10n ** 9n), eth_call: word(willPay ? 1n : 0n), eth_sendRawTransaction: '0xsent',
});
const w = Wallet.createRandom();
test('sendSponsored: sponsor says no, nothing is sent', async () => {
  const rpc = sendRpc(false);
  const r = await sendSponsored(rpc, w, { to: ATLANTIC.referenceApp, data: '0x', payer: ATLANTIC.challengeSponsor });
  assert.equal(r.sent, false);
  assert.ok(!rpc.calls.some((c) => c.method === 'eth_sendRawTransaction'));
});
test('sendSponsored: dry run never sends even when approved', async () => {
  const rpc = sendRpc(true);
  const r = await sendSponsored(rpc, w, { to: ATLANTIC.referenceApp, payer: ATLANTIC.challengeSponsor, dryRun: true });
  assert.equal(r.sent, false);
  assert.ok(!rpc.calls.some((c) => c.method === 'eth_sendRawTransaction'));
});
test('sendSponsored: approved sends one signed 0x53 with a 20% gas buffer', async () => {
  const rpc = sendRpc(true);
  const r = await sendSponsored(rpc, w, { to: ATLANTIC.referenceApp, payer: ATLANTIC.challengeSponsor, capGas: 200000n });
  assert.equal(r.sent, true);
  assert.equal(r.tx.gasLimit, 120000n);
  assert.equal(r.tx.nonce, 5n);
  const raw = rpc.calls.find((c) => c.method === 'eth_sendRawTransaction').params[0];
  assert.ok(raw.startsWith('0x53'));
  assert.equal(decodeSponsoredTx(raw).payer, ATLANTIC.challengeSponsor);
  assert.equal(BigInt(rpc.calls.find((c) => c.method === 'eth_estimateGas').params[0].gas), 200000n);
});
test('sendSponsored: a fixed gasLimit skips the estimate', async () => {
  const rpc = sendRpc(true);
  const r = await sendSponsored(rpc, w, { to: ATLANTIC.referenceApp, payer: ATLANTIC.challengeSponsor, gasLimit: 77777n, dryRun: true });
  assert.equal(r.tx.gasLimit, 77777n);
  assert.ok(!rpc.calls.some((c) => c.method === 'eth_estimateGas'));
});
test('sendSponsored: force sends even when the preview says no', async () => {
  const r = await sendSponsored(sendRpc(false), w, { to: ATLANTIC.referenceApp, payer: ATLANTIC.challengeSponsor, force: true });
  assert.equal(r.sent, true);
});

// waitReceipt
test('waitReceipt: returns once the receipt appears', async () => {
  let n = 0;
  const r = await waitReceipt(fakeRpc({ eth_getTransactionReceipt: () => (++n < 3 ? null : { status: '0x1' }) }), '0xabc', { everyMs: 1 });
  assert.equal(r.status, '0x1');
});
test('waitReceipt: times out with a clear error', async () => {
  await assert.rejects(waitReceipt(fakeRpc({ eth_getTransactionReceipt: null }), '0xabc', { timeoutMs: 20, everyMs: 5 }), /no receipt/);
});

// rpcClient: batching, retry on "too fast", errors
const jsonRes = (body) => ({ json: async () => body });
test('rpcClient: calls made together go out as one batch', async () => {
  const posts = [];
  const rpc = rpcClient('http://x', async (_, o) => {
    const b = JSON.parse(o.body); posts.push(b);
    return jsonRes(Array.isArray(b) ? b.map((r) => ({ id: r.id, result: r.method })) : { id: b.id, result: b.method });
  }, { minGapMs: 0 });
  const out = await Promise.all([rpc('a'), rpc('b'), rpc('c')]);
  assert.deepEqual(out, ['a', 'b', 'c']);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].length, 3);
});
test('rpcClient: "too fast" (-32011) is retried, then succeeds', async () => {
  let n = 0;
  const rpc = rpcClient('http://x', async (_, o) => {
    const b = JSON.parse(o.body);
    return jsonRes(++n < 2 ? { id: b.id, error: { code: -32011, message: 'Request too fast per second' } } : { id: b.id, result: 'ok' });
  }, { minGapMs: 0 });
  assert.equal(await rpc('x'), 'ok');
  assert.equal(n, 2);
});
test('rpcClient: other errors are thrown with their code', async () => {
  const rpc = rpcClient('http://x', async (_, o) => jsonRes({ id: JSON.parse(o.body).id, error: { code: 3, message: 'execution reverted', data: '0xdead' } }), { minGapMs: 0 });
  await assert.rejects(rpc('eth_call'), (e) => e.code === 3 && e.data === '0xdead' && /eth_call: execution reverted/.test(e.message));
});
test('rpcClient: a node that refuses batches falls back to one by one', async () => {
  let singles = 0;
  const rpc = rpcClient('http://x', async (_, o) => {
    const b = JSON.parse(o.body);
    if (Array.isArray(b)) return jsonRes({ error: { code: -32600, message: 'batch not supported' } });
    singles++; return jsonRes({ id: b.id, result: b.method });
  }, { minGapMs: 0 });
  assert.deepEqual(await Promise.all([rpc('a'), rpc('b')]), ['a', 'b']);
  assert.equal(singles, 2);
});
test('rpcClient: one bad item in a batch does not sink the others', async () => {
  const rpc = rpcClient('http://x', async (_, o) => {
    const b = JSON.parse(o.body);
    return jsonRes(b.map((r) => (r.method === 'bad' ? { id: r.id, error: { code: -32000, message: 'boom' } } : { id: r.id, result: 1 })));
  }, { minGapMs: 0 });
  const [good, bad] = await Promise.allSettled([rpc('good'), rpc('bad')]);
  assert.equal(good.value, 1);
  assert.match(bad.reason.message, /boom/);
});

// paymentContext + toJson
test('paymentContext: checksums addresses and defaults empty fields', () => {
  const c = paymentContext({ ...tx, to: tx.to.toLowerCase(), payerData: undefined, value: undefined }, SENDER.toLowerCase());
  assert.equal(c.sender, SENDER);
  assert.equal(c.calls[0].value, 0n);
  assert.equal(c.payerData, '0x');
  assert.equal(c.calls.length, 1);
});
test('toJson keeps bigints as strings', () => {
  assert.equal(JSON.parse(toJson({ a: 10n ** 30n })).a, '1000000000000000000000000000000');
});
