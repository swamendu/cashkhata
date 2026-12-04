'use strict';
/**
 * Phase 3 — capture the money.
 *
 * 3.1 Margin scheme on exchanges. A phone taken in is a purchase document, a lot with an IMEI, a
 *     stock movement and a link to its resale. The resale is taxed on the margin alone, inclusive of
 *     tax, and a negative margin is ignored rather than offset against another phone.
 * 3.2 Three-way settlement classifier. A brand payout is not one thing: a commercial credit note
 *     changes nothing, a GST tax credit note forces an input-credit reversal through IMS, and a
 *     promotional service needs a tax invoice raised on the brand.
 * 3.3 Warranty replacement. A free replacement moves stock out with zero tax and zero revenue, and
 *     records what the brand owes back.
 *
 * Cautious by design: none of this runs unless a document of the new kind is created. An ordinary
 * bill through the ordinary path is untouched.
 */

const RUPEE = 100;
const num = (x) => Number(x || 0);
const round = (x) => Math.round(x);

// ---------------------------------------------------------------- 3.1 margin
// Margin is inclusive of tax: buy at 8,000, sell at 9,770, margin 1,770, taxable 1,500, GST 270.
// A repair cost between the two (say a 1,200 battery) is a business expense, not part of the margin.
function marginTax({ saleInclusivePaise, buybackPaise, gstRate = 18 }) {
  const sale = round(saleInclusivePaise);
  const buyback = round(buybackPaise);
  const margin = sale - buyback;
  if (margin <= 0) {
    return { margin_paise: margin, taxable_paise: 0, tax_paise: 0, cost_released_paise: sale, negative: true };
  }
  const rate = Math.min(Math.max(num(gstRate), 0), 100);
  const taxable = round(margin / (1 + rate / 100));
  const tax = margin - taxable;
  return { margin_paise: margin, taxable_paise: taxable, tax_paise: tax, cost_released_paise: buyback, negative: false };
}

// One stored line for a margin sale, with the tax on the margin and the full sale price as the total.
function buildMarginLine(line, { interstate, buybackPaise, gstRate }) {
  const qty = num(line.qty) || 0;
  const rate = round(num(line.rate_paise));
  const sale = round(qty * rate);
  const m = marginTax({ saleInclusivePaise: sale, buybackPaise, gstRate });
  const cgst = interstate ? 0 : round(m.tax_paise / 2);
  const sgst = interstate ? 0 : m.tax_paise - cgst;
  const igst = interstate ? m.tax_paise : 0;
  return {
    ...line,
    qty, rate_paise: rate,
    gross_paise: sale, discount_paise: 0, net_paise: sale,
    taxable_paise: m.taxable_paise,
    cgst_paise: cgst, sgst_paise: sgst, igst_paise: igst, cess_paise: 0,
    total_paise: sale,
    margin_paise: m.margin_paise,
    cost_released_paise: m.cost_released_paise,
    margin_negative: m.negative
  };
}

// Combine a normal bill (already computed) with its margin lines, then round once.
function mergeMarginTotals(base, marginLines, { roundOff = true } = {}) {
  const out = {
    ...base,
    lines: [...(base.lines || []), ...marginLines],
    taxable_paise: num(base.taxable_paise),
    cgst_paise: num(base.cgst_paise),
    sgst_paise: num(base.sgst_paise),
    igst_paise: num(base.igst_paise),
    cess_paise: num(base.cess_paise),
    subtotal_paise: num(base.subtotal_paise),
    discount_paise: num(base.discount_paise),
    bill_discount_paise: num(base.bill_discount_paise || 0)
  };
  let costReleased = 0;
  for (const l of marginLines) {
    out.taxable_paise += num(l.taxable_paise);
    out.cgst_paise += num(l.cgst_paise);
    out.sgst_paise += num(l.sgst_paise);
    out.igst_paise += num(l.igst_paise);
    out.subtotal_paise += num(l.gross_paise);
    costReleased += num(l.cost_released_paise);
  }
  out.margin_cost_released_paise = costReleased;

  // the customer pays the full sale price: margin tax + the cost of the unit taken in
  const before = out.taxable_paise + out.cgst_paise + out.sgst_paise + out.igst_paise + out.cess_paise + costReleased;
  const rounded = roundOff ? round(before / 100) * 100 : before;
  out.roundoff_paise = rounded - before;
  out.total_paise = rounded;
  return out;
}

