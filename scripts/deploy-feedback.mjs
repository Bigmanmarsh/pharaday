// Deploy Feedback(Pharaday) from the deployer key; adds it to deployments/atlantic-688689.json.
import { Wallet, JsonRpcProvider, ContractFactory } from 'ethers';
import { readFileSync, writeFileSync } from 'node:fs';
import { ATLANTIC } from '../packages/sdk/src/index.js';

const file = new URL('../deployments/atlantic-688689.json', import.meta.url);
const dep = JSON.parse(readFileSync(file, 'utf8'));
if (dep.Feedback) throw new Error('Feedback already deployed: ' + dep.Feedback.address);
const key = readFileSync('C:/hack10/.secrets/deployer.env', 'utf8').match(/^PRIVATE_KEY=(0x[0-9a-fA-F]{64})/m)[1];
const provider = new JsonRpcProvider(ATLANTIC.rpcUrl, 688689, { staticNetwork: true, batchMaxCount: 1 });
const w = new Wallet(key, provider);
const art = JSON.parse(readFileSync(new URL('../contracts/out/Feedback.sol/Feedback.json', import.meta.url), 'utf8'));
const c = await new ContractFactory(art.abi, art.bytecode.object, w).deploy(dep.Pharaday.address, { maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 0n });
const rc = await c.deploymentTransaction().wait();
dep.Feedback = { address: await c.getAddress(), tx: rc.hash, block: rc.blockNumber, gasUsed: rc.gasUsed.toString(), constructorArgs: [dep.Pharaday.address] };
writeFileSync(file, JSON.stringify(dep, null, 2));
console.log('Feedback', dep.Feedback);
provider.destroy();
