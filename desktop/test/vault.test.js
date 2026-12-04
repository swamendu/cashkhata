'use strict';
// Encryption at rest, durability and snapshots — the storage hardening for v1.7.
const fs = require('fs');
const path = require('path');
const { Store } = require('../src/db');
const vault = require('../src/vault');

const WASM = path.join(__dirname, '../node_modules/sql.js/dist/sql-wasm.wasm');
let pass = 0, failCount = 0;
function check(name, cond, extra) {
  if (cond) pass++;
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' -> ' + JSON.stringify(extra).slice(0, 240) : '')); }
}
const P = (r) => Math.round(r * 100);
const fresh = (f) => { if (fs.existsSync(f)) fs.unlinkSync(f); };

(async () => {
  console.log('[vault] the container');
  const key = vault.generateKey();
  const plain = Buffer.from('SQLite format 3\u0000' + 'x'.repeat(500));
  const sealed = vault.encryptBuffer(plain, key);
  check('the sealed buffer carries the CKV1 header', sealed.slice(0, 4).toString() === 'CKV1');
  check('it is recognised as encrypted', vault.isEncrypted(sealed) === true);
  check('the plaintext is not readable inside it', !sealed.includes(Buffer.from('SQLite format 3')));
  check('decrypting returns the original bytes', vault.decryptBuffer(sealed, key).equals(plain));
  const sealed2 = vault.encryptBuffer(plain, key);
  check('the same input seals differently each time (fresh IV)', !sealed.equals(sealed2));

  const wrongKey = vault.generateKey();
  let err = null;
  try { vault.decryptBuffer(sealed, wrongKey); } catch (e) { err = e.message; }
  check('a wrong key is refused with a plain message', !!err && /wrong key/.test(err), err);

  const tampered = Buffer.from(sealed);
  tampered[tampered.length - 20] ^= 0xff;
  err = null;
  try { vault.decryptBuffer(tampered, key); } catch (e) { err = e.message; }
  check('a tampered file is refused, not silently accepted', !!err && /wrong key|altered/.test(err), err);
  check('a short buffer is not mistaken for an encrypted file', vault.isEncrypted(Buffer.from('CKV1')) === false);

  console.log('\n[store] a sealed database');
  const F = path.join(__dirname, 'vault.db');
  fresh(F);
  const s1 = await new Store(F, WASM, { key }).init();
  s1.saveCompany({ name: 'Sealed Shop', gstin: '19AABCU9603R1ZM', state_code: '19',
    fy_start: '2026-04-01', fy_end: '2027-03-31', inv_prefix: 'SS', price_mode: 'inclusive' });
  const party = s1.saveParty({ name: 'Anita Sharma', kind: 'customer', state_code: '19', address: 'Kolkata', pan: 'ABCDE1234F' });
  const item = s1.saveItem({ name: 'Handset', hsn: '8517', gst_rate: 18, sale_paise: P(1000), opening_qty: 10 });
  const v = s1.saveVoucher({ vtype: 'sales', vdate: '2026-11-10', party_id: party.id, place_of_supply: '19',
    lines: [{ item_id: item.id, description: 'Handset', qty: 1, rate_paise: P(1000), gst_rate: 18 }] });
  check('the store reports it is encrypted on disk', s1.encryptedOnDisk === true);

  const raw = fs.readFileSync(F);
  check('the file on disk is not plain SQLite', !vault.isPlainSqlite(raw));
  check('the file on disk is a CKV1 container', vault.isEncrypted(raw));
  check('no customer name is readable in the raw file', !raw.includes(Buffer.from('Anita Sharma')));
  check('no PAN is readable in the raw file', !raw.includes(Buffer.from('ABCDE1234F')));
  check('no GSTIN is readable in the raw file', !raw.includes(Buffer.from('19AABCU9603R1ZM')));
  check('the integrity check says ok', s1.integrity === 'ok', s1.integrity);

  console.log('\n[store] reopening');
  const s2 = await new Store(F, WASM, { key }).init();
  check('the company survives', s2.getCompany().name === 'Sealed Shop', s2.getCompany().name);
  check('the voucher survives', !!s2.getVoucher(v.id));
  check('the PAN survives', s2.getParty(party.id).pan === 'ABCDE1234F');
  check('stock survives', s2.getItem(item.id).stock_qty === 9, s2.getItem(item.id).stock_qty);

  err = null;
  try { await new Store(F, WASM).init(); } catch (e) { err = e.message; }
  check('opening it without a key fails loudly', !!err && /encrypted/.test(err), err);

  err = null;
  try { await new Store(F, WASM, { key: wrongKey }).init(); } catch (e) { err = e.message; }
  check('opening it with the wrong key fails loudly', !!err && /wrong key|altered/.test(err), err);

  console.log('\n[store] an old plaintext database becomes encrypted');
  const OLD = path.join(__dirname, 'vault-legacy.db');
  fresh(OLD);
  const legacy = await new Store(OLD, WASM).init();          // no key: plain SQLite
  legacy.saveCompany({ name: 'Old Shop', state_code: '19', fy_start: '2026-04-01', fy_end: '2027-03-31', inv_prefix: 'OS' });
  legacy.saveParty({ name: 'Legacy Customer', kind: 'customer', state_code: '19' });
  check('the legacy file is plain SQLite', vault.isPlainSqlite(fs.readFileSync(OLD)));
  const upgraded = await new Store(OLD, WASM, { key }).init();  // opened with a key
  check('it is encrypted after the first save with a key', vault.isEncrypted(fs.readFileSync(OLD)));
  check('and the data came with it', upgraded.getCompany().name === 'Old Shop', upgraded.getCompany().name);
  check('the legacy party survived', upgraded.listParties('')[0].name === 'Legacy Customer');

  console.log('\n[store] snapshots');
  const dir = path.join(__dirname, 'snaps');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  // eight dated snapshots, keeping seven
  for (let i = 1; i <= 8; i++) {
    const stamp = `2026-11-${String(i).padStart(2, '0')}`;
    fs.writeFileSync(path.join(dir, `cashkhata-${stamp}.ckdb.enc`), 'x');
  }
  const snap = s2.snapshot(dir, 7);
  check('a snapshot is written', fs.existsSync(snap.path), snap.path);
  check('it is named for the day', /cashkhata-\d{4}-\d{2}-\d{2}\.ckdb\.enc$/.test(snap.path), snap.path);
  check('the oldest is pruned, keeping seven', snap.removed.length === 2, snap.removed);
  const remaining = fs.readdirSync(dir).filter((f) => f.startsWith('cashkhata-'));
  check('seven dated snapshots remain', remaining.length === 7, remaining.length);
  check('the snapshot is a sealed database', vault.isEncrypted(fs.readFileSync(snap.path)));

  console.log('\n[durability]');
  check('the temp file is gone after a save', !fs.existsSync(F + '.tmp'));
  const sizeBefore = fs.statSync(F).size;
  s2.saveVoucher({ vtype: 'sales', vdate: '2026-11-11', party_id: party.id, place_of_supply: '19',
    lines: [{ item_id: item.id, description: 'Handset', qty: 1, rate_paise: P(1000), gst_rate: 18 }] });
  check('the file changed on disk after the save', fs.statSync(F).size !== sizeBefore);
  check('still sealed after a second save', vault.isEncrypted(fs.readFileSync(F)));

  console.log('\n[regression] an unkeyed store behaves exactly as before');
  const PLAIN = path.join(__dirname, 'vault-plain.db');
  fresh(PLAIN);
  const p = await new Store(PLAIN, WASM).init();
  p.saveCompany({ name: 'Plain Shop', state_code: '19', fy_start: '2026-04-01', fy_end: '2027-03-31', inv_prefix: 'PL' });
  check('with no key the file stays plain SQLite', vault.isPlainSqlite(fs.readFileSync(PLAIN)));
  check('and reports itself unencrypted', p.encryptedOnDisk === false);

  console.log(`\n===== ${pass} passed, ${failCount} failed =====`);
  process.exit(failCount ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(2); });
