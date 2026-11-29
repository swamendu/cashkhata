'use strict';
/**
 * Phase 2 — give the app a memory.
 *
 * 2.1 Price history: an item's price is not a column, it is a row with a validity window. A new
 *     price closes the old row the day before and opens a new one. Nothing is ever overwritten, so
 *     "what did this cost in October" is a question with an answer.
 * 2.2 Rate history: a GST rate belongs to an HSN code and a period, not to a product. The billing
 *     lookup asks the table; when no rule covers the date it falls back to the rate on the product,
 *     exactly as the plan requires for old rows with no HSN.
 * 2.3 Straddle report: stock received at one rate and sold at another implies an input-credit
 *     difference. The app flags it and posts nothing — Section 14 is the accountant's call.
 *
 * Cautious by design: with no price rows and no rate rules, every function here returns null and
 * the app behaves exactly as it did before Phase 2.
 */

const RUPEE = 100;

function addDays(iso, n) {
  const d = new Date(String(iso) + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}
const todayISO = () => new Date().toLocaleDateString('en-CA');
const num = (x) => Number(x || 0);

// ---------------------------------------------------------------- 2.1 price
// The row in force on a date, or null. Null means "no history for this item on that date", and the
// caller falls back to the columns on the item — which is what every screen did before Phase 2.
function priceOn(store, itemId, dateIso) {
  if (!itemId || !dateIso) return null;
  const row = store.one(
    `SELECT * FROM item_price_history
     WHERE item_id = ? AND effective_from <= ? AND (effective_to IS NULL OR effective_to >= ?)
     ORDER BY effective_from DESC LIMIT 1`, [itemId, dateIso, dateIso]);
  return row || null;
}

function openPriceRow(store, itemId) {
  return store.one(
    'SELECT * FROM item_price_history WHERE item_id = ? AND effective_to IS NULL ORDER BY effective_from DESC LIMIT 1',
    [itemId]);
}

// Close the row in force, then open a new one from `from`. An existing row starting on the same
// date is replaced rather than duplicated, so running the same import twice changes nothing.
function recordPrice(store, itemId, { from, salePaise, purchasePaise, mrpPaise, source = 'item form' }) {
  const effectiveFrom = from || todayISO();
  const prices = {
    sale_paise: Math.round(num(salePaise)),
    purchase_paise: Math.round(num(purchasePaise)),
    mrp_paise: Math.round(num(mrpPaise))
  };

  const same = store.one('SELECT * FROM item_price_history WHERE item_id = ? AND effective_from = ?',
    [itemId, effectiveFrom]);
  if (same) {
    store.db.run(
      'UPDATE item_price_history SET sale_paise = ?, purchase_paise = ?, mrp_paise = ?, source = ? WHERE id = ?',
      [prices.sale_paise, prices.purchase_paise, prices.mrp_paise, source, same.id]);
    return store.one('SELECT * FROM item_price_history WHERE id = ?', [same.id]);
  }

  const current = store.one(
    `SELECT * FROM item_price_history
     WHERE item_id = ? AND effective_from <= ? AND (effective_to IS NULL OR effective_to >= ?)
     ORDER BY effective_from DESC LIMIT 1`, [itemId, effectiveFrom, effectiveFrom]);
  if (current) {
    // close the day before the new price takes effect
    store.db.run('UPDATE item_price_history SET effective_to = ? WHERE id = ?',
      [addDays(effectiveFrom, -1), current.id]);
  }

  // if a later row already exists (a future-dated price), cap this one before it
  const next = store.one(
    'SELECT * FROM item_price_history WHERE item_id = ? AND effective_from > ? ORDER BY effective_from ASC LIMIT 1',
    [itemId, effectiveFrom]);
  const effectiveTo = next ? addDays(next.effective_from, -1) : null;

  store.db.run(
    `INSERT INTO item_price_history (item_id, effective_from, effective_to, sale_paise, purchase_paise, mrp_paise, source, created_at)
     VALUES (?,?,?,?,?,?,?,?)`,
    [itemId, effectiveFrom, effectiveTo, prices.sale_paise, prices.purchase_paise, prices.mrp_paise,
     source, new Date().toISOString().replace('T', ' ').slice(0, 19)]);
  return store.one('SELECT * FROM item_price_history WHERE id = last_insert_rowid()');
}

function priceHistory(store, itemId) {
  return store.all('SELECT * FROM item_price_history WHERE item_id = ? ORDER BY effective_from DESC', [itemId]);
}

// ---------------------------------------------------------------- 2.2 rate
function rateOn(store, hsn, dateIso) {
  const code = String(hsn || '').trim().toUpperCase();
  if (!code || !dateIso) return null;
  const row = store.one(
    `SELECT * FROM hsn_tax_rates
     WHERE hsn = ? AND effective_from <= ? AND (effective_to IS NULL OR effective_to >= ?)
     ORDER BY effective_from DESC LIMIT 1`, [code, dateIso, dateIso]);
  return row || null;
}

// The bulk tool: one line instead of three hundred edits. Idempotent for the same date.
function bulkRateChange(store, { hsn, gstRate, cessRate = 0, effectiveFrom, note = '' }) {
  const code = String(hsn || '').trim().toUpperCase();
  if (!code) throw new Error('HSN code is required');
  if (!/^[0-9]{2,8}$/.test(code)) throw new Error(`HSN "${code}" should be 2 to 8 digits.`);
  const rate = Number(gstRate);
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) throw new Error('GST rate must be between 0 and 100.');
  const from = effectiveFrom || todayISO();

  const same = store.one('SELECT * FROM hsn_tax_rates WHERE hsn = ? AND effective_from = ?', [code, from]);
  if (same) {
    store.db.run('UPDATE hsn_tax_rates SET gst_rate = ?, cess_rate = ?, note = ? WHERE id = ?',
      [rate, Number(cessRate) || 0, note || '', same.id]);
    return { action: 'updated', id: same.id, hsn: code, effective_from: from, gst_rate: rate };
  }

  const current = store.one(
    `SELECT * FROM hsn_tax_rates WHERE hsn = ? AND effective_from <= ? AND (effective_to IS NULL OR effective_to >= ?)
     ORDER BY effective_from DESC LIMIT 1`, [code, from, from]);
  if (current) {
    store.db.run('UPDATE hsn_tax_rates SET effective_to = ? WHERE id = ?', [addDays(from, -1), current.id]);
  }
  const next = store.one(
    'SELECT * FROM hsn_tax_rates WHERE hsn = ? AND effective_from > ? ORDER BY effective_from ASC LIMIT 1', [code, from]);
  const to = next ? addDays(next.effective_from, -1) : null;

  store.db.run(
    `INSERT INTO hsn_tax_rates (hsn, gst_rate, cess_rate, effective_from, effective_to, note, created_at)
     VALUES (?,?,?,?,?,?,?)`,
    [code, rate, Number(cessRate) || 0, from, to, note || '',
     new Date().toISOString().replace('T', ' ').slice(0, 19)]);
  return { action: 'created', hsn: code, effective_from: from, gst_rate: rate };
}

