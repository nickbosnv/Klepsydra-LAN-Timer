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

## Να τρέχει μόνιμα
- Windows: Task Scheduler → «At startup» → `node C:\...\sensor-sim\simulator.js`.
- Linux: `pm2 start sensor-sim/simulator.js` ή ένα systemd service.
