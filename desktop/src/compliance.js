'use strict';
/**
 * Compliance rules — the Phase 1 and Phase 4 builds of the PenKhata implementation plan.
 *
 * Every rule here exists because the law, not the app, decides it:
 *   1.1  invoice series: length, characters, per-year reset
 *   1.2  cancelled numbers kept forever and reportable
 *   1.3  GSTR-1 Table 13 — series-wise issued / cancelled / net issued
 *   1.4  cash guardrails, all three limbs of Section 269ST
 *   1.5  two mandatory gates: Rule 46(e) address at 50,000, Rule 159 PAN at 2 lakh
 *   4.2  credit note deadline
 *
 * Amounts are integer paise throughout.
 */

const RUPEE = 100;
const CASH_LIMIT_PAISE = 200000 * RUPEE;    // Section 269ST: 2,00,000 in cash
const ADDRESS_GATE_PAISE = 50000 * RUPEE;   // Rule 46(e): unregistered buyer, 50,000 taxable
const PAN_GATE_PAISE = 200000 * RUPEE;      // Rule 159: any sale above 2,00,000

// ---------------------------------------------------------------- 1.1 series
// Rule 46(b): not more than 16 characters, alphanumeric with hyphens and slashes only.
const SERIES_PATTERN = /^[A-Z0-9\-/]*$/;

function validateSeriesSegment(value, label, max) {
  const v = String(value == null ? '' : value).trim().toUpperCase();
  if (!v) return { ok: true, value: v };
  if (v.length > max) return { ok: false, value: v, error: `${label} is ${v.length} characters long; the maximum is ${max}.` };
  if (/\s/.test(v)) return { ok: false, value: v, error: `${label} cannot contain a space. Use a hyphen or a slash.` };
  if (v.includes('_')) return { ok: false, value: v, error: `${label} cannot contain an underscore. Use a hyphen or a slash.` };
  if (!SERIES_PATTERN.test(v)) return { ok: false, value: v, error: `${label} may only use A-Z, 0-9, hyphen and slash.` };
  return { ok: true, value: v };
}

function buildInvoiceNumber({ prefix, series, serial, width = 5, limit = 16 }) {
  const p = String(prefix == null ? '' : prefix).trim().toUpperCase();
  const s = String(series == null ? '' : series).trim().toUpperCase();
  const num = String(serial).padStart(width, '0');
  const vno = s ? `${p}/${s}/${num}` : `${p}/${num}`;
  if (vno.length > limit) {
    return {
      ok: false, vno,
      error: `"${vno}" is ${vno.length} characters; GST Rule 46(b) allows ${limit}. Shorten the prefix or the series by ${vno.length - limit}.`
    };
  }
  return { ok: true, vno };
}

// ---------------------------------------------------------------- 4.2 deadline
// A credit note for a bill of FY 2026-27 is allowed up to 30 November 2027, or the date the
// annual return for that year is filed, whichever is earlier. The app shows the statutory date.
function creditNoteDeadline(fyEndIso) {
  const year = Number(String(fyEndIso || '').slice(0, 4));
  if (!year) return null;
  return `${year}-11-30`;
}

function creditNoteWindow(fyEndIso, annualReturnFiledOn) {
  const statutory = creditNoteDeadline(fyEndIso);
  if (annualReturnFiledOn && annualReturnFiledOn < statutory) return annualReturnFiledOn;
  return statutory;
}

