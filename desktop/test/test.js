'use strict';
// Headless test of the CashKhata accounting core.
const fs = require('fs');
const path = require('path');
const { Store } = require('../src/db');
const { Reports } = require('../src/reports');

const TMP = path.join(__dirname, 'test.db');
if (fs.existsSync(TMP)) fs.unlinkSync(TMP);

let pass = 0, failCount = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' -> ' + JSON.stringify(extra) : '')); }
}

(async () => {
  const store = await new Store(TMP, path.join(__dirname, '../node_modules/sql.js/dist/sql-wasm.wasm')).init();
  const R = new Reports(store);

  store.saveCompany({
    name: 'Roy Traders', gstin: '19AABCU9603R1ZM', state_code: '19',
    address1: '12 MG Road', city: 'Kolkata', pincode: '700001',
    fy_start: '2026-04-01', fy_end: '2027-03-31', inv_prefix: 'CK', round_off: 1,
    price_mode: 'exclusive', discount_mode: 'percent'
  });

  const local = store.saveParty({ name: 'Sharma Kirana', kind: 'customer', gstin: '19AACCS1234K1Z5', state_code: '19', opening_paise: 500000 });
  const outstation = store.saveParty({ name: 'Mumbai Mart', kind: 'customer', gstin: '27AACCM5678L1Z2', state_code: '27' });
  const supplier = store.saveParty({ name: 'Bharat Distributors', kind: 'supplier', gstin: '19AADCB9012M1Z8', state_code: '19' });

  const soap = store.saveItem({ name: 'Detergent 1kg', hsn: '3402', uom: 'PCS', gst_rate: 18, sale_paise: 12000, purchase_paise: 9000, opening_qty: 10, opening_rate_paise: 9000, reorder_qty: 5 });
  const brush = store.saveItem({ name: 'Toothbrush', hsn: '9603', uom: 'PCS', gst_rate: 5, sale_paise: 3000, purchase_paise: 2000 });

  console.log('\n[1] Intra-state sale (CGST+SGST)');
  const s1 = store.saveVoucher({
    vtype: 'sales', vdate: '2026-11-10', party_id: local.id, place_of_supply: '19',
    lines: [
      { item_id: soap.id, description: 'Detergent 1kg', hsn: '3402', qty: 2, rate_paise: 12000, gst_rate: 18, uom: 'PCS' },
      { item_id: brush.id, description: 'Toothbrush', hsn: '9603', qty: 5, rate_paise: 3000, gst_rate: 5, uom: 'PCS' }
    ]
  });
  // taxable = 24000 + 15000 = 39000 ; cgst = 2160 + 375 = 2535 ; sgst same ; total 44070 -> round 44100
  check('taxable 390.00', s1.taxable_paise === 39000, s1.taxable_paise);
  check('cgst 25.35', s1.cgst_paise === 2535, s1.cgst_paise);
  check('sgst 25.35', s1.sgst_paise === 2535, s1.sgst_paise);
  check('igst 0', s1.igst_paise === 0);
  check('roundoff 0.30', s1.roundoff_paise === 30, s1.roundoff_paise);
  check('total 441.00', s1.total_paise === 44100, s1.total_paise);
  check('invoice no CK/26-27/0001', s1.vno === 'CK/26-27/0001', s1.vno);
  check('entries balance', s1.entries.reduce((a, e) => a + e.debit_paise, 0) === s1.entries.reduce((a, e) => a + e.credit_paise, 0));

  console.log('\n[2] Inter-state sale (IGST)');
  const s2 = store.saveVoucher({
    vtype: 'sales', vdate: '2026-11-12', party_id: outstation.id, place_of_supply: '27',
    lines: [{ item_id: soap.id, description: 'Detergent 1kg', hsn: '3402', qty: 10, rate_paise: 12000, gst_rate: 18, uom: 'PCS' }]
  });
  check('igst 216.00', s2.igst_paise === 21600, s2.igst_paise);
  check('cgst 0', s2.cgst_paise === 0);
  check('interstate flag', s2.interstate === 1);
  check('total 1416.00', s2.total_paise === 141600, s2.total_paise);

  console.log('\n[3] Purchase with ITC');
  const p1 = store.saveVoucher({
    vtype: 'purchase', vdate: '2026-11-05', party_id: supplier.id, place_of_supply: '19',
    lines: [{ item_id: soap.id, description: 'Detergent 1kg', hsn: '3402', qty: 20, rate_paise: 9000, gst_rate: 18, uom: 'PCS' }]
  });
  check('purchase taxable 1800', p1.taxable_paise === 180000, p1.taxable_paise);
  check('purchase cgst 162', p1.cgst_paise === 16200, p1.cgst_paise);

  console.log('\n[4] Receipt against party');
  const r1 = store.saveVoucher({ vtype: 'receipt', vdate: '2026-11-15', party_id: local.id, amount_paise: 300000, mode: 'bank' });
  check('receipt total 3000', r1.total_paise === 300000);

  console.log('\n[5] Credit note (sales return)');
  const cn = store.saveVoucher({
    vtype: 'credit_note', vdate: '2026-11-20', party_id: local.id, place_of_supply: '19', ref_voucher_id: s1.id,
    lines: [{ item_id: brush.id, description: 'Toothbrush', hsn: '9603', qty: 1, rate_paise: 3000, gst_rate: 5, uom: 'PCS' }]
  });
  check('cn taxable 30', cn.taxable_paise === 3000, cn.taxable_paise);

  console.log('\n[6] Stock movement');
  const it = store.getItem(soap.id);
  check('soap stock 10 + 20 - 2 - 10 = 18', it.stock_qty === 18, it.stock_qty);

  console.log('\n[7] Party balance');
  const parties = store.listParties('');
  const sharma = parties.find((p) => p.id === local.id);
  // 5000 opening + 441 - 3000 - 32.00 (CN 31.50 rounded) = 2409.00
  check('Sharma balance 2409.00', sharma.balance_paise === 240900, sharma.balance_paise);

  console.log('\n[8] GST summary');
  const g = R.gstSummary('2026-04-01', '2026-11-30');
  check('outward taxable 390+1200-30 = 1560', g.outward.taxable_paise === 156000, g.outward.taxable_paise);
  check('outward igst 216', g.outward.igst_paise === 21600, g.outward.igst_paise);
  check('itc cgst 162', g.itc.cgst_paise === 16200, g.itc.cgst_paise);
  check('net cgst 25.35-0.75-162 = -137.40', g.net_cgst_paise === 2535 - 75 - 16200, g.net_cgst_paise);

  console.log('\n[9] Trial balance + books');
  const tb = R.trialBalance('2026-04-01', '2027-03-31');
  check('trial balance balances', tb.tot.dr === tb.tot.cr, tb.tot);
  const pl = R.profitAndLoss('2026-04-01', '2027-03-31');
  const bs = R.balanceSheet('2026-11-30');
  check('balance sheet balances', Math.round(bs.difference_paise) === 0, bs.difference_paise);
  check('P&L has income', pl.total_income_paise > 0, pl.total_income_paise);

  console.log('\n[10] GSTR-1 JSON');
  const j = R.gstr1Json('2026-11-01');
  check('fp = 112026', j.fp === '112026', j.fp);
  check('2 B2B counterparties', j.b2b.length === 2, j.b2b.length);
  check('b2b invoice value', j.b2b.some((x) => x.inv[0].val === 441), j.b2b.map((x) => x.inv[0].val));
  check('hsn rows present', j.hsn.data.length >= 2, j.hsn.data.length);
  check('cdnr present', j.cdnr.length === 1, j.cdnr.length);
  const sharmaRow = j.b2b.find((x) => x.ctin === '19AACCS1234K1Z5');
  check('B2B itm_det rates', sharmaRow && sharmaRow.inv[0].itms.length === 2, sharmaRow && sharmaRow.inv[0].itms);

  console.log('\n[11] Cancellation');
  const cancelled = store.cancelVoucher(s1.id, 'Wrong rate');
  check('status cancelled', cancelled.status === 'cancelled');
  check('number retained', cancelled.vno === 'CK/26-27/0001');
  const g2 = R.gstSummary('2026-04-01', '2026-11-30');
  check('cancelled drops out of GST', g2.outward.taxable_paise === 117000, g2.outward.taxable_paise);
  check('stock restored after cancel', store.getItem(soap.id).stock_qty === 20, store.getItem(soap.id).stock_qty);

  console.log('\n[12] Validation');
  let err = null;
  try { store.saveParty({ name: 'Bad GST', gstin: '19ABC', state_code: '19' }); } catch (e) { err = e.message; }
  check('rejects bad GSTIN', !!err, err);
  err = null;
  try { store.saveVoucher({ vtype: 'sales', vdate: '2026-11-01', party_id: null, lines: [] }); } catch (e) { err = e.message; }
  check('rejects sale without party', !!err, err);
  store.saveSettings({ books_locked_upto: '2026-11-30' });
  err = null;
  try {
    store.saveVoucher({ vtype: 'sales', vdate: '2026-11-25', party_id: local.id, place_of_supply: '19',
      lines: [{ item_id: soap.id, description: 'x', qty: 1, rate_paise: 1000, gst_rate: 18 }] });
  } catch (e) { err = e.message; }
  check('respects book lock', !!err && /locked/i.test(err), err);

  console.log('\n[13] Audit trail');
  const audit = store.auditTrail(50);
  check('audit entries recorded', audit.length > 5, audit.length);

  console.log('\n[14] Opening balances rebuild');
  store.saveParty({ name: 'New Supplier', kind: 'supplier', state_code: '19', opening_paise: -100000 });
  const tb2 = R.trialBalance('2026-04-01', '2027-03-31');
  check('still balances after opening entry', tb2.tot.dr === tb2.tot.cr, tb2.tot);

  console.log(`\n===== ${pass} passed, ${failCount} failed =====`);
  process.exit(failCount ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(2); });
