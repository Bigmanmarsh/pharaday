// Makes a fresh key the same way the browser app does (ethers Wallet.createRandom).
// Writes it to C:\hack10\.secrets\<name>.env and prints only the address.
import { Wallet } from 'ethers';
import { writeFileSync, existsSync } from 'node:fs';
const name = process.argv[2];
const file = `C:/hack10/.secrets/${name}.env`;
if (!name) throw new Error('usage: node new-key.mjs <name>');
if (existsSync(file)) throw new Error(`${file} exists, refusing to overwrite`);
const w = Wallet.createRandom();
writeFileSync(file, `# ${name} key. NEVER commit, NEVER paste in chat.\nPRIVATE_KEY=${w.privateKey}\nADDRESS=${w.address}\n`);
console.log(w.address);
