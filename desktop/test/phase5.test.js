'use strict';
// Phase 5 of the PenKhata plan — the rewrite, tested as a migration.
// The plan's two assertions: two tills selling three each from six end at zero, and the same upload
// sent twice counts once.
const fs = require('fs');
const path = require('path');
const { Store } = require('../src/db');
const P5 = require('../src/phase5');

const WASM = path.join(__dirname, '../node_modules/sql.js/dist/sql-wasm.wasm');
let pass = 0, failCount = 0;
function check(name, cond, extra) {
  if (cond) pass++;
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' -> ' + JSON.stringify(extra).slice(0, 300) : '')); }
}
const P = (r) => Math.round(r * 100);

(async () => {
  const TMP = path.join(__dirname, 'phase5.db');
  if (fs.existsSync(TMP)) fs.unlinkSync(TMP);

  const store = await new Store(TMP, WASM).init();
  store.saveCompany({
    name: 'Roy Mobile', gstin: '19AABCU9603R1ZM', state_code: '19',
    fy_start: '2026-04-01', fy_end: '2027-03-31', inv_prefix: 'RM', round_off: 1,
    price_mode: 'inclusive', discount_mode: 'divisor'
  });
  const buyer = store.saveParty({ name: 'Anita Sharma', kind: 'customer', state_code: '19',
    gstin: '19AACCS1234K1Z5', address: 'Kolkata', pan: 'ABCDE1234F', phone: '9830012345' });
  const supplier = store.saveParty({ name: 'Distributor', kind: 'supplier', state_code: '19', address: 'Depot' });

  console.log('[5.1] Identity');
  const u = P5.uuidv7();
  check('a uuidv7 has the right shape', /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(u), u);
  const u2 = P5.uuidv7();
  check('two uuids differ', u !== u2);
  // ordering is guaranteed across milliseconds, not within one — wait for the clock to tick
  const t0 = Date.now(); while (Date.now() === t0) { /* spin one ms */ }
  check('and sort in creation order across milliseconds', u2 < P5.uuidv7(), [u2, P5.uuidv7()]);
  check('a new party is stamped', !!store.getParty(buyer.id).uid, store.getParty(buyer.id).uid);
  const filled = P5.ensureUids(store);
  check('backfill finds nothing left to fill', filled === 0, filled);
  const missing = store.one(
    `SELECT COUNT(*) AS c FROM parties WHERE uid IS NULL OR uid = ''`);
  check('no party is left without an identity', Number(missing.c) === 0);

  console.log('\n[5.2] Stock as a ledger');
  const item = store.saveItem({ name: 'Handset', hsn: '8517', gst_rate: 18, sale_paise: P(1000),
    purchase_paise: P(800), opening_qty: 0, reorder_qty: 10, brand: 'OPPO' });
  const buy = store.saveVoucher({
    vtype: 'purchase', vdate: '2026-04-10', party_id: supplier.id, place_of_supply: '19',
    lines: [{ item_id: item.id, description: 'Handset', hsn: '8517', qty: 6, rate_paise: P(800), gst_rate: 18 }]
  });
  const moves = store.all('SELECT * FROM stock_movements WHERE item_id = ?', [item.id]);
  check('a purchase posts one movement', moves.length === 1, moves.length);
  check('  -> of +6', moves[0].qty_delta === 6, moves[0].qty_delta);
  // prices are GST-inclusive here, so the stock cost is the ex-GST value: 800 / 1.18
  check('  -> carrying its ex-GST unit cost', moves[0].unit_cost_paise === Math.round(P(800) / 1.18), moves[0].unit_cost_paise);
  check('the movement has an identity', !!moves[0].uid);
  check('stock reads 6', store.getItem(item.id).stock_qty === 6, store.getItem(item.id).stock_qty);

  // the plan's test, in one book: two tills each sell three of the same six
  const tillA = store.saveVoucher({
    vtype: 'sales', vdate: '2026-04-11', party_id: buyer.id, place_of_supply: '19',
    lines: [{ item_id: item.id, description: 'Handset', qty: 3, rate_paise: P(1000), gst_rate: 18 }]
  });
  const tillB = store.saveVoucher({
    vtype: 'sales', vdate: '2026-04-11', party_id: buyer.id, place_of_supply: '19',
    lines: [{ item_id: item.id, description: 'Handset', qty: 3, rate_paise: P(1000), gst_rate: 18 }]
  });
  check('two sales of three from six end at zero, not three', store.getItem(item.id).stock_qty === 0,
    store.getItem(item.id).stock_qty);
  check('the ledger holds three movements', store.all('SELECT * FROM stock_movements WHERE item_id = ?', [item.id]).length === 3);
  check('and they add up', P5.stockOf(store, item.id) === 0, P5.stockOf(store, item.id));

  console.log('\n[5.2] Cancellation reverses, never erases');
  store.cancelVoucher(tillB.id, 'returned');
  const all = store.all('SELECT * FROM stock_movements WHERE item_id = ?', [item.id]);
  check('a reversing movement is posted', all.some((m) => m.kind === 'reverse'), all.map((m) => m.kind));
  check('the original movement is still there', all.filter((m) => m.kind === 'sales').length === 2);
  check('stock is back to 3', store.getItem(item.id).stock_qty === 3, store.getItem(item.id).stock_qty);

  console.log('\n[5.2] The migration proves itself');
  // a credit note and a warranty replacement, then compare the ledger with the old counter
  store.saveVoucher({ vtype: 'credit_note', vdate: '2026-04-12', party_id: buyer.id, place_of_supply: '19',
    ref_voucher_id: tillA.id,
    lines: [{ item_id: item.id, description: 'Handset', qty: 1, rate_paise: P(1000), gst_rate: 18 }] });
  const v = P5.verifyLedger(store);
  check('the ledger agrees with the old counter on every item', v.ok === true, v.mismatches);
  check('  -> it checked the item', v.items >= 1, v.items);
  check('  -> and counted the movements', v.movements >= 4, v.movements);
  check('stock after a credit note is 4', store.getItem(item.id).stock_qty === 4, store.getItem(item.id).stock_qty);

  // rebuilding from scratch must land on the same numbers
  store.db.run('DELETE FROM stock_movements');
  const posted = P5.backfillMovements(store);
  check('a rebuild reposts every live voucher', posted >= 3, posted);
  check('and the numbers are unchanged', P5.verifyLedger(store).ok === true, P5.verifyLedger(store).mismatches);
  check('stock is still 4 after the rebuild', store.getItem(item.id).stock_qty === 4, store.getItem(item.id).stock_qty);

  console.log('\n[5.3] The same upload sent twice counts once');
  let ran = 0;
  const first = P5.once(store, 'import-2026-11-01', 'price-import', () => { ran += 1; return { applied: 12 }; });
  const second = P5.once(store, 'import-2026-11-01', 'price-import', () => { ran += 1; return { applied: 12 }; });
  check('the work ran once', ran === 1, ran);
  check('the first send reports it did the work', first.replayed === false);
  check('the second reports a replay', second.replayed === true);
  check('and returns the first answer', second.result && second.result.applied === 12, second.result);
  const third = P5.once(store, 'import-2026-11-02', 'price-import', () => ({ applied: 3 }));
  check('a different key does the work again', third.replayed === false);

  console.log('\n[5.4] Landed cost');
  const shares = P5.allocateLandedCost([{ taxable_paise: P(1000) }, { taxable_paise: P(3000) }], P(400));
  check('freight is allocated in proportion', shares[0] === P(100) && shares[1] === P(300), shares);
  check('the allocation adds to the charge', shares.reduce((a, b) => a + b, 0) === P(400));
  const odd = P5.allocateLandedCost([{ taxable_paise: P(1000) }, { taxable_paise: P(1000) }, { taxable_paise: P(1000) }], P(100));
  check('an odd charge still adds up exactly', odd.reduce((a, b) => a + b, 0) === P(100), odd);
  const landed = store.saveVoucher({
    vtype: 'purchase', vdate: '2026-04-15', party_id: supplier.id, place_of_supply: '19',
    landed_cost_paise: P(200),
    lines: [{ item_id: item.id, description: 'Handset', hsn: '8517', qty: 2, rate_paise: P(800), gst_rate: 18 }]
  });
  check('the landed cost is stored on the purchase', landed.landed_cost_paise === P(200), landed.landed_cost_paise);
  check('and carried into the line', landed.lines[0].landed_extra_paise === P(200), landed.lines[0].landed_extra_paise);
  const inbound = store.all("SELECT * FROM stock_movements WHERE voucher_id = ? AND kind = 'purchase'", [landed.id]);
  check('so the stock cost includes the freight',
    inbound[0].unit_cost_paise === Math.round((Math.round(P(800) / 1.18) * 2 + P(200)) / 2), inbound[0].unit_cost_paise);
  check('the bill total is unchanged by freight', landed.total_paise === P(1600), landed.total_paise);

  console.log('\n[5.4] Replenishment');
  const rep = P5.replenishment(store);
  const row = rep.find((r) => r.item_id === item.id);
  check('an item at or below its reorder level is listed', !!row, rep.map((r) => r.name));
  check('  -> with what is on hand', row && row.stock_qty === 6, row && row.stock_qty);
  check('  -> a suggested quantity', row && row.suggest_qty > 0, row && row.suggest_qty);
  check('  -> and the last supplier', row && row.last_supplier === 'Distributor', row && row.last_supplier);

  console.log('\n[5.4] Saved views and one search box');
  P5.saveView(store, { name: 'November GST', kind: 'report', payload: { from: '2026-11-01', to: '2026-11-30', rep: 'gst' } });
  P5.saveView(store, { name: 'November GST', kind: 'report', payload: { from: '2026-11-01', to: '2026-11-30', rep: 'cash' } });
  const views = P5.listViews(store, 'report');
  check('saving the same name updates rather than duplicates', views.length === 1, views.length);
  check('the payload is kept', views[0].payload.rep === 'cash', views[0].payload);
  const found = P5.search(store, 'anita');
  check('search finds the party', found.parties.length === 1 && found.parties[0].name === 'Anita Sharma', found.parties);
  check('search finds the item by name', P5.search(store, 'handset').items.length >= 1);
  check('search finds a voucher by number', P5.search(store, 'RM/').vouchers.length >= 1);
  check('a one-letter search does nothing', P5.search(store, 'a').parties.length === 0);
  P5.deleteView(store, views[0].id);
  check('a view can be removed', P5.listViews(store, 'report').length === 0);

  console.log('\n[regression] the book still balances after the rewrite');
  const tb = store.all(
    `SELECT COALESCE(SUM(debit_paise),0) AS d, COALESCE(SUM(credit_paise),0) AS c FROM ledger_entries`);
  check('debits equal credits', Number(tb[0].d) === Number(tb[0].c), tb[0]);
  check('every voucher still has an identity', Number(store.one(
    "SELECT COUNT(*) AS c FROM vouchers WHERE uid IS NULL").c) === 0);

  console.log(`\n===== ${pass} passed, ${failCount} failed =====`);
  process.exit(failCount ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(2); });
