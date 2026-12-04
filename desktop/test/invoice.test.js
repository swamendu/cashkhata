'use strict';
// Phase 4, checked on the document itself: the credit-note deadline is printed, the margin line
// carries no tax breakout, and a deletion records what was deleted.
const fs = require('fs');
const path = require('path');
const { Store } = require('../src/db');
const { invoiceHtml } = require('../src/invoice');

const WASM = path.join(__dirname, '../node_modules/sql.js/dist/sql-wasm.wasm');
let pass = 0, failCount = 0;
function check(name, cond, extra) {
  if (cond) pass++;
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' -> ' + JSON.stringify(extra).slice(0, 300) : '')); }
}
const P = (r) => Math.round(r * 100);
const strip = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

(async () => {
  const TMP = path.join(__dirname, 'invoice.db');
  if (fs.existsSync(TMP)) fs.unlinkSync(TMP);

  const store = await new Store(TMP, WASM).init();
  store.saveCompany({
    name: 'Roy Mobile', gstin: '19AABCU9603R1ZM', state_code: '19',
    address1: '12 MG Road', city: 'Kolkata', pincode: '700007', phone: '9830012345',
    fy_start: '2026-04-01', fy_end: '2027-03-31', inv_prefix: 'RM', round_off: 1,
    price_mode: 'inclusive', discount_mode: 'divisor', bank_name: 'HDFC Bank', upi_id: 'roymobile@upi'
  });
  const buyer = store.saveParty({ name: 'Anita Sharma', kind: 'customer', state_code: '19',
    gstin: '19AACCS1234K1Z5', address: '12 MG Road', pan: 'ABCDE1234F' });
  const phone = store.saveItem({ name: 'OPPO A6X', hsn: '8517', gst_rate: 18, sale_paise: P(20000),
    purchase_paise: P(17000), opening_qty: 5, opening_rate_paise: P(17000), brand: 'OPPO' });

  console.log('[4.2] The correction window on the printed bill');
  const sale = store.saveVoucher({
    vtype: 'sales', vdate: '2026-11-05', party_id: buyer.id, place_of_supply: '19',
    lines: [{ item_id: phone.id, description: 'OPPO A6X', hsn: '8517', qty: 1, rate_paise: P(20000), gst_rate: 18 }]
  });
  let html = invoiceHtml(store, store.getVoucher(sale.id));
  let text = strip(html);
  check('the invoice prints the credit note deadline', /A credit note correcting this bill may be issued up to 30\/11\/2027/.test(text), text.slice(-400));
  check('the deadline is the thirtieth of November of the following year', /30\/11\/2027/.test(text));
  check('the invoice carries the seller GSTIN', html.includes('19AABCU9603R1ZM'));
  check('the invoice carries the buyer GSTIN', html.includes('19AACCS1234K1Z5'));
  check('the invoice number is printed', html.includes(sale.vno));
  check('it is titled a tax invoice', /TAX INVOICE/.test(html));
  check('the UPI id is printed', html.includes('roymobile@upi'));
  check('the amount in words is printed', /Rupees Twenty Thousand/.test(text), text.match(/Amount in words[^.]*/));

  console.log('\n[4.2] A credit note names the invoice it corrects');
  const cn = store.saveVoucher({
    vtype: 'credit_note', vdate: '2026-11-20', party_id: buyer.id, place_of_supply: '19',
    ref_voucher_id: sale.id,
    lines: [{ item_id: phone.id, description: 'OPPO A6X', hsn: '8517', qty: 1, rate_paise: P(20000), gst_rate: 18 }]
  });
  html = invoiceHtml(store, store.getVoucher(cn.id));
  text = strip(html);
  check('the credit note names the original invoice', text.includes(sale.vno), text.slice(-400));
  check('and repeats the deadline', /30\/11\/2027/.test(text));
  check('it is titled a credit note', /CREDIT NOTE/.test(html));
  check('the credit note reverses the same tax', cn.cgst_paise === sale.cgst_paise && cn.taxable_paise === sale.taxable_paise);

  console.log('\n[3.1] A margin line prints without a tax breakout');
  const secondHand = store.saveItem({ name: 'OPPO A6X (second-hand)', hsn: '8517', gst_rate: 18,
    sale_paise: P(9770), margin_scheme: 1, opening_qty: 0 });
  const lot = store.one('SELECT 1 AS x'); // lot is created through phase3 below
  const { createTradeIn } = require('../src/phase3');
  const created = createTradeIn(store, { item_id: secondHand.id, party_id: buyer.id,
    buyback_paise: P(8000), imei: '356789012345678', vdate: '2026-11-06' });
  const resale = store.saveVoucher({
    vtype: 'sales', vdate: '2026-11-07', party_id: buyer.id, place_of_supply: '19',
    lines: [{ item_id: secondHand.id, description: 'OPPO A6X (second-hand)', hsn: '8517', qty: 1,
      rate_paise: P(9770), gst_rate: 18, margin_lot_id: created.id }]
  });
  html = invoiceHtml(store, store.getVoucher(resale.id));
  text = strip(html);
  check('the line says it is second-hand, tax on margin', /second-hand goods — tax on margin/.test(text));
  check('the taxable cell prints a dash, not a value', (html.match(/<td class="r">—<\/td>/g) || []).length >= 2, (html.match(/<td class="r">—<\/td>/g) || []).length);
  check('the note about the margin scheme is printed', /sold on the margin scheme: tax is charged on the margin/.test(text));
  check('the customer still pays the full price', /9,770\.00/.test(text), text.slice(0, 400));
  check('the margin is not printed on the customer copy', !/1,500\.00/.test(text));
  check('no contradictory "split out above" note on a margin bill',
    !/taxable value and tax are split out above/.test(text));

  console.log('\n[4.1] A deletion records what was deleted');
  const doomed = store.saveItem({ name: 'Discontinued cable', hsn: '8544', gst_rate: 18, sale_paise: P(200) });
  store.deleteItem(doomed.id);
  const del = store.auditTrail(20).find((r) => r.entity === 'item' && r.action === 'delete');
  check('the deletion is logged', !!del, del && del.detail);
  check('with what it was', !!del && !!del.before_json, del && del.before_json);
  const before = del ? JSON.parse(del.before_json) : {};
  check('the name is in the record', before.name === 'Discontinued cable', before.name);
  check('the HSN is in the record', before.hsn === '8544', before.hsn);
  check('the price is in the record', before.sale_paise === P(200), before.sale_paise);

  const doomedParty = store.saveParty({ name: 'Gone Customer', kind: 'customer', state_code: '19' });
  store.deleteParty(doomedParty.id);
  const pdel = store.auditTrail(20).find((r) => r.entity === 'party' && r.action === 'delete');
  check('a deleted party is recorded with its details', !!pdel && JSON.parse(pdel.before_json).name === 'Gone Customer',
    pdel && pdel.before_json);

  console.log('\n[4.3] Immutability still holds');
  let upd = null;
  try { store.db.run('UPDATE vouchers SET total_paise = 1 WHERE id = ?', [sale.id]); } catch (e) { upd = e.message; }
  check('a posted bill still cannot be re-priced', !!upd && /cannot be edited/.test(upd));
  let del2 = null;
  try { store.db.run('DELETE FROM vouchers WHERE id = ?', [sale.id]); } catch (e) { del2 = e.message; }
  check('and still cannot be deleted', !!del2 && /cannot be deleted/.test(del2));
  check('the audit trail still cannot be edited', (() => {
    try { store.db.run("UPDATE audit_log SET detail='x' WHERE id=1"); return false; } catch (e) { return /cannot be edited/.test(e.message); }
  })());

  console.log(`\n===== ${pass} passed, ${failCount} failed =====`);
  process.exit(failCount ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(2); });
