// Local dev/production-like server. Mirrors what Vercel does: static files from
// /public, /api/* handlers, and /room/:code -> index.html. Zero dependencies.
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
const pub = path.join(root, 'public');
const PORT = Number(process.env.PORT || 3000);

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8',
};

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return undefined;
  try { return JSON.parse(raw); } catch { return raw; }
}

function decorate(res) {
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (obj) => { res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(obj)); };
}

const server = http.createServer(async (req, res) => {
  decorate(res);
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) {
      const name = url.pathname.slice(5).replace(/[^a-z0-9_-]/gi, '');
      const file = path.join(root, 'api', `${name}.js`);
      try { await stat(file); } catch { return res.status(404).json({ error: 'Not found' }); }
      req.query = Object.fromEntries(url.searchParams);
      req.body = req.method === 'POST' ? await readBody(req) : undefined;
      const mod = await import(pathToFileURL(file).href);
      return await mod.default(req, res);
    }

    let rel = decodeURIComponent(url.pathname);
    if (/^\/room\/[^/]+\/?$/.test(rel) || rel === '/') rel = '/index.html';
    const file = path.normalize(path.join(pub, rel));
    if (!file.startsWith(pub)) return res.status(403).end('Forbidden');
    let data;
    try { data = await readFile(file); } catch { return res.status(404).end('Not found'); }
    res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.end(data);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.status(500).json({ error: 'Server error' });
  }
});

server.listen(PORT, () => console.log(`Kachuful running at http://localhost:${PORT}`));
