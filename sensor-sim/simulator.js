#!/usr/bin/env node
// Προσομοιωτής αισθητήρων IoT: στέλνει περιοδικά fake μετρήσεις μέσω TCP.
//
// Χρήση:
//   node sensor-sim/simulator.js [config.json] [--once] [--dry-run]
//
//   config.json  αρχείο ρυθμίσεων (προεπιλογή: sensor-sim/sensors.json)
//   --once       στέλνει μία φορά από κάθε αισθητήρα και τερματίζει
//   --dry-run    δείχνει τα payload χωρίς να τα στέλνει
//
// Πρότυπο payload: κείμενο με πεδία {{όνομα}}.
//   Ενσωματωμένα: {{id}} {{seq}} {{ts}} (unix sec) {{ts_ms}} {{iso}}
//   Δικά σου: ορίζονται στο "fields" του αισθητήρα (βλ. sensors.example.json).
// Αν "format": "hex", το πρότυπο είναι hex και τα πεδία γράφονται ως bytes
// (ορίζεις "bytes", "scale", "signed", "endian" ανά πεδίο).

'use strict';
const net = require('net');
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const once = args.includes('--once');
const dryRun = args.includes('--dry-run');
const configPath = args.find((a) => !a.startsWith('--')) || path.join(__dirname, 'sensors.json');

let config;
try {
  config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
} catch (err) {
  console.error(`Δεν διαβάστηκε το ${configPath}: ${err.message}`);
  console.error('Αντέγραψε το sensor-sim/sensors.example.json σε sensor-sim/sensors.json και προσάρμοσέ το.');
  process.exit(1);
}

const defaults = {
  host: config.host,
  port: config.port,
  intervalSeconds: config.intervalSeconds ?? 3600,
  timeoutMs: config.timeoutMs ?? 5000,
  waitForReply: config.waitForReply ?? true,
};
if (!defaults.host || !defaults.port) {
  console.error('Λείπει "host" ή "port" στο config.');
  process.exit(1);
}
if (!Array.isArray(config.sensors) || !config.sensors.length) {
  console.error('Το config δεν έχει "sensors".');
  process.exit(1);
}

const stamp = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const log = (sensor, msg) => console.log(`[${stamp()}] [${sensor.id}] ${msg}`);

// ---------- Παραγωγή τιμών ----------
// Κάθε πεδίο κάνει "random walk" μέσα στο [min, max] ώστε οι τιμές να μοιάζουν ρεαλιστικές.
function initField(def) {
  const min = def.min ?? 0;
  const max = def.max ?? 100;
  return { value: def.start ?? min + Math.random() * (max - min) };
}

function nextValue(def, state) {
  if (def.value !== undefined) return def.value; // σταθερή τιμή
  if (Array.isArray(def.choices)) return def.choices[Math.floor(Math.random() * def.choices.length)];
  const min = def.min ?? 0;
  const max = def.max ?? 100;
  const step = def.step ?? (max - min) * 0.05;
  let v = state.value + (Math.random() * 2 - 1) * step;
  if (v < min) v = min + (min - v);
  if (v > max) v = max - (v - max);
  v = Math.min(max, Math.max(min, v));
  state.value = v;
  const decimals = def.decimals ?? 0;
  return Number(v.toFixed(decimals));
}

function toHex(value, def) {
  const bytes = def.bytes ?? 2;
  const scaled = Math.round(Number(value) * (def.scale ?? 1));
  const buf = Buffer.alloc(bytes);
  const le = def.endian === 'le';
  if (bytes > 6) usageError(`το πεδίο ${def._name} έχει πάνω από 6 bytes`);
  if (def.signed) le ? buf.writeIntLE(scaled, 0, bytes) : buf.writeIntBE(scaled, 0, bytes);
  else le ? buf.writeUIntLE(Math.max(0, scaled), 0, bytes) : buf.writeUIntBE(Math.max(0, scaled), 0, bytes);
  return buf.toString('hex');
}

function usageError(msg) {
  console.error(`Σφάλμα config: ${msg}`);
  process.exit(1);
}

// Έτοιμοι τύποι συσκευών (πλήρες πλαίσιο κατασκευαστή αντί για πρότυπο).
const DEVICES = {
  'em400-mud': require('./devices/em400-mud'),
};
const DEVICE_FIELDS = {
  'em400-mud': {
    battery: { min: 60, max: 100, step: 0.3, decimals: 0 },
    temperature: { min: 8, max: 32, step: 0.6, decimals: 1 },
    distance: { min: 300, max: 3500, step: 120, decimals: 0 },
    position: { value: 'normal' },
  },
};

function deviceFields(sensor) {
  const base = DEVICE_FIELDS[sensor.type] || {};
  const merged = {};
  for (const [k, v] of Object.entries(base)) merged[k] = { ...v, ...(sensor.fields?.[k] || {}) };
  return { ...(sensor.fields || {}), ...merged };
}

function buildDeviceFrame(sensor, st) {
  const dev = DEVICES[sensor.type];
  const values = {};
  for (const [name, def] of Object.entries(st.defs)) values[name] = nextValue(def, st.fields[name]);
  try {
    const buf = dev.encodeFrame(sensor.device || {}, st.seq - 1, values);
    return { buf, values };
  } catch (err) {
    usageError(`αισθητήρας ${sensor.id}: ${err.message}`);
  }
}