// ---------------------------------------------------------------- 3.1 lots
function createTradeIn(store, p) {
  const item = store.getItem(p.item_id);
  if (!item) throw new Error('Pick the item taken in.');
  if (!num(item.margin_scheme)) throw new Error('This item is not marked margin-scheme. Tick "second-hand / margin scheme" on the item first.');
  const buyback = round(p.buyback_paise);
  if (buyback <= 0) throw new Error('Enter the buyback price.');
  if (!p.party_id) throw new Error('Record who the unit was bought from.');

  const v = store.saveVoucher({
    vtype: 'trade_in', vdate: p.vdate, party_id: p.party_id, place_of_supply: p.place_of_supply,
    narration: `Trade-in ${p.imei || ''} ${p.condition || ''}`.trim(),
    lines: [{ item_id: item.id, description: `${item.name} (second-hand)`, hsn: item.hsn, qty: 1,
      rate_paise: buyback, gst_rate: 0, uom: item.uom }]
  });

  store.db.run(
    `INSERT INTO trade_ins (item_id, voucher_id, imei, buyback_paise, condition, declaration,
       seller_name, seller_phone, status, created_at)
     VALUES (?,?,?,?,?,?,?,?,'in_stock',?)`,
    [item.id, v.id, p.imei || '', buyback, p.condition || '', p.declaration || '',
     p.seller_name || '', p.seller_phone || '',
     new Date().toISOString().replace('T', ' ').slice(0, 19)]);
  const id = store.lastId();
  store.persist();
  return store.one('SELECT * FROM trade_ins WHERE id = ?', [id]);
}

function availableLots(store, itemId) {
  return store.all(
    `SELECT * FROM trade_ins WHERE item_id = ? AND status = 'in_stock' ORDER BY created_at, id`, [itemId]);
}

function tradeInRegister(store) {
  return store.all(
    `SELECT t.*, i.name AS item_name, i.hsn AS hsn, v.vno AS purchase_vno, v.vdate AS purchase_date,
            sv.vno AS sale_vno, sv.vdate AS sale_date
     FROM trade_ins t
     LEFT JOIN items i ON i.id = t.item_id
     LEFT JOIN vouchers v ON v.id = t.voucher_id
     LEFT JOIN vouchers sv ON sv.id = t.sold_voucher_id
     ORDER BY t.created_at DESC, t.id DESC`);
}

// ---------------------------------------------------------------- 3.2 schemes
const SETTLEMENT_TYPES = {
  commercial_cn: {
    label: 'Commercial credit note',
    requires: 'nothing',
    explain: 'No GST adjustment on either side. Your input credit stays intact.'
  },
  gst_cn: {
    label: 'GST tax credit note',
    requires: 'reverse_credit',
    explain: 'The brand reduced tax on its side, so the matching input credit must be reversed in GSTR-3B, through IMS.'
  },
  promo_service: {
    label: 'Promotional service',
    requires: 'raise_invoice',
    explain: 'Payment for branding, exhibitions or campaigns is a service you supplied. Raise a tax invoice; the brand may claim credit on it.'
  }
};

function classifySettlement(kind, amountPaise, gstPaise = 0) {
  const t = SETTLEMENT_TYPES[kind];
  if (!t) throw new Error('Unknown settlement type');
  const amount = round(amountPaise);
  const gst = round(gstPaise);
  return {
    kind, label: t.label, requires: t.requires, explain: t.explain,
    amount_paise: amount,
    reversal_due_paise: t.requires === 'reverse_credit' ? gst : 0,
    invoice_required: t.requires === 'raise_invoice',
    invoice_value_paise: t.requires === 'raise_invoice' ? amount : 0
  };
}