// ---------------------------------------------------------------- 1.4 cash
// Section 269ST bars receiving 2,00,000 or more in cash from a person in a day, in a single
// transaction, or in one event or occasion. A warning, never a block: the dealer must always be
// able to bill. Penalty is 100% of the amount received, on the receiver.
function cashWarnings(store, { partyId, vdate, cashPaise = 0, voucherId = null, windowDays = 7 }) {
  const warnings = [];
  if (!partyId || !cashPaise) return warnings;
  const party = store.getParty(partyId);
  if (!party) return warnings;

  const notThis = voucherId ? ' AND id != ?' : '';
  const p1 = voucherId ? [partyId, vdate, voucherId] : [partyId, vdate];

  // limb (a) — everything received in cash from this party today
  const daySales = store.one(
    `SELECT COALESCE(SUM(cash_paise),0) AS v FROM vouchers
     WHERE party_id = ? AND vdate = ? AND status = 'active' AND vtype = 'sales'${notThis}`, p1).v;
  const dayReceipts = store.one(
    `SELECT COALESCE(SUM(cash_paise),0) AS v FROM vouchers
     WHERE party_id = ? AND vdate = ? AND status = 'active' AND vtype = 'receipt'${notThis}`, p1).v;
  const dayTotal = Number(daySales) + Number(dayReceipts) + Math.round(cashPaise);
  if (dayTotal >= CASH_LIMIT_PAISE) {
    warnings.push({
      limb: 'a',
      amount_paise: dayTotal,
      message: `Section 269ST(a): cash from ${party.name} on ${vdate} reaches ₹${(dayTotal / 100).toLocaleString('en-IN')}. The limit is ₹2,00,000 per person per day. The penalty is 100% of the amount, and it falls on you.`
    });
  }

  // limb (b) — one bill paid in instalments over several days is still one transaction
  if (voucherId) {
    const linked = store.one(
      `SELECT COALESCE(SUM(cash_paise),0) AS v FROM vouchers
       WHERE ref_voucher_id = ? AND vtype = 'receipt' AND status = 'active'`, [voucherId]).v;
    const bill = store.one('SELECT COALESCE(cash_paise,0) AS v FROM vouchers WHERE id = ?', [voucherId]).v;
    const billCash = Number(bill) + Number(linked) + Math.round(cashPaise);
    if (billCash >= CASH_LIMIT_PAISE) {
      warnings.push({
        limb: 'b',
        amount_paise: billCash,
        message: `Section 269ST(b): cash against one bill reaches ₹${(billCash / 100).toLocaleString('en-IN')} across instalments. Splitting a single transaction over days does not take it below the ₹2,00,000 limit.`
      });
    }
  }

  // limb (c) — several bills for one purchase, taken in a short window
  const from = new Date(new Date(vdate + 'T00:00:00').getTime() - windowDays * 86400000)
    .toISOString().slice(0, 10);
  const recent = store.one(
    `SELECT COUNT(*) AS n, COALESCE(SUM(cash_paise),0) AS v FROM vouchers
     WHERE party_id = ? AND vtype = 'sales' AND status = 'active'
       AND vdate BETWEEN ? AND ?${notThis}`,
    voucherId ? [partyId, from, vdate, voucherId] : [partyId, from, vdate]);
  if (Number(recent.n) >= 2 && Number(recent.v) + Math.round(cashPaise) >= CASH_LIMIT_PAISE) {
    warnings.push({
      limb: 'c',
      amount_paise: Number(recent.v) + Math.round(cashPaise),
      message: `Section 269ST(c): ${recent.n + 1} bills to ${party.name} in the last ${windowDays} days together take ₹${((Number(recent.v) + Math.round(cashPaise)) / 100).toLocaleString('en-IN')} in cash. One purchase split into several bills is still one event.`
    });
  }
  return warnings;
}

// ---------------------------------------------------------------- 1.5 gates
// These are not warnings: below the threshold the bill saves, above it the invoice would be
// short of a particular the law requires, so it cannot.
function invoiceGates({ party, taxablePaise = 0, totalPaise = 0 }) {
  const errors = [];
  const unregistered = !(party && party.gstin);
  if (unregistered && Number(taxablePaise) >= ADDRESS_GATE_PAISE) {
    const missing = [];
    if (!party || !String(party.address || '').trim()) missing.push('address');
    if (!party || !String(party.state_code || '').trim()) missing.push('State with its code');
    if (missing.length) {
      errors.push(`Rule 46(e): a tax invoice to an unregistered buyer for ₹50,000 or more must carry the buyer's ${missing.join(' and ')}. Add it on the party, or reduce the bill.`);
    }
  }
  if (Number(totalPaise) > PAN_GATE_PAISE) {
    const hasPan = party && String(party.pan || '').trim();
    const hasForm = party && String(party.pan_form || '').trim();
    if (!hasPan && !hasForm) {
      errors.push(`Rule 159: a sale above ₹2,00,000 needs the buyer's PAN, or a Form 60/61 declaration where they have none. Record either on the party.`);
    }
  }
  return errors;
}

