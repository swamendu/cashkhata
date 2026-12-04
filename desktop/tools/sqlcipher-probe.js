'use strict';
// A one-shot experiment, not part of the app: can the SQLCipher build of better-sqlite3 run under
// the Electron we ship? Run it with ELECTRON_RUN_AS_NODE=1 so the ABI is Electron's, not Node's.
//
// It writes probe-report.txt either way, so a failure is still a result.

const fs = require('fs');
const os = require('os');
const path = require('path');

const out = [];
const log = (s) => { out.push(String(s)); console.log(String(s)); };

function finish() {
  try { fs.writeFileSync(path.join(process.cwd(), 'probe-report.txt'), out.join('\n')); } catch (e) { }
  process.exit(0);
}

try {
  log('runtime: node ' + process.versions.node + ' | modules ABI ' + process.versions.modules
    + ' | electron ' + (process.versions.electron || 'none'));

  const Database = require('better-sqlite3-multiple-ciphers');
  log('RESULT: module loaded under this runtime');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-probe-'));
  const file = path.join(dir, 'probe.db');
  const KEY = 'correct horse battery staple';

  const open = (key) => {
    const db = new Database(file);
    try { db.pragma("cipher='sqlcipher'"); } catch (e) { log('cipher pragma refused: ' + e.message.split('\n')[0]); }
    db.pragma(`key='${key}'`);
    return db;
  };

  let db = open(KEY);
  db.pragma('journal_mode = WAL');
  db.exec('CREATE TABLE t (name TEXT, amount INTEGER)');
  db.prepare('INSERT INTO t VALUES (?, ?)').run('Anita Sharma', 42750);
  const integrity = db.pragma('integrity_check', { simple: true });
  db.close();

  const raw = fs.readFileSync(file);
  const head = raw.slice(0, 16).toString('utf8');
  log('file size: ' + raw.length + ' bytes');
  log('file header: ' + JSON.stringify(head));
  log('looks like plain SQLite: ' + head.startsWith('SQLite format 3'));
  log('customer name readable in the file: ' + raw.includes(Buffer.from('Anita Sharma')));
  log('integrity before close: ' + integrity);

  db = open(KEY);
  const row = db.prepare('SELECT * FROM t').get();
  log('read back: ' + JSON.stringify(row));
  log('integrity after reopen: ' + db.pragma('integrity_check', { simple: true }));
  db.close();

  let wrongRefused = false;
  try {
    const bad = open('not the key');
    bad.prepare('SELECT * FROM t').get();
    bad.close();
  } catch (e) {
    wrongRefused = true;
    log('wrong key refused: ' + e.message.split('\n')[0]);
  }

  const ok = row && row.name === 'Anita Sharma'
    && !raw.includes(Buffer.from('Anita Sharma'))
    && !head.startsWith('SQLite format 3')
    && wrongRefused;
  log('');
  log(ok ? 'RESULT: SQLCIPHER WORKS UNDER THIS ELECTRON - encrypted at rest, wrong key refused'
         : 'RESULT: PARTIAL - see the lines above');
} catch (e) {
  log('RESULT: FAILED - ' + (e && e.message ? e.message.split('\n')[0] : String(e)));
}
finish();
