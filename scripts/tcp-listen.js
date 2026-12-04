#!/usr/bin/env node
// Απλός TCP server για δοκιμές: δείχνει κάθε σύνδεση και κάθε payload που λαμβάνει.
//
// Χρήση:
//   node scripts/tcp-listen.js [port] [--host 0.0.0.0] [--echo] [--reply "κείμενο"]
//
//   --echo            στέλνει πίσω ό,τι λάβει
//   --reply "ACK\n"   στέλνει αυτή την απάντηση σε κάθε πακέτο που λαμβάνει

'use strict';
const net = require('net');

const args = process.argv.slice(2);
let port = 9000;
let host = '0.0.0.0';
let echo = false;
let reply = null;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--host') host = args[++i];
  else if (a === '--echo') echo = true;
  else if (a === '--reply') reply = args[++i].replace(/\\n/g, '\n').replace(/\\r/g, '\r');
  else if (/^\d+$/.test(a)) port = Number(a);
  else {
    console.error('Χρήση: node scripts/tcp-listen.js [port] [--host 0.0.0.0] [--echo] [--reply "..."]');
    process.exit(2);
  }
}

const stamp = () => new Date().toISOString().slice(11, 23);
let nextId = 1;

const server = net.createServer((sock) => {
  const id = nextId++;
  const who = `${sock.remoteAddress}:${sock.remotePort}`;
  let total = 0;
  console.log(`[${stamp()}] #${id} σύνδεση από ${who}`);

  sock.on('data', (chunk) => {
    total += chunk.length;
    const hex = chunk.toString('hex').replace(/(..)/g, '$1 ').trim();
    const ascii = chunk.toString('latin1').replace(/[^\x20-\x7e]/g, '.');
    console.log(`[${stamp()}] #${id} ΕΛΑΒΑ ${chunk.length} bytes\n  hex:   ${hex}\n  ascii: ${ascii}`);
    if (echo) sock.write(chunk);
    if (reply !== null) sock.write(reply);
  });
  sock.on('end', () => console.log(`[${stamp()}] #${id} κλείσιμο από ${who} — σύνολο ${total} bytes`));
  sock.on('error', (err) => console.log(`[${stamp()}] #${id} σφάλμα: ${err.message}`));
});

server.on('error', (err) => {
  console.error(`Δεν ξεκίνησε ο server: ${err.message}`);
  process.exit(1);
});

server.listen(port, host, () => {
  console.log(`Ακούω TCP σε ${host}:${port}${echo ? ' (echo)' : ''}${reply !== null ? ' (reply)' : ''} — Ctrl+C για έξοδο`);
});
