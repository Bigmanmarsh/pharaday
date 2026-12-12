// POST /api/activate — Pharos only lets an account send 0x53 once it exists on-chain.
// A new browser key has nothing, so we send it 1 wei (enough, see PHAROS-FINDINGS #2).
// Who gets one:
//   - a member holding a valid, unused invite (checked on-chain with Pharaday.check for `join`),
//   - a payer with the payer code (env PAYER_CODE) that the Pharaday team hands out.
// Key: ACTIVATOR_KEY (Vercel environment variable, never in git). A separate small key, NOT the
// Pharaday owner key, so a leak can only lose a few cents of test PROS.
import { Wallet, JsonRpcProvider, Interface, AbiCoder, keccak256, getBytes, verifyMessage, getAddress, isAddress, isHexString } from 'ethers';
import { readFileSync, existsSync } from 'node:fs';

const RPC = process.env.PHAROS_RPC_URL || 'https://atlantic.dplabs-internal.com';
const PHARADAY = '0x52B787f35Def4297538e63284Da50Ad93dA6D08d';
const CTX = 'tuple(uint256 chainId, address sender, uint64 nonce, uint64 gasLimit, uint256 maxFeePerGas, uint256 effectivePriorityFeePerGas, tuple(address to, uint256 value, bytes data)[] calls, bytes payerData)';
const app = new Interface([`function check(${CTX} ctx) view returns (uint8 reason, uint256 reserveWei)`, 'function join(bytes)']);

function activatorKey() {
  if (process.env.ACTIVATOR_KEY) return process.env.ACTIVATOR_KEY;
  const local = 'C:/hack10/.secrets/activator.env'; // local dev only
  if (existsSync(local)) return readFileSync(local, 'utf8').match(/^PRIVATE_KEY=(0x[0-9a-fA-F]{64})/m)[1];
  throw new Error('activation is not configured');
}

const recent = new Map(); // per-instance memory: one activation per invite key per instance
// Best effort (memory resets when the instance restarts): per IP, at most 5 wrong payer codes and
// 10 activations every 10 minutes, so a bot can't guess the code or drain the activator quickly.
const hits = new Map();
function tooMany(ip, kind, max) {
  const k = ip + '|' + kind, now = Date.now();
  const list = (hits.get(k) || []).filter((t) => now - t < 600_000);
  hits.set(k, list);
  return list.length >= max;
}
const hit = (ip, kind) => hits.get(ip + '|' + kind).push(Date.now());

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const { address, kind, inviteSig, code } = req.body || {};
  if (!isAddress(address)) return res.status(400).json({ error: 'bad address' });
  const who = getAddress(address);
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '?').split(',')[0].trim();
  if (tooMany(ip, 'bad-code', 5) || tooMany(ip, 'activate', 10)) return res.status(429).json({ error: 'too many tries, wait 10 minutes' });
  const provider = new JsonRpcProvider(RPC, 688689, { staticNetwork: true, batchMaxCount: 1 });
  try {
    if (kind === 'payer') {
      if (!process.env.PAYER_CODE && !existsSync('C:/hack10/.secrets')) return res.status(403).json({ error: 'payer activation is closed' });
      if (process.env.PAYER_CODE && code !== process.env.PAYER_CODE) { hit(ip, 'bad-code'); return res.status(403).json({ error: 'wrong payer code' }); }
    } else if (kind === 'member') {
      if (!isHexString(inviteSig) || inviteSig.length !== 132) return res.status(400).json({ error: 'bad invite signature' });
      const ctx = { chainId: 688689n, sender: who, nonce: 0n, gasLimit: 150000n, maxFeePerGas: 1n, effectivePriorityFeePerGas: 0n,
        calls: [{ to: PHARADAY, value: 0n, data: app.encodeFunctionData('join', [inviteSig]) }], payerData: '0x' };
      const ret = await provider.call({ to: PHARADAY, data: app.encodeFunctionData('check', [ctx]) });
      const [reason] = app.decodeFunctionResult('check', ret);
      if (Number(reason) !== 0) return res.status(403).json({ error: 'invite not valid', reason: Number(reason) });
      // Which invite key signed this? (same digest as Pharaday.joinDigest)
      const digest = keccak256(AbiCoder.defaultAbiCoder().encode(['string', 'uint256', 'address', 'address'], ['Pharaday join', 688689n, PHARADAY, who]));
      const inviteKey = verifyMessage(getBytes(digest), inviteSig);
      const prev = recent.get(inviteKey);
      if (prev && prev !== who) return res.status(429).json({ error: 'this invite already activated another address' });
      recent.set(inviteKey, who);
    } else {
      return res.status(400).json({ error: 'kind must be member or payer' });
    }

    const exists = await provider.send('eth_getProof', [who, [], 'latest']).then((p) => p.isExist).catch(() => null);
    const bal = await provider.getBalance(who);
    if (exists || bal > 0n) return res.json({ ok: true, already: true });

    hit(ip, 'activate');
    const w = new Wallet(activatorKey(), provider);
    const tx = await w.sendTransaction({ to: who, value: 1n, gasLimit: 21000n, maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 0n });
    const rc = await provider.waitForTransaction(tx.hash, 1, 25_000).catch(() => null);
    return res.json({ ok: true, hash: tx.hash, mined: Boolean(rc && rc.status === 1) });
  } catch (e) {
    return res.status(500).json({ error: String(e.shortMessage || e.message).slice(0, 200) });
  } finally {
    provider.destroy();
  }
}
