'use strict';
/**
 * Money engine — ported from PenKhata (app/src/main/java/com/example/penkhata/MainActivity.kt).
 *
 * PenKhata prices are TAX-INCLUSIVE: a line rate is the shelf price (MRP) and the GST inside it is
 * split out, rather than added on top. A discount percentage can mean two different things and the
 * shop decides which:
 *    divisor = true   price is (1 + d%) of the discounted value  ->  25,000 / 1.03
 *    divisor = false  d% off the price                           ->  25,000 x 0.97
 * A bill-level discount is spread across taxable value and tax in proportion, so the printed rows
 * add up. Exchange (old handset trade-in) comes off the grand total, never off the tax.
 *
 * Differences from the Kotlin original, both deliberate:
 *  - amounts are integer paise, not floating-point rupees (no drift on a 40-line bill)
 *  - the tax split is made exact: taxable is rounded, tax is the remainder, so
 *    taxable + cgst + sgst always equals the line net. Kotlin carries sub-paise values.
 */

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

/** Round UP to the whole rupee, in paise. 76922.115 -> 7692300 paise. */
function ceilToRupee(paise) {
  return Math.ceil(paise / 100 - 1e-9) * 100;
}

/**
 * netAfterDiscount — mirror of the Kotlin function of the same name.
 * 79,999 at 4% is 76,922.115: rounding down would quietly cost the shop 12 paise on every bill,
 * so the discounted price rounds up to the rupee: 76,923.
 */
function netAfterDiscount(grossPaise, discPct, divisor = true) {
  const d = clamp(Number(discPct) || 0, 0, 100);
  if (d === 0) return Math.round(grossPaise);
  const raw = divisor ? grossPaise / (1 + d / 100) : grossPaise * (1 - d / 100);
  return ceilToRupee(raw);
}

function discountAmount(grossPaise, discPct, divisor = true) {
  return grossPaise - netAfterDiscount(grossPaise, discPct, divisor);
}

/**
 * computeBill — the single place a bill is added up, so the screen, the PDF and the return
 * can never disagree.
 *
 * items: [{ qty, ratePaise, discountPct, gstRate, cessRate }]
 * Returns amounts in paise. Line `taxablePaise` + `taxPaise` === `netPaise`.
 */
function computeBill(items, opts = {}) {
  const {
    billDiscountPaise = 0, exchangePaise = 0, cashPaise = 0, upiPaise = 0, cardPaise = 0,
    sellerState = '', buyerState = '', divisor = true, financedPaise = 0, roundOff = true
  } = opts;

  let gross = 0, itemDiscount = 0, taxable = 0, tax = 0, cess = 0;
  const lines = [];

  for (const it of items || []) {
    const qty = Number(it.qty) || 0;
    const rate = Math.round(Number(it.ratePaise) || 0);
    const g = Math.round(qty * rate);
    const net = netAfterDiscount(g, it.discountPct, divisor);
    const d = g - net;
    const tr = clamp(Number(it.gstRate) || 0, 0, 100);
    const cr = clamp(Number(it.cessRate) || 0, 0, 100);
    // split the inclusive price: taxable = net / (1 + r), tax = the rest (exact, no drift)
    const base = Math.round(net / (1 + tr / 100));
    const taxLine = net - base;
    const cessLine = cr ? Math.round((net * cr) / (100 + cr)) : 0;
    gross += g; itemDiscount += d; taxable += base; tax += taxLine; cess += cessLine;
    lines.push({
      qty, ratePaise: rate, grossPaise: g, discountPaise: d, netPaise: net,
      taxablePaise: base, taxPaise: taxLine, cessPaise: cessLine, gstRate: tr, cessRate: cr
    });
  }

  const beforeBillDisc = taxable + tax + cess;
  const bd = clamp(Math.round(billDiscountPaise), 0, beforeBillDisc);
  const keep = beforeBillDisc > 0 ? (beforeBillDisc - bd) / beforeBillDisc : 0;

  // spread the bill discount in proportion; taxable is rounded and the tax takes the remainder,
  // so taxable + tax + cess always equals (beforeBillDisc - bd) to the paisa
  const afterDisc = beforeBillDisc - bd;
  const taxableAfter = Math.round(taxable * keep);
  const cessAfter = Math.round(cess * keep);
  const taxAfter = afterDisc - taxableAfter - cessAfter;

  const preRound = afterDisc;
  const rounded = roundOff ? Math.round(preRound / 100) * 100 : preRound;
  const roundOffPaise = rounded - preRound;

  const seller = String(sellerState || '').trim();
  const buyer = String(buyerState || '').trim();
  const interState = seller !== '' && buyer !== '' && seller !== buyer;

  const cgst = interState ? 0 : Math.round(taxAfter / 2);
  const sgst = interState ? 0 : taxAfter - cgst;
  const igst = interState ? taxAfter : 0;

  const paid = Math.round(cashPaise) + Math.round(upiPaise) + Math.round(cardPaise);
  const financed = Math.max(0, Math.round(financedPaise));
  const grand = rounded - Math.round(exchangePaise);

  return {
    lines, grossPaise: gross, itemDiscountPaise: itemDiscount, billDiscountPaise: bd,
    taxablePaise: taxableAfter, cgstPaise: cgst, sgstPaise: sgst, igstPaise: igst,
    cessPaise: cessAfter, taxPaise: taxAfter, roundOffPaise,
    grandPaise: grand, exchangePaise: Math.round(exchangePaise),
    cashPaise: Math.round(cashPaise), upiPaise: Math.round(upiPaise), cardPaise: Math.round(cardPaise),
    paidPaise: paid, financedPaise: financed, balancePaise: grand - paid - financed,
    interState, discountDivisor: !!divisor
  };
}

