'use strict';
// Phase 1 and Phase 4 of the PenKhata implementation plan, against CashKhata.
// Every check below is one of the tests the plan names for that build.
const fs = require('fs');
const path = require('path');
const { Store } = require('../src/db');
const { Reports } = require('../src/reports');
const C = require('../src/compliance');

const WASM = path.join(__dirname, '../node_modules/sql.js/dist/sql-wasm.wasm');
let pass = 0, failCount = 0;
function check(name, cond, extra) {
  if (cond) pass++;
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' -> ' + JSON.stringify(extra) : '')); }
}
const P = (r) => Math.round(r * 100);

(async () => {
  const TMP = path.join(__dirname, 'compliance.db');
  if (fs.existsSync(TMP)) fs.unlinkSync(TMP);

  console.log('[1.1] Invoice series engine');
  check('four-character prefix with a five-digit serial is accepted',
    C.buildInvoiceNumber({ prefix: 'ABCD', serial: 1 }).ok === true);
  check('  -> number is ABCD/00001', C.buildInvoiceNumber({ prefix: 'ABCD', serial: 1 }).vno === 'ABCD/00001');
  const seventeen = C.buildInvoiceNumber({ prefix: 'ABCD', series: 'ABCDEF', serial: 1 });
  check('a six-character series pushes it over and is refused', seventeen.ok === false && seventeen.vno.length === 17, seventeen.vno);
  const sixteen = C.buildInvoiceNumber({ prefix: 'ABC', series: 'ABCDEF', serial: 1 });
  check('exactly sixteen characters passes', sixteen.ok === true && sixteen.vno.length === 16, sixteen.vno);
  check('seventeen fails', C.buildInvoiceNumber({ prefix: 'ABCD', series: 'ABCDEF', serial: 1 }).ok === false);
  check('a hyphen is allowed', C.validateSeriesSegment('A-B', 'Series', 6).ok === true);
  check('a slash is allowed', C.validateSeriesSegment('A/B', 'Series', 6).ok === true);
  check('a space is not', C.validateSeriesSegment('A B', 'Series', 6).ok === false);
  check('an underscore is not', C.validateSeriesSegment('A_B', 'Series', 6).ok === false);

  const store = await new Store(TMP, WASM).init();
  const R = new Reports(store);
  store.saveCompany({
    name: 'Roy Mobile', gstin: '19AABCU9603R1ZM', state_code: '19',
    fy_start: '2026-04-01', fy_end: '2027-03-31', inv_prefix: 'RM', round_off: 1,
    price_mode: 'inclusive', discount_mode: 'divisor'
  });
  const buyer = store.saveParty({
    name: 'Anita Sharma', kind: 'customer', state_code: '19', gstin: '19AACCS1234K1Z5',
    address: '12 MG Road, Kolkata', phone: '9830012345', pan: 'ABCDE1234F'
  });
  const walkin = store.saveParty({ name: 'Walk-in', kind: 'customer', state_code: '19' });
  const item = store.saveItem({ name: 'Handset', hsn: '8517', uom: 'PCS', gst_rate: 18,
    sale_paise: P(1000), purchase_paise: P(800), opening_qty: 100, opening_rate_paise: P(800) });

  const sell = (partyId, qty, date, extra = {}) => store.saveVoucher({
    vtype: 'sales', vdate: date, party_id: partyId, place_of_supply: '19',
    lines: [{ item_id: item.id, description: 'Handset', hsn: '8517', qty, rate_paise: P(1000), gst_rate: 18 }],
    ...extra
  });

  console.log('\n[1.2/1.3] Cancelled numbers and Table 13');
  const bills = [];
  for (let i = 1; i <= 10; i++) bills.push(sell(buyer.id, 1, `2026-11-${String(i).padStart(2, '0')}`));
  store.cancelVoucher(bills[2].id, 'wrong rate');
  store.cancelVoucher(bills[7].id, 'duplicate entry');
  const t13 = R.table13('2026-11-01', '2026-11-30');
  check('ten issued, two cancelled, eight net', t13.totals.total === 10 && t13.totals.cancelled === 2 && t13.totals.net_issued === 8, t13.totals);
  check('one series row', t13.rows.length === 1, t13.rows.length);
  check('series runs from the first number to the last', t13.rows[0].from === 'RM/26-27/0001' && t13.rows[0].to === 'RM/26-27/0010', t13.rows[0]);
  const cancelled = R.cancelledRegister('2026-11-01', '2026-11-30');
  check('cancelled numbers are still listed', cancelled.rows.length === 2, cancelled.rows.length);
  check('cancelled numbers were not reused', bills[2].vno !== bills[9].vno);
  const g1 = R.gstr1Json('2026-11-01');
  check('GSTR-1 carries doc_issue (Table 13)', g1.doc_issue && g1.doc_issue.doc_det.length >= 1, g1.doc_issue);
  check('  -> net_issue in the JSON', g1.doc_issue.doc_det[0].docs[0].net_issue === 8, g1.doc_issue.doc_det[0].docs[0]);

  console.log('\n[1.4] Cash guardrails, three limbs');
  const c1 = store.saveParty({ name: 'Cash A', kind: 'customer', state_code: '19', address: 'A street' });
  const c2 = store.saveParty({ name: 'Cash B', kind: 'customer', state_code: '19', address: 'B street' });
  let w = C.cashWarnings(store, { partyId: c1.id, vdate: '2026-11-20', cashPaise: P(99000) });
  check('ninety-nine thousand passes', w.length === 0, w);
  w = C.cashWarnings(store, { partyId: c1.id, vdate: '2026-11-20', cashPaise: P(200000) });
  check('two lakh is flagged', w.length >= 1 && w[0].limb === 'a', w);
  const dayBill = sell(c2.id, 2, '2026-11-21', { cash_paise: P(90000) });
  w = C.cashWarnings(store, { partyId: c2.id, vdate: '2026-11-21', cashPaise: P(90000), voucherId: dayBill.id });
  check('ninety thousand on the bill itself does not flag', w.filter((x) => x.limb === 'a').length === 0, w);
  // limb (b): instalments against one bill
  const inst = sell(c2.id, 2, '2026-11-22', { cash_paise: P(90000) });
  for (const d of ['2026-11-23', '2026-11-24']) {
    store.saveVoucher({ vtype: 'receipt', vdate: d, party_id: c2.id, amount_paise: P(90000), mode: 'cash', ref_voucher_id: inst.id });
  }
  w = C.cashWarnings(store, { partyId: c2.id, vdate: '2026-11-25', cashPaise: P(90000), voucherId: inst.id });
  check('ninety thousand on three days against one bill is flagged', w.some((x) => x.limb === 'b'), w);
  // two separate customers on the same day are not aggregated
  const d1 = store.saveParty({ name: 'Day A', kind: 'customer', state_code: '19', address: 'x' });
  const d2 = store.saveParty({ name: 'Day B', kind: 'customer', state_code: '19', address: 'y' });
  sell(d1.id, 150, '2026-11-26', { cash_paise: P(150000) });
  const wa = C.cashWarnings(store, { partyId: d2.id, vdate: '2026-11-26', cashPaise: P(150000) });
  check('two customers on the same day are not aggregated', wa.length === 0, wa);

  console.log('\n[1.5] The two mandatory gates');
  const noAddr = store.saveParty({ name: 'No Address', kind: 'customer', state_code: '19', phone: '9000000000' });
  let g = C.invoiceGates({ party: noAddr, taxablePaise: P(49000), totalPaise: P(49000) });
  check('a 49,000 bill saves with a phone number alone', g.length === 0, g);
  g = C.invoiceGates({ party: noAddr, taxablePaise: P(50000), totalPaise: P(50000) });
  check('50,000 asks for the address', g.length === 1 && /Rule 46\(e\)/.test(g[0]), g);
  const noPan = store.saveParty({ name: 'No PAN', kind: 'customer', state_code: '19', address: 'somewhere' });
  g = C.invoiceGates({ party: noPan, taxablePaise: P(200000), totalPaise: P(200000) });
  check('exactly two lakh needs no PAN', g.length === 0, g);
  g = C.invoiceGates({ party: noPan, taxablePaise: P(200001), totalPaise: P(200001) });
  check('two lakh and one rupee does', g.length === 1 && /Rule 159/.test(g[0]), g);
  let blocked = null;
  try { sell(noAddr.id, 60, '2026-11-27'); } catch (e) { blocked = e.message; }
  check('the gate actually blocks the save', !!blocked && /Rule 46\(e\)/.test(blocked), blocked);
  const form60 = store.saveParty({ name: 'Form Sixty', kind: 'customer', state_code: '19', address: 'z', pan_form: 'ACK123456' });
  check('Form 60 satisfies Rule 159 where there is no PAN',
    C.invoiceGates({ party: form60, taxablePaise: P(300000), totalPaise: P(300000) }).length === 0);

  console.log('\n[4.1] Audit log with before and after');
  const before = store.getParty(buyer.id);
  store.saveParty({ ...before, phone: '9999988888' });
  const entry = store.auditTrail(20).find((r) => r.entity === 'party' && r.action === 'update' && r.after_json);
  check('editing a customer records before and after', !!entry && !!entry.before_json && !!entry.after_json, entry && entry.detail);
  const b = JSON.parse(entry.before_json), a = JSON.parse(entry.after_json);
  check('the old phone is in "before"', b.phone === '9830012345', b.phone);
  check('the new phone is in "after"', a.phone === '9999988888', a.phone);
  let auditEdit = null;
  try { store.db.run("UPDATE audit_log SET detail = 'tampered' WHERE id = 1"); } catch (e) { auditEdit = e.message; }
  check('the log cannot be edited from the app', !!auditEdit && /audit trail cannot be edited/i.test(auditEdit), auditEdit);
  let auditDel = null;
  try { store.db.run('DELETE FROM audit_log WHERE id = 1'); } catch (e) { auditDel = e.message; }
  check('the log cannot be deleted', !!auditDel && /audit trail cannot be deleted/i.test(auditDel), auditDel);

  console.log('\n[4.2] Credit notes');
  check('deadline is 30 November of the following year', C.creditNoteDeadline('2027-03-31') === '2027-11-30', C.creditNoteDeadline('2027-03-31'));
  check('an earlier annual return pulls the deadline in', C.creditNoteWindow('2027-03-31', '2027-09-15') === '2027-09-15');
  const original = sell(buyer.id, 3, '2026-11-28');
  let cnErr = null;
  try {
    store.saveVoucher({ vtype: 'credit_note', vdate: '2026-11-29', party_id: buyer.id, place_of_supply: '19',
      lines: [{ item_id: item.id, description: 'Handset', qty: 1, rate_paise: P(1000), gst_rate: 18 }] });
  } catch (e) { cnErr = e.message; }
  check('a credit note without an invoice is refused', !!cnErr && /reference the invoice/.test(cnErr), cnErr);
  const cn = store.saveVoucher({
    vtype: 'credit_note', vdate: '2026-11-29', party_id: buyer.id, place_of_supply: '19',
    ref_voucher_id: original.id,
    lines: [{ item_id: item.id, description: 'Handset', qty: 3, rate_paise: P(1000), gst_rate: 18 }]
  });
  check('the credit note reverses the exact tax of the original',
    cn.taxable_paise === original.taxable_paise && cn.cgst_paise === original.cgst_paise && cn.sgst_paise === original.sgst_paise,
    [cn.taxable_paise, original.taxable_paise, cn.cgst_paise, original.cgst_paise]);
  check('the credit note keeps its own series within 16 characters', cn.vno.length <= 16, cn.vno);
  check('the credit note is linked to its invoice', cn.ref_voucher_id === original.id);

  console.log('\n[4.3] Immutability');
  let upd = null;
  try { store.db.run('UPDATE vouchers SET total_paise = 1 WHERE id = ?', [original.id]); } catch (e) { upd = e.message; }
  check('a posted bill cannot be re-priced', !!upd && /cannot be edited/.test(upd), upd);
  let del = null;
  try { store.db.run('DELETE FROM vouchers WHERE id = ?', [original.id]); } catch (e) { del = e.message; }
  check('a posted bill cannot be deleted', !!del && /cannot be deleted/.test(del), del);
  const sameDay = sell(buyer.id, 1, '2026-11-29');
  const cancelledSameDay = store.cancelVoucher(sameDay.id, 'mis-key');
  check('a same-day mis-key can still be cancelled', cancelledSameDay.status === 'cancelled');
  store.saveCompany({ ...store.getCompany(), gst_filed_upto: '2026-11-15' });
  let reported = null;
  try { store.cancelVoucher(bills[0].id, 'late change of mind'); } catch (e) { reported = e.message; }
  check('a bill in a reported period can only be corrected by a credit note',
    !!reported && /credit note/i.test(reported), reported);

  console.log('\n[series reset]');
  store.saveCompany({ ...store.getCompany(), series_reset_yearly: true, gst_filed_upto: '' });
  store.saveOutlet({ code: 'MUM', name: 'Mumbai', series: 'A' });
  store.saveCompany({ ...store.getCompany(), active_outlet: 'MUM' });
  const n1 = store.nextNumber('sales', '2026-11-30');
  const n2 = store.nextNumber('sales', '2026-11-30');
  const n3 = store.nextNumber('sales', '2027-04-02');
  check('serial advances inside the year', n2 === 'MUM/A/00002', [n1, n2]);
  check('serial restarts in the new financial year', n3 === 'MUM/A/00001', n3);

  console.log(`\n===== ${pass} passed, ${failCount} failed =====`);
  process.exit(failCount ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(2); });
