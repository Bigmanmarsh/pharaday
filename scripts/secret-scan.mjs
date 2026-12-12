// Fails if any tracked file contains a key from C:\hack10\.secrets, or anything shaped like a
// private key assignment. Run before every push (CI runs the shape check only).
import { execSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
const files = execSync('git ls-files -co --exclude-standard', { encoding: 'utf8' }).split('\n').filter(Boolean);
const secrets = [];
const dir = process.env.SECRETS_DIR || 'C:/hack10/.secrets'; // absent in CI: only the shape check runs
if (existsSync(dir)) for (const f of readdirSync(dir)) {
  for (const m of readFileSync(`${dir}/${f}`, 'utf8').matchAll(/PRIVATE_KEY\w*=(0x)?([0-9a-fA-F]{64})/g)) secrets.push(m[2].toLowerCase());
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