/** Finance block: down payment = bill - disbursement, rounded UP to the rupee. */
function downPayment(billTotalPaise, disbursementPaise) {
  return ceilToRupee(billTotalPaise - disbursementPaise);
}

/** Slab scheme: the achieved slab's rate applies to EVERY unit. */
function slabProgress(units, slabs) {
  let hit = null;
  for (const s of slabs || []) {
    if (units >= s.from && (hit === null || s.from > hit.from)) hit = s;
  }
  return hit === null ? 0 : units * hit.perUnit;
}

/** True margin: the scheme is income, the dealer share and interest subsidy are cost. */
function trueMargin({ sales, cogs, schemeEarned = 0, dealerShare = 0, interestSubsidy = 0 }) {
  return sales - cogs + schemeEarned - dealerShare - interestSubsidy;
}

/** GSTR-1 classification. 2.5 lakh only splits B2C when the supply is inter-state. */
const B2C_LARGE_LIMIT = 25000000; // paise
function gstr1Section(gstin, totalPaise, interState) {
  if (String(gstin || '').trim() !== '') return 'B2B';
  if (interState && totalPaise > B2C_LARGE_LIMIT) return 'B2C large';
  return 'B2C small';
}

/** Ageing buckets, shared by stock and receivables. */
const AGE_BUCKETS = [['0-30', 0, 30], ['31-60', 31, 60], ['61-90', 61, 90], ['90+', 91, 1e9]];
function ageBucket(days) {
  for (const [label, lo, hi] of AGE_BUCKETS) if (days >= lo && days <= hi) return label;
  return '?';
}

/** Days between an ISO date and a reference date (default: today). */
function daysSince(iso, refIso) {
  if (!iso) return 0;
  const a = new Date(iso + 'T00:00:00');
  const b = refIso ? new Date(refIso + 'T00:00:00') : new Date();
  return Math.floor((b - a) / 86400000);
}

/** Indian financial year label for a date, e.g. "25-26" after 1 April 2025. */
function fyLabel(dateStr) {
  const d = dateStr ? new Date(dateStr + 'T00:00:00') : new Date();
  const y = d.getFullYear();
  const start = d.getMonth() + 1 >= 4 ? y : y - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}

const API = {
  ceilToRupee, netAfterDiscount, discountAmount, computeBill, downPayment,
  slabProgress, trueMargin, gstr1Section, B2C_LARGE_LIMIT, AGE_BUCKETS, ageBucket,
  daysSince, fyLabel, clamp
};

// Loaded by the Electron main process (require) and by the renderer (<script>), so the preview
// on screen and the number saved to the database come from the same code.
if (typeof module !== 'undefined' && module.exports) module.exports = API;
if (typeof window !== 'undefined') window.Money = API;
