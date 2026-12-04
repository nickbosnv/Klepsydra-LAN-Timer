'use strict';
// Milesight EM400-MUD (NB-IoT / Cat-M): πλαίσιο δεδομένων για TCP/UDP.
// Μορφή κατά την τεκμηρίωση της Milesight (SensorDecoders, em-series/em400-mud, "NB-IoT Data Frame"):
//
//  START FLAG 1B | ID 2B | LENGTH 2B | FLAG 1B | FRAME COUNT 2B | PROTOCOL 1B |
//  FIRMWARE 4B (ASCII) | HARDWARE 4B (ASCII) | SN 16B | IMEI 15B | IMSI 15B | ICCID 20B (ASCII) |
//  CSQ 1B | SENSOR PAYLOAD LENGTH 2B | SENSOR PAYLOAD (κανάλι, τύπος, τιμή)
//
// Οι αριθμοί της επικεφαλίδας είναι big-endian. Το LENGTH μετράει τα bytes μετά το πεδίο LENGTH
// (σύνολο − 5). Οι τιμές των μετρήσεων είναι little-endian.

const HEADER_LEN = 86;

function ascii(value, len, name) {
  const s = String(value ?? '');
  if (s.length !== len) throw new Error(`το "${name}" πρέπει να έχει ακριβώς ${len} χαρακτήρες (έχει ${s.length}: "${s}")`);
  return Buffer.from(s, 'latin1');
}

// Bytes μετρήσεων (κανάλι, τύπος, τιμή).
function encodeReadings(r) {
  const parts = [];
  if (r.battery !== undefined) parts.push(Buffer.from([0x01, 0x75, Math.round(r.battery) & 0xff]));
  if (r.temperature !== undefined) {
    const b = Buffer.alloc(4);
    b[0] = r.temperature_alarm === undefined ? 0x03 : 0x83;
    b[1] = 0x67;
    b.writeInt16LE(Math.round(r.temperature * 10), 2);
    parts.push(r.temperature_alarm === undefined ? b : Buffer.concat([b, Buffer.from([r.temperature_alarm ? 1 : 0])]));
  }
  if (r.distance !== undefined) {
    const b = Buffer.alloc(4);
    b[0] = r.distance_alarm === undefined ? 0x04 : 0x84;
    b[1] = 0x82;
    b.writeUInt16LE(Math.round(r.distance), 2);
    parts.push(r.distance_alarm === undefined ? b : Buffer.concat([b, Buffer.from([r.distance_alarm ? 1 : 0])]));
  }
  if (r.position !== undefined) {
    const tilt = r.position === 'tilt' || r.position === 1;
    parts.push(Buffer.from([0x05, 0x00, tilt ? 1 : 0]));
  }
  return Buffer.concat(parts);
}

function encodeFrame(dev, frameCnt, readings) {
  const data = encodeReadings(readings);
  const h = Buffer.alloc(HEADER_LEN);
  let o = 0;
  h.writeUInt8(dev.startFlag ?? 0x02, o); o += 1;
  h.writeUInt16BE(dev.frameId ?? 0x0001, o); o += 2;
  h.writeUInt16BE(HEADER_LEN - 5 + data.length, o); o += 2;
  h.writeUInt8(dev.flag ?? 0x00, o); o += 1;
  h.writeUInt16BE(frameCnt & 0xffff, o); o += 2;
  h.writeUInt8(dev.protocolVersion ?? 0x01, o); o += 1;
  for (const [key, len] of [['firmware', 4], ['hardware', 4], ['sn', 16], ['imei', 15], ['imsi', 15], ['iccid', 20]]) {
    ascii(dev[key], len, key).copy(h, o);
    o += len;
  }
  h.writeUInt8(dev.csq ?? 20, o); o += 1;
  h.writeUInt16BE(data.length, o); o += 2;
  return Buffer.concat([h, data]);
}

// Αποκωδικοποίηση, για έλεγχο και για τα logs.
function decodeFrame(buf) {
  let o = 0;
  const u8 = () => buf.readUInt8(o++);
  const u16 = () => { const v = buf.readUInt16BE(o); o += 2; return v; };
  const str = (n) => { const v = buf.toString('latin1', o, o + n); o += n; return v; };
  const f = {
    startFlag: u8(), id: u16(), length: u16(), flag: u8(), frameCnt: u16(), protocolVersion: u8(),
    firmware: str(4), hardware: str(4), sn: str(16), imei: str(15), imsi: str(15), iccid: str(20),
    csq: u8(), dataLength: u16(),
  };
  const end = o + f.dataLength;
  const d = {};
  while (o < end) {
    const ch = u8();
    const type = u8();
    if (ch === 0x01 && type === 0x75) d.battery = u8();
    else if ((ch === 0x03 || ch === 0x83) && type === 0x67) {
      d.temperature = buf.readInt16LE(o) / 10; o += 2;
      if (ch === 0x83) d.temperature_alarm = u8();
    } else if ((ch === 0x04 || ch === 0x84) && type === 0x82) {
      d.distance = buf.readUInt16LE(o); o += 2;
      if (ch === 0x84) d.distance_alarm = u8();
    } else if (ch === 0x05 && type === 0x00) d.position = u8() ? 'tilt' : 'normal';
    else if (ch === 0x06 && type === 0x88) {
      d.latitude = buf.readInt32LE(o) / 1e6; d.longitude = buf.readInt32LE(o + 4) / 1e6; o += 8;
      d.motion = u8();
    } else { d.unknown = `${ch.toString(16)}/${type.toString(16)}`; break; }
  }
  f.data = d;
  f.lengthOk = f.length === buf.length - 5;
  return f;
}

module.exports = { encodeFrame, decodeFrame, encodeReadings, HEADER_LEN };
