// Bundles the app with esbuild into dist/. `--serve` runs a local server that also answers /api/*
// with the same handlers Vercel runs, so the whole flow can be tested locally.
import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';

mkdirSync('dist', { recursive: true });
cpSync('public', 'dist', { recursive: true });
await build({ entryPoints: ['src/main.js'], bundle: true, format: 'esm', minify: true, sourcemap: true, outfile: 'dist/app.js', target: 'es2020' });
console.log('built dist/');

if (process.argv.includes('--serve')) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.map': 'application/json', '.png': 'image/png' };
  createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) {
      const name = url.pathname.slice(5);
      const mod = await import(`./api/${name}.js?t=${Date.now()}`);
      let body = '';
      for await (const c of req) body += c;
      req.body = body ? JSON.parse(body) : {};
      res.status = (c) => { res.statusCode = c; return res; };
      res.json = (o) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
      return mod.default(req, res);
    }
    let p = join('dist', url.pathname === '/' ? 'index.html' : url.pathname);
    if (!existsSync(p)) p = join('dist', 'index.html');
    res.setHeader('content-type', types[extname(p)] || 'application/octet-stream');
    res.end(readFileSync(p));
  }).listen(5173, () => console.log('http://localhost:5173'));
}
