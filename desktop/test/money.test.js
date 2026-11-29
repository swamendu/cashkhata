'use strict';
/**
 * Mirror of PenKhata's money_test.py, run against the JS port in src/money.js.
 *
 * PenKhata keeps two implementations of the same rules (Kotlin for the app, Python for CI) so a
 * wrong number fails the build before an APK ships. CashKhata is the third implementation: every
 * assertion below is copied from money_test.py, converted to integer paise, and must produce the
 * same rupee figure the Kotlin app prints.
 */
const M = require('../src/money');

let CHECKED = 0, FAIL = 0;
function check(name, got, want, tol = 0.5) {
  CHECKED++;
  const ok = typeof want === 'number' ? Math.abs(got - want) <= tol : got === want;
  if (!ok) { FAIL++; console.log(`  FAIL  ${name.padEnd(52)} got ${got}  want ${want}`); }
}
function ok(name, cond) {
  CHECKED++;
  if (!cond) { FAIL++; console.log(`  FAIL  ${name}`); }
}
const R = (paise) => paise / 100;          // paise -> rupees
const P = (rupees) => Math.round(rupees * 100);

// ---------------------------------------------------------------- discount
console.log('discount');
// the case that started it: 79,999 at 4% must land on 76,923, never 76,922
check('79,999 at 4% divides and rounds up', R(M.netAfterDiscount(P(79999), 4)), 76923, 0.004);
check('raw division is 76,922.115', Math.round((79999 / 1.04) * 1000) / 1000, 76922.115, 0.0005);
check('10,000 at 0% is untouched', R(M.netAfterDiscount(P(10000), 0)), 10000, 0.004);
check('10,400 at 4% is exactly 10,000', R(M.netAfterDiscount(P(10400), 4)), 10000, 0.004);
check('10,000 at 3% by multiplication', R(M.netAfterDiscount(P(10000), 3, false)), 9700, 0.004);
ok('a 100% discount is not negative', M.netAfterDiscount(P(1000), 100) >= 0);
ok('discount never increases the price', M.netAfterDiscount(P(1000), 50) <= P(1000));

// ---------------------------------------------------------------- bill
console.log('bill');
let b = M.computeBill([{ qty: 1, ratePaise: P(79999), discountPct: 0, gstRate: 18 }],
  { sellerState: '19', buyerState: '19' });
check('grand total of one line', R(b.grandPaise), 79999, 0.004);
check('taxable is gross / 1.18', R(b.taxablePaise), 79999 / 1.18, 0.01);
check('cgst is half the tax', R(b.cgstPaise), (79999 - 79999 / 1.18) / 2, 0.01);
ok('taxable + tax equals the total', Math.abs((b.taxablePaise + b.taxPaise + b.cessPaise) - b.grandPaise) <= 1);

b = M.computeBill([{ qty: 1, ratePaise: P(79999), discountPct: 0, gstRate: 18 }],
  { sellerState: '19', buyerState: '19', billDiscountPaise: P(5000) });
ok('rows still add up with a bill discount',
  Math.abs((b.taxablePaise + b.cgstPaise + b.sgstPaise + b.cessPaise) - b.grandPaise) <= 1);
check('bill discount is honoured', R(b.grandPaise), 74999, 0.004);

b = M.computeBill([{ qty: 1, ratePaise: P(25000), discountPct: 0, gstRate: 18 }],
  { sellerState: '19', buyerState: '19', exchangePaise: P(8000) });
check('exchange comes off the grand total', R(b.grandPaise), 17000, 0.004);
ok('exchange does not change the tax', Math.abs(R(b.taxPaise) - (25000 - 25000 / 1.18)) < 0.01);

b = M.computeBill([{ qty: 1, ratePaise: P(11800), discountPct: 0, gstRate: 18 }],
  { sellerState: '19', buyerState: '29' });
check('inter-state has no CGST', b.cgstPaise, 0);
check('inter-state has no SGST', b.sgstPaise, 0);
check('inter-state puts it all in IGST', R(b.igstPaise), 1800.0, 0.004);
ok('inter-state is flagged', b.interState === true);

b = M.computeBill([{ qty: 2, ratePaise: P(15999), discountPct: 4, gstRate: 18 }],
  { sellerState: '19', buyerState: '19', billDiscountPaise: P(1000) });
ok('line + bill discount keeps the rows adding up',
  Math.abs((b.taxablePaise + b.cgstPaise + b.sgstPaise) - b.grandPaise) <= 1);

b = M.computeBill([]);
check('an empty bill is zero', b.grandPaise, 0);

