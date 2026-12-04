#!/usr/bin/env node
// Στέλνει ένα payload σε server μέσω TCP και αναφέρει αν η σύνδεση/αποστολή πέτυχε
// και αν ο server απάντησε.
//
// Χρήση:
//   node scripts/tcp-send.js <host> <port> [επιλογές]
//
// Payload (ένα από αυτά, προεπιλογή: "ping\n"):
//   --text "κείμενο"     απλό κείμενο (UTF-8). Υποστηρίζει \n, \r, \t
//   --hex "de ad be ef"  bytes σε δεκαεξαδική μορφή (κενά/":" επιτρέπονται)
//   --file payload.bin   περιεχόμενο αρχείου όπως είναι
//
// Άλλες επιλογές:
//   --timeout 3000       ms αναμονής για σύνδεση και απάντηση (προεπιλογή 3000)
//   --repeat 1           πόσες φορές να σταλεί το payload στην ίδια σύνδεση
//   --no-wait            κλείνει αμέσως μετά την αποστολή, χωρίς αναμονή απάντησης

'use strict';
const net = require('net');
const fs = require('fs');

function usage(msg) {
  if (msg) console.error(`Σφάλμα: ${msg}\n`);
  console.error('Χρήση: node scripts/tcp-send.js <host> <port> [--text "..." | --hex "..." | --file path] [--timeout ms] [--repeat n] [--no-wait]');
  process.exit(2);
}

function parseArgs(argv) {
  const opts = { timeout: 3000, repeat: 1, wait: true };
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => (i + 1 < argv.length ? argv[++i] : usage(`λείπει τιμή για ${a}`));
    if (a === '--text') opts.text = next();
    else if (a === '--hex') opts.hex = next();
    else if (a === '--file') opts.file = next();
    else if (a === '--timeout') opts.timeout = Number(next());
    else if (a === '--repeat') opts.repeat = Number(next());
    else if (a === '--no-wait') opts.wait = false;
    else if (a === '-h' || a === '--help') usage();
    else if (a.startsWith('--')) usage(`άγνωστη επιλογή ${a}`);
    else pos.push(a);
  }
  if (pos.length !== 2) usage('χρειάζονται host και port');
  opts.host = pos[0];
  opts.port = Number(pos[1]);
  if (!Number.isInteger(opts.port) || opts.port < 1 || opts.port > 65535) usage('μη έγκυρο port');
  if (!(opts.timeout > 0)) usage('μη έγκυρο timeout');
  if (!Number.isInteger(opts.repeat) || opts.repeat < 1) usage('μη έγκυρο repeat');
  if ([opts.text, opts.hex, opts.file].filter((v) => v !== undefined).length > 1) {
    usage('δώσε μόνο ένα από --text, --hex, --file');
  }
  return opts;
}

function buildPayload(opts) {
  if (opts.hex !== undefined) {
    const clean = opts.hex.replace(/0x/gi, '').replace(/[\s:,-]/g, '');
    if (!/^[0-9a-fA-F]*$/.test(clean) || clean.length % 2) usage('μη έγκυρο hex payload');
    return Buffer.from(clean, 'hex');
  }
  if (opts.file !== undefined) return fs.readFileSync(opts.file);
  const text = opts.text !== undefined ? opts.text : 'ping\\n';
  const unescaped = text.replace(/\\(n|r|t|\\)/g, (_, c) => ({ n: '\n', r: '\r', t: '\t', '\\': '\\' })[c]);
  return Buffer.from(unescaped, 'utf8');
}

function preview(buf, max = 256) {
  const slice = buf.subarray(0, max);
  const hex = slice.toString('hex').replace(/(..)/g, '$1 ').trim();
  const ascii = slice.toString('latin1').replace(/[^\x20-\x7e]/g, '.');
  return `  hex:   ${hex}${buf.length > max ? ' …' : ''}\n  ascii: ${ascii}${buf.length > max ? '…' : ''}`;
}

const opts = parseArgs(process.argv.slice(2));
const payload = buildPayload(opts);
const t0 = Date.now();
const ms = () => `${Date.now() - t0} ms`;
let received = Buffer.alloc(0);
let connected = false;
let finished = false;

console.log(`→ Σύνδεση σε ${opts.host}:${opts.port} (timeout ${opts.timeout} ms)…`);
console.log(`→ Payload: ${payload.length} bytes × ${opts.repeat}\n${preview(payload)}`);

const sock = net.createConnection({ host: opts.host, port: opts.port });
sock.setTimeout(opts.timeout);

function finish(code, msg) {
  if (finished) return;
  finished = true;
  if (msg) console.log(msg);
  if (received.length) {
    console.log(`← Απάντηση server: ${received.length} bytes\n${preview(received)}`);
  }
  console.log(`\nΑΠΟΤΕΛΕΣΜΑ: ${code === 0 ? 'OK' : 'ΑΠΟΤΥΧΙΑ'}`);
  sock.destroy();
  process.exit(code);
}

sock.on('connect', () => {
  connected = true;
  console.log(`✓ Συνδέθηκε (${ms()}) — ο server ακούει στη θύρα ${opts.port}`);
  for (let i = 0; i < opts.repeat; i++) sock.write(payload);
  sock.write(Buffer.alloc(0), () => {
    console.log(`✓ Στάλθηκαν ${payload.length * opts.repeat} bytes (${ms()})`);
    if (!opts.wait) {
      sock.once('close', () => finish(0, '(--no-wait: δεν περιμένουμε απάντηση)'));
      sock.end();
    } else {
      console.log(`… Αναμονή απάντησης έως ${opts.timeout} ms`);
    }
  });
});

sock.on('data', (chunk) => {
  received = Buffer.concat([received, chunk]);
  // Ανανεώνει το timeout ώστε να μαζευτεί όλη η απάντηση.
  sock.setTimeout(Math.min(opts.timeout, 500));
});

sock.on('timeout', () => {
  if (!connected) return finish(1, `✗ Timeout σύνδεσης (${ms()}) — ο host δεν απαντά ή firewall κόβει τη θύρα`);
  if (received.length) return finish(0, `✓ Ο server απάντησε (${ms()})`);
  finish(0, `• Καμία απάντηση σε ${opts.timeout} ms. Το payload παραδόθηκε στο TCP του server, αλλά η εφαρμογή δεν απάντησε (μπορεί να είναι φυσιολογικό).`);
});

sock.on('end', () => {
  finish(0, `• Ο server έκλεισε τη σύνδεση (${ms()})`);
});

sock.on('error', (err) => {
  const hints = {
    ECONNREFUSED: 'ο host είναι προσβάσιμος, αλλά τίποτα δεν ακούει σε αυτή τη θύρα',
    ECONNRESET: 'ο server έκλεισε απότομα τη σύνδεση (ίσως απέρριψε το payload)',
    EHOSTUNREACH: 'ο host δεν είναι προσβάσιμος από αυτό το δίκτυο',
    ENETUNREACH: 'δεν υπάρχει διαδρομή δικτύου προς τον host',
    ENOTFOUND: 'το όνομα host δεν βρέθηκε (DNS)',
    ETIMEDOUT: 'timeout σύνδεσης',
  };
  const hint = hints[err.code] ? ` — ${hints[err.code]}` : '';
  finish(connected && err.code === 'ECONNRESET' ? 0 : 1, `✗ ${err.code || 'Σφάλμα'}: ${err.message}${hint}`);
});
