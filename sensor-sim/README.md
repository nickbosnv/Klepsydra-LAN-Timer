# Προσομοιωτής αισθητήρων (TCP)

Στέλνει fake μετρήσεις από πολλούς αισθητήρες σε TCP server, περιοδικά (προεπιλογή: κάθε 1 ώρα). Χρειάζεται μόνο Node.js 18+.

## Γρήγορη εκκίνηση
```bash
cp sensor-sim/sensors.example.json sensor-sim/sensors.json   # (Windows: copy)
node sensor-sim/simulator.js --once --dry-run   # δες τα payload χωρίς αποστολή
node sensor-sim/simulator.js --once             # μία αποστολή από κάθε αισθητήρα
node sensor-sim/simulator.js                    # συνεχής λειτουργία (κάθε intervalSeconds)
```

## Ρυθμίσεις (`sensors.json`)
- `host`, `port`: ο server. `intervalSeconds`: κάθε πόσο στέλνει (3600 = 1 ώρα, και ανά αισθητήρα).
- `staggerSeconds`: καθυστέρηση ανάμεσα στους αισθητήρες ώστε να μη στέλνουν ταυτόχρονα.
- `waitForReply`: αν περιμένει απάντηση από τον server πριν κλείσει τη σύνδεση.
- `sensors[]`: κάθε αισθητήρας έχει `id`, `format` (`text` ή `hex`), `payload` (πρότυπο) και `fields`.
  Βάλε `"enabled": false` για να τον απενεργοποιήσεις.

### Πρότυπο payload
Τα `{{όνομα}}` αντικαθίστανται σε κάθε αποστολή:
- Ενσωματωμένα: `{{id}}`, `{{seq}}` (αύξων αριθμός), `{{ts}}` (unix δευτερόλεπτα), `{{ts_ms}}`, `{{iso}}`.
- Δικά σου πεδία στο `fields`:
  - `min`, `max`, `step`, `decimals`: η τιμή αλλάζει σταδιακά (random walk) μέσα στα όρια.
  - `value`: σταθερή τιμή. `choices`: τυχαία επιλογή από λίστα.
  - Μόνο για `hex`: `bytes` (1–6), `scale` (π.χ. 10 → 21.5 γράφεται 215), `signed`, `endian` (`be`/`le`).

Στο `text`, τα `\n`, `\r`, `\t` γίνονται χαρακτήρες αλλαγής γραμμής/tab.

## Milesight EM400-MUD (NB-IoT / Cat-M)
Με `"type": "em400-mud"` ο αισθητήρας στέλνει το πλήρες πλαίσιο της Milesight (100 bytes):
επικεφαλίδα 86 bytes (start flag, frame count, firmware, hardware, SN, IMEI, IMSI, ICCID, CSQ) και μετρήσεις
μπαταρία (`01 75`), θερμοκρασία (`03 67`, ×0.1 °C), απόσταση (`04 82`, mm), θέση (`05 00`, normal/tilt).
Η μορφή ακολουθεί την τεκμηρίωση της Milesight (github.com/Milesight-IoT/SensorDecoders, `em-series/em400-mud`)
και ελέγχθηκε byte-προς-byte με το δείγμα της.

- `device`: τα στοιχεία ταυτότητας. Ακριβή μήκη: `firmware` 4, `hardware` 4, `sn` 16, `imei` 15, `imsi` 15, `iccid` 20 χαρακτήρες.
  Π.χ. Firmware V1.5 → `"0105"`, Hardware V1.1 → `"0110"`.
- `fields`: προαιρετικά, αλλάζεις τα όρια των `battery`, `temperature`, `distance`, `position`.
- Ο μετρητής πλαισίων (frame count) αυξάνεται σε κάθε αποστολή.

Για να αποκωδικοποιήσεις ένα πλαίσιο (π.χ. από πραγματική συσκευή):
```bash
node -e 'console.log(require("./sensor-sim/devices/em400-mud").decodeFrame(Buffer.from(process.argv[1],"hex")))' 020001005f...
```

## Να τρέχει μόνιμα
- Windows: Task Scheduler → «At startup» → `node C:\...\sensor-sim\simulator.js`.
- Linux: `pm2 start sensor-sim/simulator.js` ή ένα systemd service.
