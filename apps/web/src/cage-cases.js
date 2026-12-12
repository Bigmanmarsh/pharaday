// The Cage cheat list, shared by the Rattle page and scripts/reproduce.mjs so both check the same things.
// expect: 0 = Ok (approved); otherwise the Reason number the deployed contract must answer.
import { Interface, Wallet, AbiCoder, keccak256, getBytes } from 'ethers';

const CTX = 'tuple(uint256 chainId, address sender, uint64 nonce, uint64 gasLimit, uint256 maxFeePerGas, uint256 effectivePriorityFeePerGas, tuple(address to, uint256 value, bytes data)[] calls, bytes payerData)';
export const cageI = new Interface([`function check(${CTX} ctx) view returns (uint8 reason, uint256 reserveWei)`, `function willPay(${CTX} ctx) returns (bool)`]);
const app = new Interface(['function join(bytes)', 'function send(address,uint256) returns (bool)', 'function createSpace(uint32,uint128,uint128) returns (uint256)']);
const usdT = new Interface(['function transfer(address,uint256) returns (bool)']);
export const DEMO_MEMBER = '0xE26828E15a6537c74d9FfFB75C29Ca1386206300'; // our test member in space #1 (public)

export async function cageCases({ pharaday, dollar }) {
  const me = Wallet.createRandom(); // throwaway identity; nothing is sent
  const fakeInvite = Wallet.createRandom();
  const digest = keccak256(AbiCoder.defaultAbiCoder().encode(['string', 'uint256', 'address', 'address'], ['Pharaday join', 688689n, pharaday, me.address]));
  const fakeSig = await fakeInvite.signMessage(getBytes(digest));
  const send = (to, amt) => app.encodeFunctionData('send', [to, amt]);
  const call = (data, to = pharaday, value = 0n) => ({ to, value, data });
  const base = (sender, data, o = {}) => ({
    chainId: 688689n, sender, nonce: 0n, gasLimit: 120000n, maxFeePerGas: 2_000_000_000n, effectivePriorityFeePerGas: 0n,
    calls: [call(data)], payerData: '0x', ...o,
  });
  const M = DEMO_MEMBER;
  return {
    me,
    cases: [
      { label: 'Control: a real member sends 1 tUSD', ctx: base(M, send(me.address, 1_000_000n)), expect: 0 },
      { label: 'A stranger (you) tries to send money', ctx: base(me.address, send(M, 1_000_000n)), expect: 11 },
      { label: 'You pretend to be that member (context says member, you are the caller)', ctx: base(M, send(me.address, 1_000_000n)), spoof: true },
      { label: 'You join with a fake invite', ctx: base(me.address, app.encodeFunctionData('join', [fakeSig])), expect: 17 },
      { label: 'The member sends more than the per-send limit', ctx: base(M, send(me.address, 1_000_000_000_000n)), expect: 15 },
      { label: 'Use our sponsor to call another contract', ctx: base(M, '0x', { calls: [call(usdT.encodeFunctionData('transfer', [me.address, 1n]), dollar)] }), expect: 5 },
      { label: 'Ask for a huge gas limit (5,000,000)', ctx: base(M, send(me.address, 1n), { gasLimit: 5_000_000n }), expect: 7 },
      { label: 'Bid a high fee (50 gwei)', ctx: base(M, send(me.address, 1n), { maxFeePerGas: 50_000_000_000n }), expect: 8 },
      { label: 'Call a function that is not sponsored (open a space)', ctx: base(M, app.encodeFunctionData('createSpace', [20, 1n, 1n])), expect: 9 },
      { label: 'Attach PROS to the call', ctx: base(M, '0x', { calls: [call(send(me.address, 1n), pharaday, 1n)] }), expect: 6 },
      { label: 'Pack two calls into one transaction', ctx: base(M, '0x', { calls: [call(send(me.address, 1n)), call(send(me.address, 1n))] }), expect: 4 },
      { label: 'Replay it on another chain', ctx: base(M, send(me.address, 1n), { chainId: 1n }), expect: 2 },
    ],
  };
}

/** Ask the deployed contract. rpc(method, params). Returns { reason, approved, error }. */
export async function askCage(rpc, pharaday, me, c) {
  if (c.spoof) {
    try {
      const ret = await rpc('eth_call', [{ from: me.address, to: pharaday, data: cageI.encodeFunctionData('willPay', [c.ctx]) }, 'latest']);
      return { approved: BigInt(ret) === 1n, reason: null };
    } catch (e) {
      return { approved: false, reason: null, error: 'reverted (caller is not the sender)' };
    }
  }
  const ret = await rpc('eth_call', [{ to: pharaday, data: cageI.encodeFunctionData('check', [c.ctx]) }, 'latest']);
  const reason = Number(cageI.decodeFunctionResult('check', ret)[0]);
  return { approved: reason === 0, reason };
}
