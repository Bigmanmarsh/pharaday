// Verify TestDollar, Pharaday and Feedback source on the Atlantic explorer (pharosscan, run by SocialScan;
// Etherscan-style API). Standard JSON input comes from forge, so it matches the build exactly.
// API endpoint learned from hackid02/pharos-lanes scripts/verify-explorer.cjs (credit).
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { AbiCoder } from 'ethers';

const API = 'https://api.socialscan.io/pharos-atlantic-testnet/v1/explorer/command_api/contract';
const COMPILER = 'v0.8.24+commit.e11b9ed9';
const dep = JSON.parse(readFileSync(new URL('../deployments/atlantic-688689.json', import.meta.url), 'utf8'));
const forge = process.env.FORGE || `${process.env.USERPROFILE}/.foundry/bin/forge.exe`;
const targets = [
  { name: 'TestDollar', address: dep.TestDollar.address, args: '' },
  { name: 'Pharaday', address: dep.Pharaday.address, args: AbiCoder.defaultAbiCoder().encode(['address', 'address'], dep.Pharaday.constructorArgs).slice(2) },
  ...(dep.Feedback ? [{ name: 'Feedback', address: dep.Feedback.address, args: AbiCoder.defaultAbiCoder().encode(['address'], dep.Feedback.constructorArgs).slice(2) }] : []),
];
for (const t of targets.filter((x) => !process.argv[2] || x.name === process.argv[2])) {
  const input = execSync(`"${forge}" verify-contract ${t.address} src/${t.name}.sol:${t.name} --show-standard-json-input`, { cwd: new URL('../contracts/', import.meta.url), encoding: 'utf8' });
  const body = new URLSearchParams({
    module: 'contract', action: 'verifysourcecode', contractaddress: t.address, sourceCode: input,
    codeformat: 'solidity-standard-json-input', contractname: `src/${t.name}.sol:${t.name}`, compilerversion: COMPILER,
  });
  if (t.args) { body.set('constructorArguements', t.args); body.set('constructorArguments', t.args); } // an empty value got HTTP 403 (WAF)
  const res = await fetch(API, { method: "POST", body }); const txt = await res.text(); let j; try { j = JSON.parse(txt); } catch { j = { http: res.status, raw: txt.slice(0, 300) }; }
  console.log(t.name, t.address, '→', JSON.stringify(j));
  if (j.status === '1' && j.result) {
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 4000));
      const s = await (await fetch(`${API}?module=contract&action=checkverifystatus&guid=${encodeURIComponent(j.result)}`)).json().catch(() => ({}));
      console.log('  status:', JSON.stringify(s));
      if (s.status === '1' || /fail|already|unable/i.test(s.result ?? '')) break;
    }
  }
}