function saveScheme(store, p) {
  const c = classifySettlement(p.kind, p.amount_paise, p.gst_paise);
  if (c.requires === 'reverse_credit' && !c.reversal_due_paise) {
    throw new Error('A GST tax credit note needs the GST amount the brand credited — that is what gets reversed.');
  }
  store.db.run(
    `INSERT INTO schemes (party_id, brand, name, kind, amount_paise, gst_paise, date, status, note, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [p.party_id || null, p.brand || '', p.name || '', p.kind, c.amount_paise, round(p.gst_paise || 0),
     p.date || new Date().toLocaleDateString('en-CA'), 'open', p.note || '',
     new Date().toISOString().replace('T', ' ').slice(0, 19)]);
  const id = store.lastId();
  store.persist();
  return schemeSummary(store).rows.find((r) => r.id === id);
}

function schemeSummary(store) {
  const raw = store.all(
    `SELECT s.*, COALESCE(p.name, s.brand, '—') AS party FROM schemes s
     LEFT JOIN parties p ON p.id = s.party_id ORDER BY s.date DESC, s.id DESC`);
  const rows = raw.map((r) => {
    const c = classifySettlement(r.kind, r.amount_paise, r.gst_paise);
    return { ...r, ...c };
  });
  return {
    rows,
    reversal_due_paise: rows.reduce((a, r) => a + r.reversal_due_paise, 0),
    invoices_to_raise: rows.filter((r) => r.invoice_required).length,
    invoices_value_paise: rows.filter((r) => r.invoice_required).reduce((a, r) => a + r.invoice_value_paise, 0),
    commercial_paise: rows.filter((r) => r.kind === 'commercial_cn').reduce((a, r) => a + r.amount_paise, 0)
  };
}

// ---------------------------------------------------------------- 3.3 warranty
// A free replacement carries no GST and no credit reversal. It must still move stock and record
// what the brand owes, or the trail breaks.
function createWarrantyReplacement(store, p) {
  const item = store.getItem(p.item_id);
  if (!item) throw new Error('Pick the item replaced.');
  const qty = num(p.qty) || 1;
  if (qty <= 0) throw new Error('Enter how many units were replaced.');

  const v = store.saveVoucher({
    vtype: 'warranty_out', vdate: p.vdate, party_id: p.party_id || null, place_of_supply: p.place_of_supply,
    narration: `Warranty replacement ${p.note || ''}`.trim(),
    lines: [{ item_id: item.id, description: `${item.name} (warranty replacement)`, hsn: item.hsn,
      qty, rate_paise: 0, gst_rate: 0, uom: item.uom }]
  });

  store.db.run(
    `INSERT INTO brand_claims (kind, item_id, qty, brand, party_id, voucher_id, date, status, note, created_at)
     VALUES ('warranty',?,?,?,?,?,?,'due',?,?)`,
    [item.id, qty, p.brand || item.brand || '', p.party_id || null, v.id, p.vdate || new Date().toLocaleDateString('en-CA'),
     p.note || '', new Date().toISOString().replace('T', ' ').slice(0, 19)]);
  const id = store.lastId();
  store.persist();
  return store.one('SELECT * FROM brand_claims WHERE id = ?', [id]);
}

function brandClaims(store) {
  return store.all(
    `SELECT b.*, i.name AS item_name, COALESCE(p.name,'—') AS customer, v.vno AS voucher_no
     FROM brand_claims b
     LEFT JOIN items i ON i.id = b.item_id
     LEFT JOIN parties p ON p.id = b.party_id
     LEFT JOIN vouchers v ON v.id = b.voucher_id
     ORDER BY b.date DESC, b.id DESC`);
}

// The open questions the plan hands to the accountant rather than deciding in code.
const CA_CHECKLIST = [
  {
    id: 'margin_print',
    question: 'Does a margin-scheme resale print as a Bill of Supply, or as a tax invoice with no tax breakout?',
    what_the_app_does: 'Prints a tax invoice with no per-line tax breakout, and shows the margin working on screen.'
  },
  {
    id: 'section14',
    question: 'On a rate-change straddle, is the implied credit reversed?',
    what_the_app_does: 'Flags the amount in the straddle report and posts nothing.'
  },
  {
    id: 'gst_cn',
    question: 'Which brand settlements are GST tax credit notes this quarter?',
    what_the_app_does: 'Classifies each settlement, totals the reversal due, and leaves the IMS action to you.'
  }
];

module.exports = {
  marginTax, buildMarginLine, mergeMarginTotals, createTradeIn, availableLots, tradeInRegister,
  SETTLEMENT_TYPES, classifySettlement, saveScheme, schemeSummary,
  createWarrantyReplacement, brandClaims, CA_CHECKLIST
};