function rateHistory(store) {
  return store.all('SELECT * FROM hsn_tax_rates ORDER BY hsn, effective_from DESC');
}

// ---------------------------------------------------------------- 2.3 straddle
// FIFO: a sale consumes the oldest stock first. Where the rate on the stock differs from the rate
// on the sale, the difference on that quantity is the implied credit. Positive differences only —
// selling at a higher rate than you bought creates no reversal.
function straddle(store, from, to) {
  const items = store.all('SELECT id, name, hsn FROM items ORDER BY name');
  const out = [];
  for (const it of items) {
    const buys = store.all(
      `SELECT v.vdate AS vdate, l.qty AS qty, l.taxable_paise AS taxable, l.gst_rate AS rate, v.vno AS vno
       FROM voucher_lines l JOIN vouchers v ON v.id = l.voucher_id
       WHERE l.item_id = ? AND v.vtype = 'purchase' AND v.status = 'active' AND v.vdate <= ?
       ORDER BY v.vdate, l.id`, [it.id, to]);
    if (!buys.length) continue;
    const sells = store.all(
      `SELECT v.vdate AS vdate, v.vno AS vno, l.qty AS qty, l.taxable_paise AS taxable, l.gst_rate AS rate
       FROM voucher_lines l JOIN vouchers v ON v.id = l.voucher_id
       WHERE l.item_id = ? AND v.vtype = 'sales' AND v.status = 'active' AND v.vdate BETWEEN ? AND ?
       ORDER BY v.vdate, l.id`, [it.id, from, to]);
    if (!sells.length) continue;

    const lots = buys.map((b) => ({ ...b, left: num(b.qty) }));
    for (const s of sells) {
      let need = num(s.qty);
      const unitSale = num(s.qty) > 0 ? num(s.taxable) / num(s.qty) : 0;
      for (const lot of lots) {
        if (need <= 0) break;
        if (lot.left <= 0) continue;
        const take = Math.min(need, lot.left);
        lot.left -= take; need -= take;
        const buyRate = num(lot.rate), sellRate = num(s.rate);
        if (buyRate > sellRate && unitSale > 0) {
          const implied = Math.round(take * unitSale * (buyRate - sellRate) / 100);
          if (implied > 0) {
            out.push({
              item_id: it.id, item: it.name, hsn: it.hsn || '',
              purchase_vno: lot.vno, purchase_date: lot.vdate, purchase_rate: buyRate,
              sale_vno: s.vno, sale_date: s.vdate, sale_rate: sellRate,
              qty: take, taxable_paise: Math.round(take * unitSale),
              implied_credit_paise: implied
            });
          }
        }
      }
    }
  }
  return {
    rows: out,
    total_implied_paise: out.reduce((a, r) => a + r.implied_credit_paise, 0),
    note: 'Report only. Section 14 of the CGST Act decides whether the credit is reversed; the app does not post it.'
  };
}

