// Regression: when Pharaday's own vault pays, the receipt also holds the Cage's `Sponsored` log, which is not in
// the app ABI. ethers returns null for it; the send screen used to crash on that null after a successful send.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Interface } from 'ethers';
import { parseLogs, appI, ADDR } from '../src/chain.js';

test('parseLogs skips logs the app ABI does not know, keeps the rest', () => {
  const unknown = new Interface(['event Sponsored(address indexed member, uint64 nonce, bytes4 indexed fn, uint256 reservedWei)']);
  const a = unknown.encodeEventLog('Sponsored', ['0x0000000000000000000000000000000000000001', 1n, '0x12345678', 5n]);
  const sentEv = appI.getEvent('Sent');
  const b = appI.encodeEventLog(sentEv, sentEv.inputs.map((i) => (i.type === 'address' ? '0x0000000000000000000000000000000000000002' : 1n)));
  const logs = [
    { address: ADDR.pharaday, ...a },
    { address: ADDR.pharaday, ...b },
    { address: '0x0000000000000000000000000000000000000009', ...b },
  ];
  const out = parseLogs(logs);
  assert.deepEqual(out.map((e) => e.name), ['Sent']);
  assert.equal(out.find((e) => e.name === 'SendRefused'), undefined);
});
