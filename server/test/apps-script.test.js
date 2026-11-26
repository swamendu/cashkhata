// The deployed Apps Script build must carry the same money maths as the server.
// This reads the generated Code.gs, lifts the money block out of it, and runs the
// documented vectors against it — so the two can never drift apart silently.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const code = readFileSync(join(here, "..", "..", "apps-script", "Code.gs"), "utf8");

const start = code.indexOf("// ===== MONEY");
const end = code.indexOf("// ===== end money");
assert.ok(start > 0 && end > start, "the money markers are missing from Code.gs");
const block = code.slice(start, end);

const money = new Function(block + "\nreturn { lineTotals, invoiceTotals, divRound, rupees };")();
const { lineTotals, invoiceTotals, divRound, rupees } = money;

test("the deployed build reproduces vector 1 to the paise", () => {
  const l = lineTotals({ qty: 1, rateInclTaxPaise: 2500000, gstBp: 1800, discountBp: 300 });
  assert.equal(l.taxablePaise, 2056936);
  assert.equal(l.amountPaise, 2427184);
  assert.equal(l.cgstPaise, 185124);
  assert.equal(l.sgstPaise, 185124);
});

test("the deployed build reproduces vector 2, odd paise in CGST", () => {
  const l = lineTotals({ qty: 1, rateInclTaxPaise: 1899900, gstBp: 1800, discountBp: 500 });
  assert.equal(l.taxablePaise, 1533414);
  assert.equal(l.amountPaise, 1809429);
  assert.equal(l.cgstPaise, 138008);
  assert.equal(l.sgstPaise, 138007);
});

test("the deployed build reproduces the 45-unit soundbar line", () => {
  const l = lineTotals({ qty: 45, rateInclTaxPaise: 90000, gstBp: 1800 });
  assert.equal(l.taxablePaise, 3432203);
  assert.equal(l.amountPaise, 4050000);
  assert.equal(l.taxablePaise + l.cgstPaise + l.sgstPaise, l.amountPaise);
});

test("the deployed build refuses bad input the same way", () => {
  assert.throws(() => lineTotals({ qty: 0, rateInclTaxPaise: 100, gstBp: 1800 }));
  assert.throws(() => lineTotals({ qty: 1.5, rateInclTaxPaise: 100, gstBp: 1800 }));
});

test("divRound and invoiceTotals survive the port", () => {
  assert.equal(divRound(5, 2), 3);
  assert.equal(divRound(617797, 2), 308899);
  const t = invoiceTotals([lineTotals({ qty: 1, rateInclTaxPaise: 2249900, gstBp: 1800, schemeDiscountPaise: 300000 })], 50);
  assert.equal(t.totalPaise, t.taxablePaise + t.cgstPaise + t.sgstPaise + t.roundOffPaise);
  assert.equal(rupees(t.totalPaise).includes("."), true);
});

test("Code.gs is syntactically valid JavaScript", () => {
  // Apps Script globals are undefined here; this only checks the syntax parses.
  assert.doesNotThrow(() => new Function(code));
});
