// Dev-only: makes a lab server that listens on 127.0.0.1 reachable on one more address too (the
// WireGuard one, for the phone) by piping TCP, websockets included (Vite HMR). Give a specific address,
// never 0.0.0.0: the dev server proxies /api to the live site.
//   node scripts/tr-lab-expose.mjs [--no-ws] <address> <port>...
// --no-ws refuses websocket upgrades. Vite's HMR socket over the phone's WireGuard path drops about
// once a minute and the Vite client answers every drop with location.reload(); a socket that never
// opens is just logged, so the page stays put (no live code updates on the phone – refresh by hand).

import net from 'node:net';

const args = process.argv.slice(2);
const noWs = args[0] === '--no-ws';
const [addr, ...ports] = noWs ? args.slice(1) : args;
if (!addr || !ports.length) {
  console.error('usage: node scripts/tr-lab-expose.mjs [--no-ws] <address> <port>...');
  process.exit(2);
}
for (const port of ports.map(Number)) {
  net.createServer((c) => {
    // 'localhost' + autoSelectFamily: Vite may listen on [::1] only, Go on 127.0.0.1
    const up = net.connect({ port, host: 'localhost', autoSelectFamily: true });
    const end = () => { c.destroy(); up.destroy(); };
    c.on('error', end);
    up.on('error', end);
    if (!noWs) { c.pipe(up).pipe(c); return; }
    // first chunk = request head: a websocket upgrade gets a plain 403 and the connection closes
    c.once('data', (head) => {
      if (/^upgrade:\s*websocket/im.test(head.toString('latin1'))) {
        c.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
        up.destroy();
        return;
      }
      up.write(head);
      c.pipe(up).pipe(c);
    });
  }).listen(port, addr, () => console.log(`tr-lab: ${addr}:${port} → localhost:${port}${noWs ? ' (no websockets)' : ''}`));
}
