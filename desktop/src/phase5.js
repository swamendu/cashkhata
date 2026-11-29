'use strict';
/**
 * Phase 5 — the rewrite. A migration, not a feature.
 *
 * 5.1 Every row gets an identity minted here (UUIDv7), so a row can be named without asking the
 *     database, and two copies of a book can be merged without collision.
 * 5.2 Stock becomes a ledger of movements, never a counter. Movements add up; counters overwrite.
 *     A cancellation posts a reversing movement instead of erasing history.
 * 5.3 Operations can be retried without double-counting: an operation carries a key, and the second
 *     send of the same key returns the first result instead of doing the work again.
 * 5.4 Landed cost, the replenishment list, saved views and one search box.
 *
 * The migration is additive and reversible in spirit: the old computation stays in the code as
 * `legacyStock()`, and `verifyLedger()` proves the ledger agrees with it before anything relies on
 * the new numbers.
 */

const crypto = require('crypto');

const num = (x) => Number(x || 0);
const round = (x) => Math.round(x);
const nowTs = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

// ---------------------------------------------------------------- 5.1 identity
// UUIDv7: 48-bit unix-ms timestamp, then randomness. Lexicographic order is creation order, which
// is what makes it usable as a key for merges and uploads.
function uuidv7() {
  const b = crypto.randomBytes(16);
  const ts = Date.now();
  b[0] = Math.floor(ts / 2 ** 40) & 0xff;
  b[1] = Math.floor(ts / 2 ** 32) & 0xff;
  b[2] = Math.floor(ts / 2 ** 24) & 0xff;
  b[3] = Math.floor(ts / 2 ** 16) & 0xff;
  b[4] = Math.floor(ts / 2 ** 8) & 0xff;
  b[5] = ts & 0xff;
  b[6] = 0x70 | (b[6] & 0x0f);
  b[8] = 0x80 | (b[8] & 0x3f);
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const UID_TABLES = ['parties', 'items', 'vouchers', 'voucher_lines', 'ledger_entries',
  'outlets', 'trade_ins', 'brand_claims', 'schemes'];

function ensureUids(store) {
  let filled = 0;
  for (const t of UID_TABLES) {
    const cols = store.all(`PRAGMA table_info(${t})`).map((c) => c.name);
    if (!cols.includes('uid')) continue;
    const rows = store.all(`SELECT id FROM ${t} WHERE uid IS NULL OR uid = ''`);
    for (const r of rows) {
      store.db.run(`UPDATE ${t} SET uid = ? WHERE id = ?`, [uuidv7(), r.id]);
      filled += 1;
    }
  }
  return filled;
}

// ---------------------------------------------------------------- 5.2 stock ledger
const SIGN = { purchase: 1, trade_in: 1, credit_note: 1, sales: -1, debit_note: -1, warranty_out: -1 };

function movementRowsFor(voucher, lines) {
  const sign = SIGN[voucher.vtype];
  if (!sign) return [];
  const out = [];
  for (const l of lines || []) {
    if (!l.item_id || !num(l.qty)) continue;
    const qty = num(l.qty) * sign;
    // inbound stock carries its cost, so landed cost and margin have something to work from
    const unitCost = sign > 0 && num(l.qty) > 0
      ? round((num(l.taxable_paise) + num(l.landed_extra_paise || 0)) / num(l.qty))
      : 0;
    out.push({
      item_id: l.item_id, voucher_id: voucher.id, line_id: l.id || null,
      movement_date: voucher.vdate, qty_delta: qty, unit_cost_paise: unitCost,
      kind: voucher.vtype
    });
  }
  return out;
}

function postMovements(store, voucher, lines) {
  for (const m of movementRowsFor(voucher, lines)) {
    store.db.run(
      `INSERT INTO stock_movements (uid, item_id, voucher_id, line_id, movement_date, qty_delta,
         unit_cost_paise, kind, note, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [uuidv7(), m.item_id, m.voucher_id, m.line_id, m.movement_date, m.qty_delta,
       m.unit_cost_paise, m.kind, '', nowTs()]);
  }
}

// A cancellation does not erase the movement: it posts the mirror image, so the ledger still tells
// the whole story and the sum lands back where it started.
function reverseMovements(store, voucherId, reason) {
  const rows = store.all(
    "SELECT * FROM stock_movements WHERE voucher_id = ? AND kind NOT LIKE 'reverse%'", [voucherId]);
  for (const r of rows) {
    store.db.run(
      `INSERT INTO stock_movements (uid, item_id, voucher_id, line_id, movement_date, qty_delta,
         unit_cost_paise, kind, note, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [uuidv7(), r.item_id, r.voucher_id, r.line_id, r.movement_date, -num(r.qty_delta), 0,
       'reverse', reason || '', nowTs()]);
  }
  return rows.length;
}

// The migration: build movements for every live voucher that has none.
function backfillMovements(store) {
  const vouchers = store.all(
    `SELECT v.* FROM vouchers v
     WHERE v.status = 'active' AND v.vtype IN ('purchase','sales','credit_note','debit_note','trade_in','warranty_out')
       AND NOT EXISTS (SELECT 1 FROM stock_movements m WHERE m.voucher_id = v.id)
     ORDER BY v.vdate, v.id`);
  let posted = 0;
  for (const v of vouchers) {
    const lines = store.all('SELECT * FROM voucher_lines WHERE voucher_id = ?', [v.id]);
    postMovements(store, v, lines);
    posted += 1;
  }
  return posted;
}

function stockOf(store, itemId) {
  const r = store.one('SELECT COALESCE(SUM(qty_delta),0) AS q FROM stock_movements WHERE item_id = ?', [itemId]);
  return num(r && r.q);
}

function stockAll(store) {
  const rows = store.all(
    `SELECT item_id, SUM(qty_delta) AS qty, SUM(qty_delta * unit_cost_paise) AS value
     FROM stock_movements GROUP BY item_id`);
  const map = {};
  for (const r of rows) map[r.item_id] = { qty: num(r.qty), value: num(r.value) };
  return map;
}

// The old counter, kept as the reference the migration is measured against.
function legacyStock(store, itemId) {
  const sql = `SELECT COALESCE(SUM(CASE v.vtype WHEN 'purchase' THEN l.qty WHEN 'sales' THEN -l.qty
        WHEN 'credit_note' THEN l.qty WHEN 'debit_note' THEN -l.qty
        WHEN 'trade_in' THEN l.qty WHEN 'warranty_out' THEN -l.qty ELSE 0 END),0) AS q
     FROM voucher_lines l JOIN vouchers v ON v.id = l.voucher_id
     WHERE v.status = 'active'${itemId ? ' AND l.item_id = ?' : ''}`;
  return num(store.one(sql, itemId ? [itemId] : []).q);
}

// The proof the migration worked. Empty `mismatches` means the ledger and the old counter agree on
// every item, which is the only reason to trust the new numbers.
function verifyLedger(store) {
  const items = store.all('SELECT id, name FROM items');
  const mismatches = [];
  for (const it of items) {
    const ledger = stockOf(store, it.id);
    const legacy = legacyStock(store, it.id);
    if (Math.abs(ledger - legacy) > 1e-9) mismatches.push({ item_id: it.id, name: it.name, ledger, legacy });
  }
  const total = store.one('SELECT COUNT(*) AS c FROM stock_movements');
  return { ok: mismatches.length === 0, mismatches, movements: num(total.c), items: items.length };
}

// ---------------------------------------------------------------- 5.3 idempotency
// An operation carries a key. Sending it twice returns the first answer and does nothing the second
// time, which is what stops a retried upload from counting twice.
function once(store, key, kind, fn) {
  if (!key) return { replayed: false, result: fn() };
  const seen = store.one('SELECT * FROM operations WHERE key = ?', [key]);
  if (seen) {
    let result = null;
    try { result = JSON.parse(seen.result_json || 'null'); } catch (e) { result = null; }
    return { replayed: true, result };
  }
  const result = fn();
  store.db.run('INSERT INTO operations (key, kind, result_json, created_at) VALUES (?,?,?,?)',
    [key, kind || '', JSON.stringify(result === undefined ? null : result), nowTs()]);
  return { replayed: false, result };
}

// ---------------------------------------------------------------- 5.4 landed cost
// Freight and other charges on a purchase belong in the cost of the goods, not in a separate line.
// Allocated in proportion to taxable value; the rounding remainder goes on the last line.
function allocateLandedCost(lines, landedPaise) {
  const total = round(landedPaise);
  if (!total || !lines || !lines.length) return lines.map(() => 0);
  const base = lines.reduce((a, l) => a + num(l.taxable_paise), 0);
  if (base <= 0) return lines.map(() => 0);
  const out = [];
  let given = 0;
  lines.forEach((l, i) => {
    const last = i === lines.length - 1;
    const share = last ? total - given : round(total * num(l.taxable_paise) / base);
    given += share;
    out.push(share);
  });
  return out;
}

function replenishment(store) {
  const stock = stockAll(store);
  const items = store.all('SELECT * FROM items WHERE reorder_qty > 0 ORDER BY name');
  const rows = [];
  for (const it of items) {
    const qty = stock[it.id] ? stock[it.id].qty : 0;
    if (qty > num(it.reorder_qty)) continue;
    const last = store.one(
      `SELECT COALESCE(p.name,'—') AS party, v.vdate AS vdate FROM voucher_lines l
       JOIN vouchers v ON v.id = l.voucher_id JOIN parties p ON p.id = v.party_id
       WHERE l.item_id = ? AND v.vtype = 'purchase' AND v.status = 'active'
       ORDER BY v.vdate DESC, l.id DESC LIMIT 1`, [it.id]);
    rows.push({
      item_id: it.id, name: it.name, hsn: it.hsn, brand: it.brand,
      stock_qty: qty, reorder_qty: num(it.reorder_qty),
      suggest_qty: Math.max(num(it.reorder_qty) * 2 - qty, 1),
      last_supplier: last ? last.party : '—', last_purchase: last ? last.vdate : null
    });
  }
  return rows.sort((a, b) => (a.stock_qty - a.reorder_qty) - (b.stock_qty - b.reorder_qty));
}

// ---------------------------------------------------------------- 5.4 saved views
function saveView(store, { name, kind, payload }) {
  if (!name || !String(name).trim()) throw new Error('Give the view a name.');
  const exists = store.one('SELECT id FROM saved_views WHERE lower(name) = lower(?) AND kind = ?',
    [String(name).trim(), kind || 'report']);
  const json = JSON.stringify(payload || {});
  if (exists) {
    store.db.run('UPDATE saved_views SET payload_json = ? WHERE id = ?', [json, exists.id]);
    return store.one('SELECT * FROM saved_views WHERE id = ?', [exists.id]);
  }
  store.db.run('INSERT INTO saved_views (name, kind, payload_json, created_at) VALUES (?,?,?,?)',
    [String(name).trim(), kind || 'report', json, nowTs()]);
  return store.one('SELECT * FROM saved_views WHERE id = last_insert_rowid()');
}

function listViews(store, kind) {
  return store.all('SELECT * FROM saved_views WHERE kind = ? ORDER BY name', [kind || 'report'])
    .map((v) => ({ ...v, payload: (() => { try { return JSON.parse(v.payload_json || '{}'); } catch (e) { return {}; } })() }));
}

function deleteView(store, id) {
  store.db.run('DELETE FROM saved_views WHERE id = ?', [id]);
  return true;
}

// ---------------------------------------------------------------- 5.4 one search box
function search(store, q) {
  const term = String(q || '').trim();
  if (term.length < 2) return { parties: [], items: [], vouchers: [] };
  const like = `%${term}%`;
  return {
    parties: store.all(
      `SELECT id, name, phone, gstin FROM parties
       WHERE name LIKE ? OR COALESCE(phone,'') LIKE ? OR COALESCE(gstin,'') LIKE ?
       ORDER BY name LIMIT 8`, [like, like, like]),
    items: store.all(
      `SELECT id, name, hsn, gst_rate FROM items
       WHERE name LIKE ? OR COALESCE(hsn,'') LIKE ? OR COALESCE(brand,'') LIKE ?
       ORDER BY name LIMIT 8`, [like, like, like]),
    vouchers: store.all(
      `SELECT v.id, v.vno, v.vdate, v.vtype, v.total_paise, COALESCE(p.name,'—') AS party
       FROM vouchers v LEFT JOIN parties p ON p.id = v.party_id
       WHERE v.vno LIKE ? OR COALESCE(p.name,'') LIKE ? OR COALESCE(v.narration,'') LIKE ?
       ORDER BY v.vdate DESC LIMIT 8`, [like, like, like])
  };
}

module.exports = {
  uuidv7, ensureUids, UID_TABLES,
  postMovements, reverseMovements, backfillMovements, stockOf, stockAll, legacyStock, verifyLedger,
  once, allocateLandedCost, replenishment,
  saveView, listViews, deleteView, search, SIGN
};
