// Read-only re-check of PHAROS-FINDINGS #3: a plain eth_call preview of FaucetSponsor's willPay (basefee 0)
// approves what the chain declines; a priced call matches the chain. (Effective-price reserving is by design.) No keys, nothing sent. `node scripts/recheck-finding3.mjs`
import { Interface, toBeHex, formatEther } from 'ethers';
import { rpcClient } from '../packages/sdk/src/index.js';
const rpc = rpcClient('https://atlantic.dplabs-internal.com');
const FAUCET = '0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356';
const SENDER = process.argv[2] || '0xE26828E15a6537c74d9FfFB75C29Ca1386206300';
const CTX = 'tuple(uint256 chainId, address sender, uint64 nonce, uint64 gasLimit, uint256 maxFeePerGas, uint256 effectivePriorityFeePerGas, tuple(address to, uint256 value, bytes data)[] calls, bytes payerData)';
const I = new Interface([`function willPay(${CTX} ctx) returns (bool)`, 'function allowanceOf(address) view returns (uint256)']);
const hx = (v) => toBeHex(BigInt(v)), G = 1_000_000_000n;
const blk = await rpc('eth_getBlockByNumber', ['latest', false]);
const left = BigInt(I.decodeFunctionResult('allowanceOf', await rpc('eth_call', [{ to: FAUCET, data: I.encodeFunctionData('allowanceOf', [SENDER]) }, 'latest']))[0]);
console.log(`block ${BigInt(blk.number)} baseFee ${Number(BigInt(blk.baseFeePerGas)) / 1e9} gwei · sender ${SENDER} allowance left ${formatEther(left)} PROS`);
const ask = async (gasLimit, maxFee, gasPrice) => {
  const ctx = { chainId: 688689n, sender: SENDER, nonce: 0n, gasLimit, maxFeePerGas: maxFee, effectivePriorityFeePerGas: 0n, calls: [{ to: FAUCET, value: 0n, data: '0x' }], payerData: '0x' };
  const call = { from: SENDER, to: FAUCET, data: I.encodeFunctionData('willPay', [ctx]), gas: hx(1_000_000) };
  if (gasPrice != null) call.gasPrice = hx(gasPrice);
  try { const r = await rpc('eth_call', [call, 'latest', { [SENDER]: { balance: hx(10n ** 21n) } }]); return BigInt(r) === 1n ? 'true' : 'false'; }
  catch (e) { return 'error: ' + e.message.slice(0, 60); }
};
// gasLimit sized so: gasLimit x 1 gwei < allowance < gasLimit x 10 gwei
const g = (left * 2n) / (10n * G);
const big = (left * 10n) / G; // gasLimit x 1 gwei = 10x the allowance
const rows = [
  [`${big} gas, maxFee 1 gwei, call gasPrice none (0)`, await ask(big, G, null), 'false (cost 10x allowance)'],
  [`${big} gas, maxFee 1 gwei, call gasPrice 1 gwei`, await ask(big, G, G), 'false'],
  [`${g} gas, maxFee 10 gwei, call gasPrice 1 gwei`, await ask(g, 10n * G, G), `true (effective price 1 gwei: by design; would be false only if maxFee were reserved)`],
];
for (const [k, got, want] of rows) console.log(`${k.padEnd(52)} → ${got.padEnd(6)} expected ${want}`);