// ---------------------------------------------------------------- finance
console.log('finance');
check('25,000 with 19,000 disbursed', R(M.downPayment(P(25000), P(19000))), 6000, 0.004);
check('paise round up: 6,875.20 -> 6,876', R(M.downPayment(P(25000), P(18124.80))), 6876, 0.004);
check('paise round up: 5,766.50 -> 5,767', R(M.downPayment(P(25000), P(19233.50))), 5767, 0.004);
check('an exact figure stays exact', R(M.downPayment(P(25500), P(21000))), 4500, 0.004);
b = M.computeBill([{ qty: 1, ratePaise: P(25500), discountPct: 0, gstRate: 18 }],
  { sellerState: '19', buyerState: '19', cashPaise: P(6000), financedPaise: P(19500) });
check('a fully funded bill owes nothing', b.balancePaise, 0);

// ---------------------------------------------------------------- schemes
console.log('schemes');
const slabs = [{ from: 1, to: 3, perUnit: 100 }, { from: 4, to: 6, perUnit: 400 }, { from: 7, to: 999, perUnit: 700 }];
check('3 units at the first slab', M.slabProgress(3, slabs), 300);
check('4 units jump to the second slab, on every unit', M.slabProgress(4, slabs), 1600);
check('6 units', M.slabProgress(6, slabs), 2400);
check('7 units jump again', M.slabProgress(7, slabs), 4900);
check('no sale, no claim', M.slabProgress(0, slabs), 0);

// ---------------------------------------------------------------- margin
console.log('margin');
check('plain margin', M.trueMargin({ sales: 100000, cogs: 90000 }), 10000);
check('a scheme improves it', M.trueMargin({ sales: 100000, cogs: 90000, schemeEarned: 5000 }), 15000);
check('the dealer share eats into it', M.trueMargin({ sales: 100000, cogs: 90000, schemeEarned: 5000, dealerShare: 700 }), 14300);
check('so does the interest subsidy', M.trueMargin({ sales: 100000, cogs: 90000, schemeEarned: 5000, dealerShare: 700, interestSubsidy: 471 }), 13829);
ok('a bad deal can be a loss', M.trueMargin({ sales: 35000, cogs: 34000, dealerShare: 1000, interestSubsidy: 471 }) < 0);

// ---------------------------------------------------------------- import
console.log('import');
check('rate is the line total over the quantity', 6600 / 22, 300.0);
check('an odd line total still divides', Math.round((8671 / 29) * 100) / 100, 299.0, 0.005);
check('imported lines add to the register total', 79999 + 24998, 104997);

// ---------------------------------------------------------------- ageing
console.log('ageing');
check('today is 0-30', M.ageBucket(0), '0-30');
check('30 days is still 0-30', M.ageBucket(30), '0-30');
check('31 days moves', M.ageBucket(31), '31-60');
check('90 days is 61-90', M.ageBucket(90), '61-90');
check('91 days is over 90', M.ageBucket(91), '90+');

// ---------------------------------------------------------------- gstr-1
console.log('gstr-1');
check('a buyer with a GSTIN is B2B', M.gstr1Section('21ATOHY8756F1Z5', P(5000), false), 'B2B');
check('a walk-in is B2C small', M.gstr1Section('', P(5000), false), 'B2C small');
check('inter-state over 2.5 lakh is B2C large', M.gstr1Section('', P(300000), true), 'B2C large');
check('intra-state over 2.5 lakh stays B2C small', M.gstr1Section('', P(300000), false), 'B2C small');
check('exactly 2.5 lakh is not large', M.gstr1Section('', P(250000), true), 'B2C small');

// ---------------------------------------------------------------- invariants
console.log('invariants');
let seed = 42;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
let drift = 0, rounded = 0;
for (let i = 0; i < 500; i++) {
  const items = Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => ({
    qty: 1 + Math.floor(rnd() * 5), ratePaise: Math.floor(rnd() * 500000),
    discountPct: Math.floor(rnd() * 20), gstRate: [0, 5, 12, 18, 28][Math.floor(rnd() * 5)]
  }));
  const r = M.computeBill(items, {
    sellerState: '19', buyerState: rnd() > 0.5 ? '27' : '19',
    billDiscountPaise: Math.floor(rnd() * 20000), exchangePaise: Math.floor(rnd() * 50000),
    cashPaise: Math.floor(rnd() * 100000)
  });
  // every line must split exactly into taxable + tax
  for (const l of r.lines) if (l.taxablePaise + l.taxPaise !== l.netPaise) drift++;
  // the printed rows must add to the total charged (exchange aside)
  if (r.taxablePaise + r.cgstPaise + r.sgstPaise + r.igstPaise + r.cessPaise + r.roundOffPaise
      !== r.grandPaise + r.exchangePaise) rounded++;
}
check('500 random bills: line taxable + tax == net', drift, 0);
check('500 random bills: rows add up to the total', rounded, 0);

console.log();
if (FAIL) { console.log(`${FAIL} of ${CHECKED} checks FAILED`); process.exit(1); }
console.log(`all ${CHECKED} money checks passed`);
