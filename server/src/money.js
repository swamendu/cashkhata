// All money is integer paise. All rates are basis points: 1800 = 18%.
// The order of operations is fixed by docs/entity-schema.md and must not be "tidied".

/** Integer division, half-up. Exact: no floating point anywhere. */
export function divRound(num, den) {
  if (den <= 0) throw new Error("divRound: denominator must be positive");
  return Math.floor((2 * num + den) / (2 * den));
}

/**
 * One invoice line.
 *   gross = qty x rate, exact
 *   scheme discount is a rupee amount per unit, taken off the gross first
 *   otherwise a percentage discount divides the basic price by (1 + d) - never multiplies by (1 - d)
 *   tax = amount - taxable, so the three always add up
 */
export function lineTotals({
  qty,
  rateInclTaxPaise,
  gstBp,
  discountBp = 0,
  schemeDiscountPaise = 0,
}) {
  if (!Number.isInteger(qty) || qty <= 0) throw new Error("qty must be a positive integer");
  if (!Number.isInteger(rateInclTaxPaise) || rateInclTaxPaise < 0) throw new Error("rate must be integer paise");
  if (!Number.isInteger(gstBp) || gstBp < 0) throw new Error("gstBp must be integer basis points");

  const gross = qty * rateInclTaxPaise;
  let taxable;
  let amount;
  let discountPaise = 0;

  if (schemeDiscountPaise > 0) {
    const schemeTotal = schemeDiscountPaise * qty;
    amount = gross - schemeTotal;
    taxable = divRound(amount * 10000, 10000 + gstBp);
    discountPaise = schemeTotal;
  } else if (discountBp > 0) {
    const basic = divRound(gross * 10000, 10000 + gstBp);
    const discounted = divRound(basic * 10000, 10000 + discountBp);
    amount = divRound(discounted * (10000 + gstBp), 10000);
    taxable = discounted;
    discountPaise = gross - amount;
  } else {
    taxable = divRound(gross * 10000, 10000 + gstBp);
    amount = gross;
  }

  const tax = amount - taxable;
  const cgst = divRound(tax, 2);
  const sgst = tax - cgst; // the odd paise stays in CGST

  return { grossPaise: gross, taxablePaise: taxable, cgstPaise: cgst, sgstPaise: sgst, amountPaise: amount, discountPaise };
}

/** Invoice totals from computed lines. roundOffPaise is whatever the counter chose to round by. */
export function invoiceTotals(lines, roundOffPaise = 0) {
  const sum = (k) => lines.reduce((a, l) => a + l[k], 0);
  const taxable = sum("taxablePaise");
  const cgst = sum("cgstPaise");
  const sgst = sum("sgstPaise");
  const amount = sum("amountPaise");
  return {
    taxablePaise: taxable,
    cgstPaise: cgst,
    sgstPaise: sgst,
    igstPaise: 0,
    roundOffPaise,
    totalPaise: taxable + cgst + sgst + roundOffPaise,
    linesAmountPaise: amount,
  };
}

/** Rupees for display only. Never compute with the result. */
export function rupees(paise) {
  return (paise / 100).toFixed(2);
}
