// Owner actions on Pharaday (deployer key from C:\hack10\.secrets). Self-paid, tiny gas.
//   node scripts/admin.mjs sponsoring on|off
//   node scripts/admin.mjs approve <spaceId> <seats>
//   node scripts/admin.mjs status [spaceId]
//   node scripts/admin.mjs vault-cap <gwei>      (Track 1: max gas price our vault pays)
//   node scripts/admin.mjs vault                 (registry view of our vault)
import { Wallet, JsonRpcProvider, Contract } from 'ethers';
import { readFileSync } from 'node:fs';
const dep = JSON.parse(readFileSync(new URL('../deployments/atlantic-688689.json', import.meta.url), 'utf8'));
const key = readFileSync('C:/hack10/.secrets/deployer.env', 'utf8').match(/^PRIVATE_KEY=(0x[0-9a-fA-F]{64})/m)[1];
const provider = new JsonRpcProvider('https://atlantic.dplabs-internal.com', 688689, { staticNetwork: true, batchMaxCount: 1 });
const app = new Contract(dep.Pharaday.address, [
  'function setSponsoring(bool)', 'function sponsoring() view returns (bool)', 'function approveSpace(uint256,uint16)',
  'function spaceCount() view returns (uint256)', 'function setVaultMaxGasPrice(uint256)',
  'function spaces(uint256) view returns (address admin, uint32 period, uint32 sendsPerPeriod, uint16 seats, uint16 memberCount, bool paused, uint128 maxPerSend, uint128 gasBudgetWei, uint64 lastPayday)',
], new Wallet(key, provider));
const registry = new Contract('0x6971878d08a820dcd2ac83a879752788ade4f6c5', [
  'function maxGasPriceOf(address) view returns (uint256)', 'function lockedBalanceOf(address) view returns (uint256)',
], provider);
const fee = { maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 0n };
const [cmd, a, b] = process.argv.slice(2);
if (cmd === 'sponsoring') { const t = await app.setSponsoring(a === 'on', fee); await t.wait(); console.log('sponsoring', a, t.hash); }
else if (cmd === 'approve') { const t = await app.approveSpace(BigInt(a), Number(b), fee); await t.wait(); console.log('approved space', a, 'seats', b, t.hash); }
else if (cmd === 'vault-cap') { const t = await app.setVaultMaxGasPrice(BigInt(Math.round(Number(a) * 1e9)), fee); await t.wait(); console.log('vault max gas price set to', a, 'gwei', t.hash); }
else if (cmd === 'vault') {
  const p = await registry.maxGasPriceOf(dep.Pharaday.address), l = await registry.lockedBalanceOf(dep.Pharaday.address);
  console.log('maxGasPriceOf', Number(p) / 1e9, 'gwei · locked', Number(l) / 1e18, 'PROS');
}
else {
  console.log('sponsoring', await app.sponsoring(), 'spaces', String(await app.spaceCount()));
  if (a) console.log(Object.fromEntries(Object.entries((await app.spaces(BigInt(a))).toObject()).map(([k, v]) => [k, String(v)])));
}
provider.destroy();
