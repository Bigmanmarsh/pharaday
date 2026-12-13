// Fails if any tracked file contains a key from C:\hack10\.secrets, or anything shaped like a
// private key assignment. Run before every push (CI runs the shape check only).
import { execSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
const files = execSync('git ls-files -co --exclude-standard', { encoding: 'utf8' }).split('\n').filter(Boolean);
const secrets = [];
const dir = process.env.SECRETS_DIR || 'C:/hack10/.secrets'; // absent in CI: only the shape check runs
if (existsSync(dir)) for (const f of readdirSync(dir)) {
  const text = readFileSync(`${dir}/${f}`, 'utf8');
  // every 32-byte hex value (any *KEY* name: PRIVATE_KEY_A, MEMBER_KEY, INVITE_KEY, …)
  for (const m of text.matchAll(/^\w*KEY\w*=(0x)?([0-9a-fA-F]{64})\s*$/gm)) secrets.push(m[2].toLowerCase());
  // other secret values (RPC URLs with API keys, codes); public ADDRESS lines are skipped
  for (const m of text.matchAll(/^(\w+)=(\S{12,})\s*$/gm)) if (!/ADDRESS/.test(m[1]) && !/^https:\/\/atlantic\.dplabs-internal\.com\/?$/i.test(m[2]) && !/^(0x)?[0-9a-fA-F]{64}$/.test(m[2])) secrets.push(m[2].toLowerCase());
}
const shape = /(PRIVATE_KEY|privateKey|secret)\s*[:=]\s*['"]?(0x)?[0-9a-fA-F]{64}/;
let bad = 0;
for (const f of files) {
  let t; try { t = readFileSync(f, 'utf8'); } catch { continue; }
  const low = t.toLowerCase();
  for (const s of secrets) if (low.includes(s)) { console.error(`SECRET from .secrets found in ${f}`); bad++; }
  if (shape.test(t)) { console.error(`key-shaped assignment in ${f}`); bad++; }
}
console.log(`secret scan: ${files.length} files, ${secrets.length} known keys checked, ${bad} problems`);
process.exit(bad ? 1 : 0);
