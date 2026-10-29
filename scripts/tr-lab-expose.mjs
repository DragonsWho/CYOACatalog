// Dev-only: makes a lab server that listens on 127.0.0.1 reachable on one more address too (the
// WireGuard one, for the phone) by piping TCP, websockets included (Vite HMR). Give a specific address,
// never 0.0.0.0: the dev server proxies /api to the live site.
//   node scripts/tr-lab-expose.mjs <address> <port>...

import net from 'node:net';

const [addr, ...ports] = process.argv.slice(2);
if (!addr || !ports.length) {
  console.error('usage: node scripts/tr-lab-expose.mjs <address> <port>...');
  process.exit(2);
}
for (const port of ports.map(Number)) {
  net.createServer((c) => {
    const up = net.connect(port, '127.0.0.1');
    const end = () => { c.destroy(); up.destroy(); };
    c.on('error', end);
    up.on('error', end);
    c.pipe(up).pipe(c);
  }).listen(port, addr, () => console.log(`tr-lab: ${addr}:${port} → 127.0.0.1:${port}`));
}
