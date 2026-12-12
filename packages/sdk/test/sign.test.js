import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Wallet, recoverAddress, keccak256, toUtf8Bytes } from 'ethers';
import { readFileSync } from 'node:fs';
import { signSponsoredTx, senderDigest, decodeSponsoredTx, paymentContext, willPayIface, WILLPAY_SELECTOR, ATLANTIC } from '../src/index.js';

const tx = {
  chainId: 688689n, nonce: 7n, maxPriorityFeePerGas: 0n, maxFeePerGas: 10_000_000_000n, gasLimit: 60000n,
  to: ATLANTIC.referenceApp, value: 0n, data: '0x' + 'a444f5e9' + '1'.padStart(64, '0'), accessList: [],
  payer: ATLANTIC.challengeSponsor, payerData: '0x',
};

test('willPay selector matches the protocol', () => {
  assert.equal(willPayIface.getFunction('willPay').selector, WILLPAY_SELECTOR);
});

test('signature recovers the sender and round-trips', () => {
  for (let i = 0; i < 50; i++) {             // many keys: catches the r/s leading-zero bug
    const w = Wallet.createRandom();
    const s = signSponsoredTx(w, { ...tx, nonce: BigInt(i) });
    const d = decodeSponsoredTx(s.raw);
    assert.equal(d.payer, ATLANTIC.challengeSponsor);
    assert.equal(d.nonce, BigInt(i));
    const digest = senderDigest({ ...tx, nonce: BigInt(i) });
    const sig = { r: '0x' + d.r.slice(2).padStart(64, '0'), s: '0x' + d.s.slice(2).padStart(64, '0'), yParity: Number(d.yParity) };
    assert.equal(recoverAddress(digest, sig), w.address);
  }
});

test('bytes identical to the official kit encoder (frozen vectors)', () => {
  const { vectors } = JSON.parse(readFileSync(new URL('./kit-vectors.json', import.meta.url), 'utf8'));
  for (const v of vectors) {
    const w = new Wallet(keccak256(toUtf8Bytes(v.seed)));
    const t = Object.fromEntries(Object.entries(v.tx).map(([k, x]) => [k, /^\d+$/.test(x) ? BigInt(x) : x]));
    assert.equal(signSponsoredTx(w, t).raw, v.raw);
  }
});

test('payment context mirrors signed fields', () => {
  const ctx = paymentContext(tx, '0x000000000000000000000000000000000000dEaD');
  assert.equal(ctx.gasLimit, 60000n);
  assert.equal(ctx.calls.length, 1);
});
