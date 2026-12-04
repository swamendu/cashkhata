'use strict';
// Phase 2 of the PenKhata plan — the effective-dating engine.
// Every check is one the plan names for that build (pages 3-4 of PenKhata-Implementation-Phases.pdf).
const fs = require('fs');
const path = require('path');
const { Store } = require('../src/db');
const { Reports } = require('../src/reports');
const P2 = require('../src/phase2');

const WASM = path.join(__dirname, '../node_modules/sql.js/dist/sql-wasm.wasm');
let pass = 0, failCount = 0;
function check(name, cond, extra) {
  if (cond) pass++;
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' -> ' + JSON.stringify(extra) : '')); }
}
const P = (r) => Math.round(r * 100);

(async () => {
  const TMP = path.join(__dirname, 'phase2.db');
  if (fs.existsSync(TMP)) fs.unlinkSync(TMP);

  const store = await new Store(TMP, WASM).init();
  store.saveCompany({
    name: 'Roy Mobile', gstin: '19AABCU9603R1ZM', state_code: '19',
    fy_start: '2026-04-01', fy_end: '2027-03-31', inv_prefix: 'RM', round_off: 1,
    price_mode: 'exclusive', discount_mode: 'percent'
  });
  const buyer = store.saveParty({
    name: 'Anita Sharma', kind: 'customer', state_code: '19', gstin: '19AACCS1234K1Z5',
    address: '12 MG Road, Kolkata', pan: 'ABCDE1234F'
  });
  const seller = store.saveParty({ name: 'Distributor', kind: 'supplier', state_code: '19', address: 'Depot road' });

  console.log('[2.1] Price history');
  const item = store.saveItem({
    name: 'Split AC 1.5T', hsn: '8415', uom: 'PCS', gst_rate: 28,
    sale_paise: P(40000), purchase_paise: P(32000), mrp_paise: P(45000),
    opening_qty: 20, opening_rate_paise: P(32000), effective_from: '2026-04-01'
  });
  let hist = P2.priceHistory(store, item.id);
  check('a new item opens one price row', hist.length === 1, hist.length);
  check('the row starts on the date given', hist[0].effective_from === '2026-04-01', hist[0].effective_from);
  check('the row is in force (open ended)', hist[0].effective_to === null, hist[0].effective_to);
  check('the April price is 40,000', hist[0].sale_paise === P(40000), hist[0].sale_paise);

  // the plan's test: a list dated 1 July closes the April row on 30 June
  const imported = P2.importPrices(store, {
    csv: 'Split AC 1.5T,42000,33000,47000', effectiveFrom: '2026-07-01', apply: true
  });
  check('the import matched the item', imported.matched.length === 1 && imported.unmatched.length === 0, imported);
  hist = P2.priceHistory(store, item.id);
  check('there are now two rows', hist.length === 2, hist.length);
  const april = hist.find((h) => h.effective_from === '2026-04-01');
  const july = hist.find((h) => h.effective_from === '2026-07-01');
  check('the April row closed on 30 June', april && april.effective_to === '2026-06-30', april && april.effective_to);
  check('the July row is in force', july && july.effective_to === null);
  check('the July price is 42,000', july && july.sale_paise === P(42000), july && july.sale_paise);
  check('nothing was overwritten — the April row still says 40,000', april.sale_paise === P(40000));

  const june = P2.priceOn(store, item.id, '2026-06-15');
  const julyDate = P2.priceOn(store, item.id, '2026-07-05');
  check('asking for the price on a June date returns the April price', june && june.sale_paise === P(40000), june && june.sale_paise);
  check('asking on a July date returns the July price', julyDate && julyDate.sale_paise === P(42000), julyDate && julyDate.sale_paise);
  check('the boundary: 30 June is still the old price', P2.priceOn(store, item.id, '2026-06-30').sale_paise === P(40000));
  check('the boundary: 1 July is the new price', P2.priceOn(store, item.id, '2026-07-01').sale_paise === P(42000));
  check('the item columns are now a cache of today\'s price',
    store.getItem(item.id).sale_paise === P(42000), store.getItem(item.id).sale_paise);

  // running the same import twice must not add a row
  P2.importPrices(store, { csv: 'Split AC 1.5T,42000,33000,47000', effectiveFrom: '2026-07-01', apply: true });
  check('re-importing the same list adds no row', P2.priceHistory(store, item.id).length === 2, P2.priceHistory(store, item.id).length);

  // a bill made in July uses the July price (the UI asks priceOn; here we check the lookup it uses)
  const julyBill = store.saveVoucher({
    vtype: 'sales', vdate: '2026-07-10', party_id: buyer.id, place_of_supply: '19',
    lines: [{ item_id: item.id, description: 'Split AC 1.5T', hsn: '8415', qty: 1,
      rate_paise: P2.priceOn(store, item.id, '2026-07-10').sale_paise, gst_rate: 28 }]
  });
  check('a bill in July uses the July price', julyBill.taxable_paise === P(42000), julyBill.taxable_paise);

  console.log('\n[2.2] Rate history and the bulk tool');
  const tv = store.saveItem({
    name: 'LED TV 43"', hsn: '8528', uom: 'PCS', gst_rate: 28,
    sale_paise: P(30000), purchase_paise: P(24000), opening_qty: 30, opening_rate_paise: P(24000),
    effective_from: '2026-04-01'
  });
  // 22 September: 28% -> 18% for that HSN
  const change = P2.bulkRateChange(store, { hsn: '8528', gstRate: 18, effectiveFrom: '2026-09-22', note: 'Council decision' });
  check('the rate change is created', change.action === 'created' && change.gst_rate === 18, change);
  const again = P2.bulkRateChange(store, { hsn: '8528', gstRate: 18, effectiveFrom: '2026-09-22' });
  check('running the tool twice updates rather than duplicates', again.action === 'updated', again.action);
  check('there is exactly one row for that HSN and date',
    store.all("SELECT * FROM hsn_tax_rates WHERE hsn = '8528' AND effective_from = '2026-09-22'").length === 1);

  const before = store.saveVoucher({
    vtype: 'sales', vdate: '2026-09-21', party_id: buyer.id, place_of_supply: '19',
    lines: [{ item_id: tv.id, description: 'LED TV 43"', hsn: '8528', qty: 1, rate_paise: P(30000), gst_rate: 28 }]
  });
  const after = store.saveVoucher({
    vtype: 'sales', vdate: '2026-09-22', party_id: buyer.id, place_of_supply: '19',
    lines: [{ item_id: tv.id, description: 'LED TV 43"', hsn: '8528', qty: 1, rate_paise: P(30000), gst_rate: 28 }]
  });
  check('a 21 September bill stays at 28%', before.cgst_paise + before.sgst_paise === Math.round(P(30000) * 0.28), before.cgst_paise + before.sgst_paise);
  check('a 22 September bill uses 18%', after.cgst_paise + after.sgst_paise === Math.round(P(30000) * 0.18), after.cgst_paise + after.sgst_paise);
  check('the stored line records the rate actually used', after.lines[0].gst_rate === 18, after.lines[0].gst_rate);

  // fallback: a product with no HSN keeps the rate stored on it
  const noHsn = store.saveItem({ name: 'Cable', uom: 'MTR', gst_rate: 12, sale_paise: P(500), effective_from: '2026-04-01' });
  const cableBill = store.saveVoucher({
    vtype: 'sales', vdate: '2026-09-25', party_id: buyer.id, place_of_supply: '19',
    lines: [{ item_id: noHsn.id, description: 'Cable', qty: 1, rate_paise: P(500), gst_rate: 12 }]
  });
  check('an item with no HSN falls back to its own rate', cableBill.lines[0].gst_rate === 12, cableBill.lines[0].gst_rate);

  console.log('\n[2.3] Straddle report');
  const phone = store.saveItem({
    name: 'Handset', hsn: '8517', uom: 'PCS', gst_rate: 28,
    sale_paise: P(1000), purchase_paise: P(1000), opening_qty: 0, effective_from: '2026-04-01'
  });
  store.saveVoucher({
    vtype: 'purchase', vdate: '2026-04-10', party_id: seller.id, place_of_supply: '19',
    lines: [{ item_id: phone.id, description: 'Handset', hsn: '8517', qty: 10, rate_paise: P(1000), gst_rate: 28 }]
  });
  store.saveVoucher({
    vtype: 'sales', vdate: '2026-10-05', party_id: buyer.id, place_of_supply: '19',
    lines: [{ item_id: phone.id, description: 'Handset', hsn: '8517', qty: 10, rate_paise: P(1000), gst_rate: 18 }]
  });
  const st = P2.straddle(store, '2026-04-01', '2026-10-31');
  const row = st.rows.find((r) => r.item_id === phone.id);
  check('ten units at 28% sold at 18% are reported', !!row && row.qty === 10, row);
  check('the implied credit is exactly 1,000', row && row.implied_credit_paise === P(1000), row && row.implied_credit_paise);
  check('the report totals it', st.total_implied_paise >= P(1000), st.total_implied_paise);
  check('the report says it posts nothing', /Report only/.test(st.note), st.note);

  // selling at a higher rate than you bought creates no reversal
  const up = store.saveItem({ name: 'Charger', hsn: '8504', uom: 'PCS', gst_rate: 18, sale_paise: P(100), effective_from: '2026-04-01' });
  store.saveVoucher({
    vtype: 'purchase', vdate: '2026-05-01', party_id: seller.id, place_of_supply: '19',
    lines: [{ item_id: up.id, description: 'Charger', qty: 5, rate_paise: P(100), gst_rate: 18 }]
  });
  store.saveVoucher({
    vtype: 'sales', vdate: '2026-10-06', party_id: buyer.id, place_of_supply: '19',
    lines: [{ item_id: up.id, description: 'Charger', qty: 5, rate_paise: P(100), gst_rate: 28 }]
  });
  check('a sale at a higher rate produces no implied credit',
    !P2.straddle(store, '2026-04-01', '2026-10-31').rows.some((r) => r.item_id === up.id));

  console.log('\n[migration] existing data keeps working');
  const reopened = await new Store(TMP, WASM).init();
  const rows = reopened.all('SELECT * FROM item_price_history WHERE item_id = ?', [item.id]);
  check('reopening does not duplicate the history', rows.length === 2, rows.length);
  const noHistory = reopened.one(
    `SELECT COUNT(*) AS c FROM items i WHERE NOT EXISTS
     (SELECT 1 FROM item_price_history h WHERE h.item_id = i.id)`);
  check('every item has at least one price row', Number(noHistory.c) === 0, noHistory.c);
  check('the billed voucher survived', !!reopened.one("SELECT id FROM vouchers WHERE vno = ?", [julyBill.vno]));

  console.log('\n[defaults] with no rules, nothing changes');
  const plain = await new Store(path.join(__dirname, 'phase2-plain.db'), WASM).init();
  plain.saveCompany({ name: 'Plain', state_code: '19', fy_start: '2026-04-01', fy_end: '2027-03-31', inv_prefix: 'PL', price_mode: 'exclusive' });
  const p = plain.saveParty({ name: 'P', kind: 'customer', state_code: '19' });
  const i2 = plain.saveItem({ name: 'Thing', hsn: '9999', gst_rate: 18, sale_paise: P(100) });
  check('no rate rule exists by default', P2.rateOn(plain, '9999', '2026-05-01') === null);
  const v = plain.saveVoucher({
    vtype: 'sales', vdate: '2026-05-01', party_id: p.id, place_of_supply: '19',
    lines: [{ item_id: i2.id, description: 'Thing', hsn: '9999', qty: 1, rate_paise: P(100), gst_rate: 18 }]
  });
  check('billing uses the item rate when no rule exists', v.lines[0].gst_rate === 18, v.lines[0].gst_rate);
  fs.unlinkSync(path.join(__dirname, 'phase2-plain.db'));

  console.log(`\n===== ${pass} passed, ${failCount} failed =====`);
  process.exit(failCount ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(2); });
