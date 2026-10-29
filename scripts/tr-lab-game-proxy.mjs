// Dev-only proxy for the translation desk lab (/translate-lab): hosted games refuse to be framed by
// anything but cyoa.cafe (CSP frame-ancestors), so the lab frames http://<sub>.localhost:8093/... and
// this forwards GET/HEAD to https://<sub>.cyoa.cafe/... without the framing headers. Chrome resolves
// *.localhost to the loopback by itself. Read-only: other methods are refused.
// Another device (the phone over WireGuard) has its own loopback behind *.localhost, so given an extra
// address the proxy listens there too: the lab frames http://<addr>:8093/__sub/<sub>/..., the proxy keeps
// <sub> in a cookie and redirects to the bare path, so the game's root-relative paths keep working.
// /__tr/shim.js is served from this checkout (tr_shim.js, re-read per request), so the lab runs the
// shim being worked on, not the deployed one. The shim only obeys a desk on cyoa.cafe or the loopback:
// the served copy also lets in the extra address (the desk opened on the phone).
//   node scripts/tr-lab-game-proxy.mjs [port] [extra address]

import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';

const SHIM = new URL('../tr_shim.js', import.meta.url);

const PORT = Number(process.argv[2] || 8093);
const EXTRA = process.argv[3] || '';
const DROP = ['content-security-policy', 'content-security-policy-report-only', 'x-frame-options'];

function shim() {
  const src = fs.readFileSync(SHIM, 'utf8');
  if (!EXTRA) return src;
  const out = src.replace('127\\.0\\.0\\.1)$/i', () => `127\\.0\\.0\\.1|${EXTRA.replace(/\./g, '\\.')})$/i`);
  if (out === src) console.warn('tr-lab: the shim host check was not found, a desk on', EXTRA, 'will not reach the game');
  return out;
}

function handle(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end('read-only proxy'); return; }
  if (req.url.split('?')[0] === '/__tr/shim.js') {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
    res.end(shim());
    return;
  }
  const host = req.headers.host || '';
  const local = /^([a-z0-9-]+)\.localhost(?::\d+)?$/i.exec(host);
  if (!local) {
    const pick = /^\/__sub\/([a-z0-9-]+)(\/.*)?$/i.exec(req.url);
    if (pick) {
      res.writeHead(302, { 'set-cookie': `trlab_sub=${pick[1]}; Path=/; HttpOnly; SameSite=Lax`, location: pick[2] || '/', 'cache-control': 'no-store' });
      res.end();
      return;
    }
  }
  const sub = local ? local[1] : /(?:^|;\s*)trlab_sub=([a-z0-9-]+)/i.exec(req.headers.cookie || '')?.[1];
  if (!sub) { res.writeHead(400, { 'content-type': 'text/plain' }); res.end(`open http://<subdomain>.localhost:${PORT}/... or /__sub/<subdomain>/...`); return; }
  const target = `${sub}.cyoa.cafe`;
  const headers = { ...req.headers, host: target };
  delete headers.referer;
  delete headers.origin;
  delete headers.cookie;
  const up = https.request({ hostname: target, path: req.url, method: req.method, headers }, (r) => {
    const h = { ...r.headers };
    for (const k of DROP) delete h[k];
    if (h.location) h.location = h.location.replace(/^https:\/\/([a-z0-9-]+)\.cyoa\.cafe/i, (_, s) => (local ? `http://${s}.localhost:${PORT}` : `http://${host}/__sub/${s}`));
    res.writeHead(r.statusCode || 502, h);
    r.pipe(res);
  });
  up.on('error', (e) => { if (!res.headersSent) res.writeHead(502); res.end(String(e)); });
  up.end();
}

for (const addr of ['127.0.0.1', EXTRA].filter(Boolean)) {
  http.createServer(handle).listen(PORT, addr, () => console.log(`tr-lab game proxy: ${addr}:${PORT} → https://<sub>.cyoa.cafe/`));
}