function buildPayload(sensor, st) {
  st.seq += 1;
  if (sensor.type) return buildDeviceFrame(sensor, st);
  const now = new Date();
  const hex = sensor.format === 'hex';
  const builtins = {
    id: sensor.id,
    seq: st.seq,
    ts: Math.floor(now.getTime() / 1000),
    ts_ms: now.getTime(),
    iso: now.toISOString(),
  };
  const values = {};
  const filled = sensor.payload.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name) => {
    let def = sensor.fields?.[name];
    let v;
    if (def) {
      def._name = name;
      v = nextValue(def, st.fields[name]);
      values[name] = v;
    } else if (name in builtins) {
      v = builtins[name];
      def = (sensor.builtinHex && sensor.builtinHex[name]) || { bytes: name === 'ts' ? 4 : 2 };
    } else {
      usageError(`άγνωστο πεδίο {{${name}}} στον αισθητήρα ${sensor.id}`);
    }
    if (!hex) return String(v);
    if (name === 'id' && typeof v === 'string' && /^[0-9a-fA-F]+$/.test(v)) return v;
    return toHex(v, def);
  });
  let buf;
  if (hex) {
    const clean = filled.replace(/[\s:]/g, '');
    if (!/^[0-9a-fA-F]*$/.test(clean) || clean.length % 2) usageError(`μη έγκυρο hex payload στον ${sensor.id}: ${clean}`);
    buf = Buffer.from(clean, 'hex');
  } else {
    const text = filled.replace(/\\(n|r|t)/g, (_, c) => ({ n: '\n', r: '\r', t: '\t' })[c]);
    buf = Buffer.from(text, 'utf8');
  }
  return { buf, values };
}

// ---------- Αποστολή ----------
function send(sensor, buf) {
  const opts = { ...defaults, ...sensor };
  return new Promise((resolve) => {
    let reply = Buffer.alloc(0);
    let done = false;
    const sock = net.createConnection({ host: opts.host, port: opts.port });
    sock.setTimeout(opts.timeoutMs);
    const finish = (ok, msg) => {
      if (done) return;
      done = true;
      sock.destroy();
      resolve({ ok, msg, reply });
    };
    sock.on('connect', () => {
      sock.write(buf, () => {
        if (!opts.waitForReply) {
          sock.once('close', () => finish(true, 'στάλθηκε'));
          sock.end();
        }
      });
    });
    sock.on('data', (d) => {
      reply = Buffer.concat([reply, d]);
      sock.setTimeout(500);
    });
    sock.on('timeout', () => {
      if (sock.connecting) return finish(false, 'timeout σύνδεσης');
      finish(true, reply.length ? 'απάντησε' : 'στάλθηκε, καμία απάντηση');
    });
    sock.on('end', () => finish(true, reply.length ? 'απάντησε και έκλεισε' : 'ο server έκλεισε τη σύνδεση'));
    sock.on('error', (e) => finish(false, `${e.code || 'σφάλμα'}: ${e.message}`));
  });
}

const show = (buf) => {
  const ascii = buf.toString('latin1');
  return /^[\x20-\x7e\r\n\t]*$/.test(ascii)
    ? JSON.stringify(ascii)
    : buf.toString('hex').replace(/(..)/g, '$1 ').trim();
};

async function tick(sensor, st) {
  const { buf, values } = buildPayload(sensor, st);
  const vals = Object.entries(values).map(([k, v]) => `${k}=${v}`).join(' ');
  if (dryRun) {
    log(sensor, `#${st.seq} (dry-run) ${vals} → ${buf.length} bytes: ${show(buf)}`);
    return;
  }
  const r = await send(sensor, buf);
  const replyText = r.reply.length ? ` | απάντηση: ${show(r.reply)}` : '';
  log(sensor, `#${st.seq} ${r.ok ? '✓' : '✗'} ${r.msg} | ${vals} | ${buf.length} bytes: ${show(buf)}${replyText}`);
}

// ---------- Χρονοπρογραμματισμός ----------
const enabled = config.sensors.filter((s) => s.enabled !== false);
const tasks = [];
console.log(
  `Προσομοιωτής: ${enabled.length} αισθητήρες → ${defaults.host}:${defaults.port}` +
    `${once ? ' (μία φορά)' : `, κάθε ${defaults.intervalSeconds}s`}${dryRun ? ' [DRY-RUN]' : ''}`
);

enabled.forEach((sensor, i) => {
  if (!sensor.id) usageError(`ο αισθητήρας #${i + 1} χρειάζεται "id"`);
  if (sensor.type && !DEVICES[sensor.type]) usageError(`άγνωστος τύπος "${sensor.type}" (διαθέσιμοι: ${Object.keys(DEVICES).join(', ')})`);
  if (!sensor.type && !sensor.payload) usageError(`ο αισθητήρας ${sensor.id} χρειάζεται "payload" ή "type"`);
  const defs = sensor.type ? deviceFields(sensor) : sensor.fields || {};
  const st = { seq: 0, fields: {}, defs };
  for (const [name, def] of Object.entries(defs)) st.fields[name] = initField(def);
  const interval = (sensor.intervalSeconds ?? defaults.intervalSeconds) * 1000;
  // Μικρή καθυστέρηση ανάμεσα στους αισθητήρες ώστε να μη στέλνουν όλοι ταυτόχρονα.
  const offset = once ? 0 : (config.staggerSeconds ?? 2) * 1000 * i;
  tasks.push(
    new Promise((resolve) => {
      setTimeout(async () => {
        await tick(sensor, st);
        if (once) return resolve();
        setInterval(() => tick(sensor, st), interval);
      }, offset);
    })
  );
});

if (once) Promise.all(tasks).then(() => process.exit(0));
process.on('SIGINT', () => {
  console.log('\nΤερματισμός.');
  process.exit(0);
});
