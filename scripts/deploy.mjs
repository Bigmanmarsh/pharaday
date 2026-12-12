// Deploy TestDollar + Pharaday to Atlantic from the deployer key in C:\hack10\.secrets, then link them.
// Writes deployments/atlantic-688689.json. Run: forge build (in contracts/) first.
import { Wallet, JsonRpcProvider, ContractFactory, Contract } from 'ethers';
import { readFileSync, writeFileSync } from 'node:fs';
import { ATLANTIC } from '../packages/sdk/src/index.js';

const key = readFileSync('C:/hack10/.secrets/deployer.env', 'utf8').match(/^PRIVATE_KEY=(0x[0-9a-fA-F]{64})/m)[1];
const provider = new JsonRpcProvider(ATLANTIC.rpcUrl, 688689, { staticNetwork: true, batchMaxCount: 1 });
const w = new Wallet(key, provider);
const art = (n) => JSON.parse(readFileSync(new URL(`../contracts/out/${n}.sol/${n}.json`, import.meta.url), 'utf8'));
const fee = { maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 0n }; // 2x base fee (base is 1 gwei)

const out = { network: 'Pharos Atlantic', chainId: 688689, deployer: w.address, at: new Date().toISOString() };
const balBefore = await provider.getBalance(w.address);

const td = art('TestDollar');
const dollar = await new ContractFactory(td.abi, td.bytecode.object, w).deploy(fee);
const dRc = await dollar.deploymentTransaction().wait();
out.TestDollar = { address: await dollar.getAddress(), tx: dRc.hash, block: dRc.blockNumber, gasUsed: dRc.gasUsed.toString() };
console.log('TestDollar', out.TestDollar);

const ph = art('Pharaday');
const app = await new ContractFactory(ph.abi, ph.bytecode.object, w).deploy(out.TestDollar.address, ATLANTIC.sponsorRegistry, fee);
const aRc = await app.deploymentTransaction().wait();
out.Pharaday = { address: await app.getAddress(), tx: aRc.hash, block: aRc.blockNumber, gasUsed: aRc.gasUsed.toString(), constructorArgs: [out.TestDollar.address, ATLANTIC.sponsorRegistry] };
console.log('Pharaday', out.Pharaday);

const link = await new Contract(out.TestDollar.address, td.abi, w).setOperator(out.Pharaday.address, fee);
const lRc = await link.wait();
out.setOperator = { tx: lRc.hash, block: lRc.blockNumber };
out.costWei = (balBefore - (await provider.getBalance(w.address))).toString();
writeFileSync(new URL('../deployments/atlantic-688689.json', import.meta.url), JSON.stringify(out, null, 2));
console.log('done, cost wei', out.costWei);
provider.destroy();
