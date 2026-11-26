import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { lineTotals, invoiceTotals } from "../src/money.js";

const here = dirname(fileURLToPath(import.meta.url));
const seed = JSON.parse(readFileSync(join(here, "..", "..", "seed", "day1.json"), "utf8"));

const sum = (rows, k) => rows.reduce((a, r) => a + (r[k] || 0), 0);

// ---- the code must reproduce the spreadsheet line for line -------------------
test("every invoice line recomputes to the paise from its own inputs", () => {
  const appByInvoice = new Map(seed.scheme_applications.map((a) => [a.invoice_no, a]));
  let checked = 0;
  for (const ln of seed.invoice_lines) {
    const app = appByInvoice.get(ln.invoice_no);
    const calc = lineTotals({
      qty: ln.qty,
      rateInclTaxPaise: ln.rate_incl_tax,
      gstBp: ln.gst_bp,
      discountBp: ln.discount_bp,
      schemeDiscountPaise: ln.scheme ? Math.round(app.total_discount / ln.qty) : 0,
    });
    assert.equal(calc.taxablePaise, ln.taxable, `${ln.invoice_no} taxable`);
    assert.equal(calc.cgstPaise, ln.cgst, `${ln.invoice_no} cgst`);
    assert.equal(calc.sgstPaise, ln.sgst, `${ln.invoice_no} sgst`);
    assert.equal(calc.amountPaise, ln.amount, `${ln.invoice_no} amount`);
    checked++;
  }
  assert.equal(checked, seed.invoice_lines.length);
});

// ---- the eight gates, in code, against the same data ------------------------
test("R2  taxable + cgst + sgst + igst + round_off = total, every invoice", () => {
  for (const inv of seed.invoices) {
    assert.equal(
      inv.taxable + inv.cgst + inv.sgst + inv.igst + inv.round_off, inv.total,
      `${inv.invoice_no} does not add up`);
  }
});

test("R2b sum of line amounts + round_off = sum of invoice totals", () => {
  const lines = sum(seed.invoice_lines, "amount");
  const roundOff = sum(seed.invoices, "round_off");
  const totals = sum(seed.invoices, "total");
  assert.equal(lines + roundOff, totals);
});

test("R2c per line: taxable + cgst + sgst = amount", () => {
  for (const ln of seed.invoice_lines) {
    assert.equal(ln.taxable + ln.cgst + ln.sgst, ln.amount, `${ln.invoice_no}`);
  }
});

test("R4a scheme: company share + dealer share = total discount", () => {
  for (const a of seed.scheme_applications) {
    assert.equal(a.company_share + a.dealer_share, a.total_discount, a.application);
  }
  assert.equal(sum(seed.scheme_applications, "company_share") +
               sum(seed.scheme_applications, "dealer_share"),
               sum(seed.scheme_applications, "total_discount"));
});

test("R3 cash a rep collected = received by a manager + still held", () => {
  const repCash = seed.payments
    .filter((p) => p.mode === "cash" && ["U-102", "U-103", "U-104"].includes(p.collected_by))
    .reduce((a, p) => a + p.amount, 0);
  const received = seed.cash_handovers
    .filter((h) => h.state === "received").reduce((a, h) => a + h.received, 0);
  const holding = seed.cash_handovers
    .filter((h) => h.state === "holding").reduce((a, h) => a + h.declared, 0);
  assert.equal(repCash, received + holding);
});

test("R5 issued invoices = numbers consumed minus cancelled", () => {
  const issued = seed.invoices.filter((i) => i.status === "issued").length;
  const consumed = seed.invoices.length;
  const cancelled = seed.invoices.filter((i) => i.status === "cancelled").length;
  assert.equal(issued, consumed - cancelled);
});

test("R6 units sold = qty invoiced + delivered with no invoice yet", () => {
  const sold = seed.stock_units.filter((u) => u.state === "sold");
  const qty = seed.invoice_lines.reduce((a, l) => a + l.qty, 0);
  const deliveredUnbilled = sold.filter((u) => !u.invoice_no).length;
  assert.equal(sold.length, qty + deliveredUnbilled);
  assert.equal(deliveredUnbilled, 2, "the two deliveries that left without an invoice");
});

test("R7 day close: collected - expenses - deposited = expected, variance zero", () => {
  const d = seed.day_close;
  assert.equal(d.cash_collected - d.cash_expenses - d.cash_deposited, d.cash_expected);
  assert.equal(d.cash_expected, d.cash_counted);
  assert.equal(d.variance, 0);
});

// ---- the shape of the day, so a future edit cannot quietly change it --------
test("the day is what it says it is", () => {
  assert.equal(seed.invoices.filter((i) => i.status === "issued").length, 30);
  assert.equal(seed.invoices.filter((i) => i.status === "cancelled").length, 1);
  assert.equal(sum(seed.invoices, "total"), 59250646);
  assert.equal(seed.outlets.length, 11);
  assert.equal(seed.registrations.length, 4);
});
