import test from "node:test";
import assert from "node:assert/strict";
import { lineTotals, invoiceTotals, divRound, rupees } from "../src/money.js";

// The two vectors written into docs/entity-schema.md. The build must reproduce them to the paise.
test("vector 1: 25000 inclusive, 18% GST, 3% discount, divide by 1.03", () => {
  const l = lineTotals({ qty: 1, rateInclTaxPaise: 2500000, gstBp: 1800, discountBp: 300 });
  assert.equal(l.taxablePaise, 2056936);
  assert.equal(l.amountPaise, 2427184);
  assert.equal(l.cgstPaise, 185124);
  assert.equal(l.sgstPaise, 185124);
  assert.equal(rupees(l.amountPaise), "24271.84");
});

test("vector 2: 18999 inclusive, 18% GST, 5% discount, odd paise lands in CGST", () => {
  const l = lineTotals({ qty: 1, rateInclTaxPaise: 1899900, gstBp: 1800, discountBp: 500 });
  assert.equal(l.taxablePaise, 1533414);
  assert.equal(l.amountPaise, 1809429);
  assert.equal(l.cgstPaise, 138008);
  assert.equal(l.sgstPaise, 138007);
});

test("dividing by 1.03 is not multiplying by 0.97 - the shop's rule, held on purpose", () => {
  const ours = lineTotals({ qty: 1, rateInclTaxPaise: 2500000, gstBp: 1800, discountBp: 300 });
  const naive = Math.round(2500000 * 0.97);
  assert.equal(ours.amountPaise, 2427184);
  assert.equal(naive, 2425000);
  assert.notEqual(ours.amountPaise, naive);
});

test("line-level rounding: 45 x 900 reproduces the real invoice to a paise", () => {
  const l = lineTotals({ qty: 45, rateInclTaxPaise: 90000, gstBp: 1800 });
  assert.equal(l.amountPaise, 4050000);
  assert.equal(l.taxablePaise, 3432203); // the paper says 3432204
  assert.equal(l.cgstPaise, 308899);     // the paper says 308898
  assert.equal(l.sgstPaise, 308898);
  assert.equal(l.taxablePaise + l.cgstPaise + l.sgstPaise, l.amountPaise);
});

test("scheme discount is taken off the gross before tax", () => {
  const l = lineTotals({ qty: 1, rateInclTaxPaise: 2249900, gstBp: 1800, schemeDiscountPaise: 300000 });
  assert.equal(l.amountPaise, 1949900);
  assert.equal(l.taxablePaise, 1652458);
  assert.equal(l.taxablePaise + l.cgstPaise + l.sgstPaise, l.amountPaise);
});

test("every line balances: taxable + cgst + sgst = amount, across a sweep of rates", () => {
  for (const gstBp of [0, 500, 1200, 1800, 2800]) {
    for (const rate of [1, 99, 1799, 15499, 22499, 36990, 429900]) {
      for (const disc of [0, 100, 300, 750]) {
        const l = lineTotals({ qty: 1, rateInclTaxPaise: rate, gstBp, discountBp: disc });
        assert.equal(l.taxablePaise + l.cgstPaise + l.sgstPaise, l.amountPaise,
          `gstBp=${gstBp} rate=${rate} disc=${disc}`);
      }
    }
  }
});

test("invoice totals add up with a round-off", () => {
  const lines = [
    lineTotals({ qty: 1, rateInclTaxPaise: 2249900, gstBp: 1800, schemeDiscountPaise: 300000 }),
    lineTotals({ qty: 1, rateInclTaxPaise: 179900, gstBp: 1800 }),
  ];
  const t = invoiceTotals(lines, 50);
  assert.equal(t.totalPaise, t.taxablePaise + t.cgstPaise + t.sgstPaise + t.roundOffPaise);
  assert.equal(t.linesAmountPaise, 1949900 + 179900);
});

test("divRound is half-up and exact", () => {
  assert.equal(divRound(5, 2), 3);
  assert.equal(divRound(4, 2), 2);
  assert.equal(divRound(0, 7), 0);
  assert.equal(divRound(617797, 2), 308899);
});

test("bad input is refused, not guessed", () => {
  assert.throws(() => lineTotals({ qty: 0, rateInclTaxPaise: 100, gstBp: 1800 }));
  assert.throws(() => lineTotals({ qty: 1.5, rateInclTaxPaise: 100, gstBp: 1800 }));
  assert.throws(() => lineTotals({ qty: 1, rateInclTaxPaise: 100.5, gstBp: 1800 }));
});
