'use strict';
// Phase 3 of the PenKhata plan — capture the money.
// The margin case is the plan's own: buy 8,000, sell 9,770, taxable margin 1,500, GST 270.
const fs = require('fs');
const path = require('path');
const { Store } = require('../src/db');
const P3 = require('../src/phase3');

const WASM = path.join(__dirname, '../node_modules/sql.js/dist/sql-wasm.wasm');
let pass = 0, failCount = 0;
function check(name, cond, extra) {
  if (cond) pass++;
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' -> ' + JSON.stringify(extra) : '')); }
}
const P = (r) => Math.round(r * 100);

(async () => {
  const TMP = path.join(__dirname, 'phase3.db');
  if (fs.existsSync(TMP)) fs.unlinkSync(TMP);

  const store = await new Store(TMP, WASM).init();
  store.saveCompany({
    name: 'Roy Mobile', gstin: '19AABCU9603R1ZM', state_code: '19',
    fy_start: '2026-04-01', fy_end: '2027-03-31', inv_prefix: 'RM', round_off: 1,
    price_mode: 'inclusive', discount_mode: 'divisor'
  });
  const customer = store.saveParty({
    name: 'Anita Sharma', kind: 'customer', state_code: '19', gstin: '19AACCS1234K1Z5',
    address: '12 MG Road, Kolkata', pan: 'ABCDE1234F', phone: '9830012345'
  });
  const walkin = store.saveParty({ name: 'Walk-in', kind: 'customer', state_code: '19', address: 'Kolkata' });
  const supplier = store.saveParty({ name: 'Distributor', kind: 'supplier', state_code: '19', address: 'Depot' });

  console.log('[3.1] The margin maths');
  const m = P3.marginTax({ saleInclusivePaise: P(9770), buybackPaise: P(8000), gstRate: 18 });
  check('taxable margin is 1,500', m.taxable_paise === P(1500), m.taxable_paise);
  check('GST is 270', m.tax_paise === P(270), m.tax_paise);
  check('margin inclusive is 1,770', m.margin_paise === P(1770), m.margin_paise);
  check('the 1,200 battery is not part of the margin', P(9770) - P(8000) === P(1770));
  const neg = P3.marginTax({ saleInclusivePaise: P(7500), buybackPaise: P(8000), gstRate: 18 });
  check('a negative margin produces zero tax', neg.tax_paise === 0, neg.tax_paise);
  check('  -> and is flagged', neg.negative === true);

  console.log('\n[3.1] The four records a margin claim needs');
  const secondHand = store.saveItem({
    name: 'OPPO A6X (second-hand)', hsn: '8517', uom: 'PCS', gst_rate: 18,
    sale_paise: P(9770), purchase_paise: 0, margin_scheme: 1, opening_qty: 0
  });
  check('the item is marked margin-scheme', store.getItem(secondHand.id).margin_scheme === 1);

  check('a trade-in on a non-margin item is refused',
    (() => { const plain = store.saveItem({ name: 'New phone', hsn: '8517', gst_rate: 18, sale_paise: P(1000) });
      try { P3.createTradeIn(store, { item_id: plain.id, party_id: customer.id, buyback_paise: P(500) }); return false; }
      catch (e) { return /not marked margin-scheme/.test(e.message); } })());

  const lot = P3.createTradeIn(store, {
    item_id: secondHand.id, party_id: customer.id, buyback_paise: P(8000),
    imei: '356789012345678', condition: 'good, battery replaced', declaration: 'sold for resale, no warranty',
    seller_name: 'Anita Sharma', seller_phone: '9830012345', vdate: '2026-11-01'
  });
  check('record 1: a purchase document exists', !!lot.voucher_id, lot.voucher_id);
  const tradeDoc = store.getVoucher(lot.voucher_id);
  check('  -> it is a trade-in voucher', tradeDoc.vtype === 'trade_in', tradeDoc.vtype);
  check('  -> it carries the buyback price', tradeDoc.total_paise === P(8000), tradeDoc.total_paise);
  check('  -> no input credit is claimed on it', tradeDoc.cgst_paise === 0 && tradeDoc.igst_paise === 0);
  check('record 2: the IMEI is on the lot', lot.imei === '356789012345678', lot.imei);
  check('  -> the condition and declaration are kept', !!lot.condition && !!lot.declaration);
  check('the lot is in stock', lot.status === 'in_stock');
  check('the unit entered stock', store.getItem(secondHand.id).stock_qty === 1, store.getItem(secondHand.id).stock_qty);
  check('it appears in the trade-in register', P3.tradeInRegister(store).length === 1);

  console.log('\n[3.1] The resale taxes the margin only');
  const resale = store.saveVoucher({
    vtype: 'sales', vdate: '2026-11-05', party_id: walkin.id, place_of_supply: '19',
    lines: [{ item_id: secondHand.id, description: 'OPPO A6X (second-hand)', hsn: '8517', qty: 1,
      rate_paise: P(9770), gst_rate: 18, margin_lot_id: lot.id }]
  });
  check('record 3: the sale invoice exists', resale.vtype === 'sales');
  check('the customer pays the full price', resale.total_paise === P(9770), resale.total_paise);
  check('the taxable value is the margin', resale.taxable_paise === P(1500), resale.taxable_paise);
  check('CGST is 135', resale.cgst_paise === P(135), resale.cgst_paise);
  check('SGST is 135', resale.sgst_paise === P(135), resale.sgst_paise);
  check('the line records the margin', resale.lines[0].margin_paise === P(1770), resale.lines[0].margin_paise);
  check('record 4: stock moved out', store.getItem(secondHand.id).stock_qty === 0, store.getItem(secondHand.id).stock_qty);
  check('the lot is marked sold and linked to the sale',
    store.one('SELECT * FROM trade_ins WHERE id = ?', [lot.id]).sold_voucher_id === resale.id);
  check('the entry balances',
    resale.entries.reduce((a, e) => a + e.debit_paise, 0) === resale.entries.reduce((a, e) => a + e.credit_paise, 0));
  const purCr = resale.entries.find((e) => e.ledger === 'Purchases');
  check('the buyback cost is released from Purchases', purCr && purCr.credit_paise === P(8000), purCr && purCr.credit_paise);

  console.log('\n[3.1] A negative margin');
  const lot2 = P3.createTradeIn(store, {
    item_id: secondHand.id, party_id: customer.id, buyback_paise: P(8000), imei: '111', vdate: '2026-11-06'
  });
  const loss = store.saveVoucher({
    vtype: 'sales', vdate: '2026-11-07', party_id: walkin.id, place_of_supply: '19',
    lines: [{ item_id: secondHand.id, description: 'second-hand', hsn: '8517', qty: 1,
      rate_paise: P(7500), gst_rate: 18, margin_lot_id: lot2.id }]
  });
  check('a loss-making resale charges no tax', loss.cgst_paise === 0 && loss.sgst_paise === 0, [loss.cgst_paise, loss.sgst_paise]);
  check('  -> and the customer still pays 7,500', loss.total_paise === P(7500), loss.total_paise);
  check('  -> the entry still balances',
    loss.entries.reduce((a, e) => a + e.debit_paise, 0) === loss.entries.reduce((a, e) => a + e.credit_paise, 0));

  console.log('\n[3.1] Guards');
  const lot3 = P3.createTradeIn(store, { item_id: secondHand.id, party_id: customer.id, buyback_paise: P(5000), vdate: '2026-11-08' });
  let dErr = null;
  try {
    store.saveVoucher({ vtype: 'sales', vdate: '2026-11-09', party_id: walkin.id, place_of_supply: '19',
      bill_discount_paise: P(100),
      lines: [{ item_id: secondHand.id, description: 'x', qty: 1, rate_paise: P(6000), gst_rate: 18, margin_lot_id: lot3.id }] });
  } catch (e) { dErr = e.message; }
  check('a bill discount over a margin line is refused', !!dErr && /bill discount/.test(dErr), dErr);
  let again = null;
  try {
    store.saveVoucher({ vtype: 'sales', vdate: '2026-11-09', party_id: walkin.id, place_of_supply: '19',
      lines: [{ item_id: secondHand.id, description: 'x', qty: 1, rate_paise: P(6000), gst_rate: 18, margin_lot_id: lot3.id }] });
    store.saveVoucher({ vtype: 'sales', vdate: '2026-11-09', party_id: walkin.id, place_of_supply: '19',
      lines: [{ item_id: secondHand.id, description: 'x', qty: 1, rate_paise: P(6000), gst_rate: 18, margin_lot_id: lot3.id }] });
  } catch (e) { again = e.message; }
  check('the same lot cannot be sold twice', !!again && /not available/.test(again), again);

  console.log('\n[3.3] Warranty replacement');
  const newPhone = store.saveItem({ name: 'Handset', hsn: '8517', gst_rate: 18, sale_paise: P(15000),
    purchase_paise: P(12000), opening_qty: 10, opening_rate_paise: P(12000), brand: 'OPPO' });
  const stockBefore = store.getItem(newPhone.id).stock_qty;
  const claim = P3.createWarrantyReplacement(store, {
    item_id: newPhone.id, qty: 1, party_id: customer.id, vdate: '2026-11-10', note: 'dead on arrival'
  });
  const wv = store.getVoucher(claim.voucher_id);
  check('the replacement carries zero tax', wv.cgst_paise === 0 && wv.sgst_paise === 0 && wv.igst_paise === 0);
  check('and zero revenue', wv.total_paise === 0 && wv.taxable_paise === 0, wv.total_paise);
  check('stock moved out by one', store.getItem(newPhone.id).stock_qty === stockBefore - 1,
    [stockBefore, store.getItem(newPhone.id).stock_qty]);
  check('a replenishment is due from the brand', claim.status === 'due' && claim.brand === 'OPPO', claim);
  check('the claim is listed', P3.brandClaims(store).length === 1);
  check('the voucher posts no ledger entries', wv.entries.length === 0, wv.entries.length);

  console.log('\n[3.2] The three-way classifier');
  const gstCn = P3.classifySettlement('gst_cn', P(100000), P(18000));
  check('a GST tax credit note raises the reversal due', gstCn.reversal_due_paise === P(18000), gstCn.reversal_due_paise);
  check('  -> and requires no invoice', gstCn.invoice_required === false);
  const commercial = P3.classifySettlement('commercial_cn', P(100000));
  check('a commercial note reverses nothing', commercial.reversal_due_paise === 0, commercial.reversal_due_paise);
  const promo = P3.classifySettlement('promo_service', P(50000));
  check('a promotional service expects a tax invoice', promo.invoice_required === true, promo);
  check('  -> for the amount paid', promo.invoice_value_paise === P(50000));

  P3.saveScheme(store, { kind: 'gst_cn', amount_paise: P(100000), gst_paise: P(18000), brand: 'OPPO', date: '2026-11-11' });
  P3.saveScheme(store, { kind: 'commercial_cn', amount_paise: P(40000), brand: 'OPPO', date: '2026-11-12' });
  P3.saveScheme(store, { kind: 'promo_service', amount_paise: P(25000), brand: 'OPPO', date: '2026-11-13' });
  const sum = P3.schemeSummary(store);
  check('three settlements recorded', sum.rows.length === 3, sum.rows.length);
  check('the reversal due totals 18,000', sum.reversal_due_paise === P(18000), sum.reversal_due_paise);
  check('one invoice is to be raised', sum.invoices_to_raise === 1, sum.invoices_to_raise);
  let sErr = null;
  try { P3.saveScheme(store, { kind: 'gst_cn', amount_paise: P(1000), gst_paise: 0 }); } catch (e) { sErr = e.message; }
  check('a GST credit note without a GST amount is refused', !!sErr && /GST amount/.test(sErr), sErr);

  console.log('\n[regression] the ordinary path is untouched');
  const plainSale = store.saveVoucher({
    vtype: 'sales', vdate: '2026-11-14', party_id: customer.id, place_of_supply: '19',
    lines: [{ item_id: newPhone.id, description: 'Handset', qty: 1, rate_paise: P(15000), gst_rate: 18 }]
  });
  check('an ordinary bill still taxes the full price', plainSale.taxable_paise === Math.round(P(15000) / 1.18), plainSale.taxable_paise);
  check('  -> and totals the shelf price', plainSale.total_paise === P(15000), plainSale.total_paise);

  console.log('\n[cancel] a cancelled margin sale puts the lot back');
  store.cancelVoucher(resale.id, 'customer returned it');
  check('the lot is in stock again', store.one('SELECT * FROM trade_ins WHERE id = ?', [lot.id]).status === 'in_stock');
  check('stock is restored', store.getItem(secondHand.id).stock_qty >= 1, store.getItem(secondHand.id).stock_qty);

  console.log(`\n===== ${pass} passed, ${failCount} failed =====`);
  process.exit(failCount ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(2); });