// ---------------------------------------------------------------- import
// A price list, applied as history: each row closes the old price the day before and opens a new one.
function importPrices(store, { csv, effectiveFrom, apply = false }) {
  const from = effectiveFrom || todayISO();
  const lines = String(csv || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) throw new Error('Nothing to import.');
  const header = lines[0].toLowerCase().includes('name') || lines[0].toLowerCase().includes('item');
  const rows = (header ? lines.slice(1) : lines).map((line, i) => {
    const cells = line.split(',').map((c) => c.trim());
    const [name, sale, purchase, mrp] = cells;
    return { line: i + (header ? 2 : 1), name, sale, purchase, mrp };
  });

  const result = { matched: [], unmatched: [], applied: 0, effective_from: from };
  for (const r of rows) {
    if (!r.name) continue;
    const item = store.one('SELECT * FROM items WHERE lower(name) = lower(?)', [r.name])
      || store.one('SELECT * FROM items WHERE hsn = ?', [r.name]);
    if (!item) { result.unmatched.push(r); continue; }
    const salePaise = r.sale ? Math.round(parseFloat(r.sale) * RUPEE) : num(item.sale_paise);
    const purchasePaise = r.purchase ? Math.round(parseFloat(r.purchase) * RUPEE) : num(item.purchase_paise);
    const mrpPaise = r.mrp ? Math.round(parseFloat(r.mrp) * RUPEE) : num(item.mrp_paise);
    result.matched.push({ item_id: item.id, name: item.name, salePaise, purchasePaise, mrpPaise, line: r.line });
    if (apply) {
      recordPrice(store, item.id, { from, salePaise, purchasePaise, mrpPaise, source: 'price import' });
      // the columns on the item stay a cache of the price in force today
      if (from <= todayISO()) {
        store.db.run('UPDATE items SET sale_paise = ?, purchase_paise = ?, mrp_paise = ?, updated_at = ? WHERE id = ?',
          [salePaise, purchasePaise, mrpPaise,
           new Date().toISOString().replace('T', ' ').slice(0, 19), item.id]);
      }
      result.applied += 1;
    }
  }
  return result;
}

module.exports = {
  addDays, priceOn, openPriceRow, recordPrice, priceHistory,
  rateOn, bulkRateChange, rateHistory,
  straddle, importPrices
};