// ---------------------------------------------------------------- 1.3 Table 13
// GSTR-1 Table 13 is a statement about the series, not about the tax: for each series, the first
// and last number, how many were issued, how many cancelled, and the net issued.
const DOC_TYPE = { sales: 1, purchase: 2, credit_note: 3, debit_note: 4 };

function seriesOf(vno) {
  const parts = String(vno || '').split('/');
  return parts.length > 1 ? parts.slice(0, -1).join('/') : '(no series)';
}
function serialOf(vno) {
  const parts = String(vno || '').split('/');
  const last = parts[parts.length - 1];
  const n = parseInt(last, 10);
  return Number.isFinite(n) ? n : null;
}

function table13(store, from, to) {
  const rows = store.all(
    `SELECT vtype, vno, vdate, status FROM vouchers
     WHERE vdate BETWEEN ? AND ? AND vtype IN ('sales','credit_note','debit_note')
     ORDER BY vdate, id`, [from, to]);
  const groups = {};
  for (const r of rows) {
    const key = `${r.vtype}|${seriesOf(r.vno)}`;
    const g = groups[key] || (groups[key] = {
      vtype: r.vtype, doc_num: DOC_TYPE[r.vtype] || 6, series: seriesOf(r.vno),
      from: r.vno, to: r.vno, from_serial: serialOf(r.vno), to_serial: serialOf(r.vno),
      total: 0, cancelled: 0
    });
    g.total += 1;
    if (r.status === 'cancelled') g.cancelled += 1;
    const s = serialOf(r.vno);
    if (s !== null) {
      if (g.from_serial === null || s < g.from_serial) { g.from_serial = s; g.from = r.vno; }
      if (g.to_serial === null || s > g.to_serial) { g.to_serial = s; g.to = r.vno; }
    }
  }
  const out = Object.values(groups).map((g) => ({ ...g, net_issued: g.total - g.cancelled }))
    .sort((a, b) => (a.doc_num - b.doc_num) || String(a.series).localeCompare(String(b.series)));
  return {
    rows: out,
    totals: out.reduce((a, g) => {
      a.total += g.total; a.cancelled += g.cancelled; a.net_issued += g.net_issued; return a;
    }, { total: 0, cancelled: 0, net_issued: 0 })
  };
}

// The doc_issue section of the GSTR-1 JSON, built from the same numbers.
function docIssueSection(store, from, to) {
  const t = table13(store, from, to);
  const byDoc = {};
  for (const r of t.rows) {
    byDoc[r.doc_num] = byDoc[r.doc_num] || [];
    byDoc[r.doc_num].push({
      num: byDoc[r.doc_num].length + 1,
      from: r.from, to: r.to,
      totnum: r.total, cancel: r.cancelled, net_issue: r.net_issued
    });
  }
  return {
    doc_det: Object.keys(byDoc).sort().map((k) => ({
      doc_num: Number(k),
      docs: byDoc[k]
    }))
  };
}

module.exports = {
  CASH_LIMIT_PAISE, ADDRESS_GATE_PAISE, PAN_GATE_PAISE,
  validateSeriesSegment, buildInvoiceNumber, creditNoteDeadline, creditNoteWindow,
  cashWarnings, invoiceGates, table13, docIssueSection, seriesOf, serialOf, DOC_TYPE
};
