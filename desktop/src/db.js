'use strict';

const fs = require('fs');
const path = require('path');
const { SCHEMA, STATES, GROUPS, SYSTEM_LEDGERS, VTYPES } = require('./schema');
const money = require('./money');
const compliance = require('./compliance');
const phase2 = require('./phase2');
const phase3 = require('./phase3');
const phase5 = require('./phase5');
const vault = require('./vault');

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const pad = (n, w) => String(n).padStart(w, '0');
const today = () => new Date().toISOString().slice(0, 10);
const nowTs = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

function fyShort(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  const y = d.getFullYear();
  const startYear = d.getMonth() + 1 >= 4 ? y : y - 1;
  return `${String(startYear).slice(2)}-${String(startYear + 1).slice(2)}`;
}

function fyBounds(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  const y = d.getFullYear();
  const startYear = d.getMonth() + 1 >= 4 ? y : y - 1;
  return [`${startYear}-04-01`, `${startYear + 1}-03-31`];
}

class Store {
  constructor(dbFile, wasmFile, opts = {}) {
    this.dbFile = dbFile;
    this.wasmFile = wasmFile;
    // A 32-byte key seals the file at rest. Without one the file stays plain SQLite, which is
    // what the test suite and any scripted tooling expect.
    this.key = opts.key || null;
    this.encryptedOnDisk = false;
    this.integrity = null;
    this.db = null;
    this.dirty = false;
  }

  // ---------- lifecycle ----------
  async init() {
    const initSqlJs = require('sql.js');
    const locateFile = () => this.wasmFile;
    const SQL = await initSqlJs({ locateFile });
    if (fs.existsSync(this.dbFile)) {
      const raw = fs.readFileSync(this.dbFile);
      if (vault.isEncrypted(raw)) {
        if (!this.key) {
          throw new Error('This database is encrypted, but no key was found on this machine. '
            + 'The key file lives next to the database and is tied to your Windows account.');
        }
        this.db = new SQL.Database(vault.decryptBuffer(raw, this.key));
        this.encryptedOnDisk = true;
      } else if (vault.isPlainSqlite(raw)) {
        // a database from before encryption: it is sealed on the next save
        this.db = new SQL.Database(raw);
      } else {
        throw new Error('The database file is neither a CashKhata database nor a SQLite file.');
      }
    } else {
      fs.mkdirSync(path.dirname(this.dbFile), { recursive: true });
      this.db = new SQL.Database();
    }
    this.db.run(SCHEMA);
    this.migrate();
    this.seed();
    this.integrity = this.integrityCheck();
    this.persist();
    return this;
  }

  seed() {
    for (const [name, grp] of SYSTEM_LEDGERS) {
      const exists = this.one('SELECT id FROM ledgers WHERE name = ?', [name]);
      if (!exists) this.db.run('INSERT INTO ledgers (name, grp, is_system) VALUES (?,?,1)', [name, grp]);
    }
    if (!this.one('SELECT id FROM company WHERE id = 1')) {
      const [s, e] = fyBounds(today());
      this.db.run(
        `INSERT INTO company (id,name,state_code,fy_start,fy_end,inv_prefix,round_off,composition,created_at)
         VALUES (1,'',?,?,?, 'CK',1,0,?)`,
        ['19', s, e, nowTs()]
      );
    }
    const d = this.one("SELECT value FROM settings WHERE key='books_locked_upto'");
    if (!d) this.db.run("INSERT INTO settings (key,value) VALUES ('books_locked_upto','')");
  }


  // Columns added in 1.1 (PenKhata port). A fresh database already has them from SCHEMA;
  // an existing one is altered in place, because a shop must never lose its books to an upgrade.
  migrate() {
    const cols = (t) => this.all(`PRAGMA table_info(${t})`).map((c) => c.name);
    const add = (t, col, def) => {
      if (!cols(t).includes(col)) this.db.run(`ALTER TABLE ${t} ADD COLUMN ${col} ${def}`);
    };
    add('company', 'price_mode', "TEXT NOT NULL DEFAULT 'inclusive'");
    add('company', 'discount_mode', "TEXT NOT NULL DEFAULT 'divisor'");
    add('company', 'active_outlet', "TEXT NOT NULL DEFAULT ''");
    add('company', 'series_reset_yearly', 'INTEGER NOT NULL DEFAULT 1');
    add('company', 'gst_filed_upto', "TEXT NOT NULL DEFAULT ''");
    add('parties', 'pan', 'TEXT');
    add('parties', 'pan_form', 'TEXT');
    add('parties', 'delivery_address', 'TEXT');
    add('outlets', 'serial_fy', 'TEXT');
    add('audit_log', 'before_json', 'TEXT');
    add('audit_log', 'after_json', 'TEXT');

    // 2.1: give every existing item one open price row dated from when it was created, so the
    // history starts where the data starts. Idempotent: only items with no rows are seeded.
    const unseeded = this.all(
      `SELECT i.* FROM items i
       WHERE NOT EXISTS (SELECT 1 FROM item_price_history h WHERE h.item_id = i.id)`);
    for (const it of unseeded) {
      const from = (it.created_at || '').slice(0, 10) || today();
      this.db.run(
        `INSERT INTO item_price_history (item_id, effective_from, effective_to, sale_paise, purchase_paise, mrp_paise, source, created_at)
         VALUES (?,?,NULL,?,?,?,?,?)`,
        [it.id, from, it.sale_paise || 0, it.purchase_paise || 0, it.mrp_paise || 0, 'migration', nowTs()]);
    }
    add('items', 'mrp_paise', 'INTEGER NOT NULL DEFAULT 0');
    add('items', 'margin_scheme', 'INTEGER NOT NULL DEFAULT 0');
    add('voucher_lines', 'margin_paise', 'INTEGER NOT NULL DEFAULT 0');
    add('voucher_lines', 'cost_released_paise', 'INTEGER NOT NULL DEFAULT 0');
    add('voucher_lines', 'landed_extra_paise', 'INTEGER NOT NULL DEFAULT 0');
    add('vouchers', 'landed_cost_paise', 'INTEGER NOT NULL DEFAULT 0');

    // 5.1: every row gets an identity minted here, not by the database
    for (const t of phase5.UID_TABLES) {
      const cols = this.all(`PRAGMA table_info(${t})`).map((c) => c.name);
      if (cols.length) add(t, 'uid', 'TEXT');
    }
    phase5.ensureUids(this);

    // 5.2: the migration itself — build the movement ledger from the vouchers that already exist
    phase5.backfillMovements(this);
    add('items', 'brand', 'TEXT');
    add('items', 'category', 'TEXT');
    for (const c of ['bill_discount_paise', 'exchange_paise', 'financed_paise', 'cash_paise',
                     'upi_paise', 'card_paise', 'balance_paise']) {
      add('vouchers', c, 'INTEGER NOT NULL DEFAULT 0');
    }
    add('vouchers', 'price_mode', 'TEXT');
    add('vouchers', 'discount_mode', 'TEXT');
    add('vouchers', 'outlet_code', 'TEXT');
  }

  // Write the whole file atomically, and make the write durable: fsync the bytes, rename, then
  // fsync the directory so the rename itself survives a power cut. Without this the operating
  // system could still be holding the last few seconds of work in its cache when the lights go out.
  persist() {
    const data = Buffer.from(this.db.export());
    const sealed = this.key ? vault.encryptBuffer(data, this.key) : data;
    fs.mkdirSync(path.dirname(this.dbFile), { recursive: true });
    const tmp = this.dbFile + '.tmp';
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeSync(fd, sealed);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, this.dbFile);
    try {
      const dirFd = fs.openSync(path.dirname(this.dbFile), 'r');
      try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
    } catch (e) {
      // directory fsync is not permitted on every platform; the rename is still atomic
    }
    this.encryptedOnDisk = !!this.key;
    this.dirty = false;
  }

  // SQLite's own opinion of the file. 'ok' or a list of problems.
  integrityCheck() {
    try {
      const row = this.one('PRAGMA integrity_check');
      return row ? (row.integrity_check || 'unknown') : 'unknown';
    } catch (e) {
      return `error: ${e.message}`;
    }
  }

  // One dated copy per day, keeping the last `keep`. A single backup that gets overwritten by a
  // bad state is the classic way a shop loses a month of books.
  snapshot(dir, keep = 7) {
    const target = dir || path.dirname(this.dbFile);
    fs.mkdirSync(target, { recursive: true });
    this.persist();
    const stamp = new Date().toISOString().slice(0, 10);
    const ext = this.key ? 'ckdb.enc' : 'ckdb';
    const dest = path.join(target, `cashkhata-${stamp}.${ext}`);
    fs.copyFileSync(this.dbFile, dest);
    const all = fs.readdirSync(target)
      .filter((f) => /^cashkhata-\d{4}-\d{2}-\d{2}\.(ckdb|ckdb\.enc)$/.test(f))
      .sort();
    const extra = all.slice(0, Math.max(0, all.length - keep));
    for (const f of extra) {
      try { fs.unlinkSync(path.join(target, f)); } catch (e) { /* keep going */ }
    }
    return { path: dest, kept: all.length - extra.length, removed: extra };
  }

  // ---------- query helpers ----------
  all(sql, params = []) {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params);
      const out = [];
      while (stmt.step()) out.push(stmt.getAsObject());
      return out;
    } finally { stmt.free(); }
  }

  one(sql, params = []) { return this.all(sql, params)[0] || null; }

  run(sql, params = []) { this.db.run(sql, params); }

  lastId() { return this.one('SELECT last_insert_rowid() AS id').id; }

  // 5.1: identity is minted by the app, so a row can be named without asking the database
  stamp(table, id) {
    this.db.run(`UPDATE ${table} SET uid = ? WHERE id = ?`, [phase5.uuidv7(), id]);
    return id;
  }

  tx(fn) {
    this.db.run('BEGIN');
    try { const r = fn(); this.db.run('COMMIT'); this.persist(); return r; }
    catch (e) { try { this.db.run('ROLLBACK'); } catch (_) {} throw e; }
  }

  // 4.1: every edit records what the row was before and what it became, so a change can be
  // explained a year later without guessing.
  audit(action, entity, entityId, detail, before, after) {
    const pack = (o) => (o == null ? null : JSON.stringify(o));
    this.db.run(
      'INSERT INTO audit_log (ts,action,entity,entity_id,detail,user,before_json,after_json) VALUES (?,?,?,?,?,?,?,?)',
      [nowTs(), action, entity, entityId == null ? null : entityId, detail || '', 'admin', pack(before), pack(after)]);
  }

  // ---------- company ----------
  getCompany() {
    const c = this.one('SELECT * FROM company WHERE id = 1');
    const [s, e] = fyBounds(today());
    if (!c.fy_start) c.fy_start = s;
    if (!c.fy_end) c.fy_end = e;
    c.state_name = (STATES.find((x) => x[0] === c.state_code) || [, ''])[1];
    return c;
  }

  saveCompany(p) {
    return this.tx(() => {
      const beforeCompany = this.getCompany();
      if (p.gstin && !GSTIN_RE.test(String(p.gstin).toUpperCase())) throw new Error('GSTIN format is not valid');
      this.db.run(
        `UPDATE company SET name=?, legal_name=?, gstin=?, pan=?, state_code=?, address1=?, address2=?, city=?,
         pincode=?, phone=?, email=?, fy_start=?, fy_end=?, inv_prefix=?, bank_name=?, bank_ac=?, bank_ifsc=?,
         upi_id=?, terms=?, round_off=?, composition=?, price_mode=?, discount_mode=?, active_outlet=?,
         series_reset_yearly=?, gst_filed_upto=? WHERE id=1`,
        [p.name || '', p.legal_name || '', (p.gstin || '').toUpperCase(), (p.pan || '').toUpperCase(),
         p.state_code || '19', p.address1 || '', p.address2 || '', p.city || '', p.pincode || '',
         p.phone || '', p.email || '', p.fy_start, p.fy_end, (p.inv_prefix || 'CK').toUpperCase(),
         p.bank_name || '', p.bank_ac || '', p.bank_ifsc || '', p.upi_id || '', p.terms || '',
         p.round_off ? 1 : 0, p.composition ? 1 : 0,
         p.price_mode === 'exclusive' ? 'exclusive' : 'inclusive',
         p.discount_mode === 'percent' ? 'percent' : 'divisor',
         p.active_outlet || '',
         p.series_reset_yearly === false ? 0 : 1, p.gst_filed_upto || '']
      );
      this.audit('update', 'company', 1, 'Company profile updated', beforeCompany, this.getCompany());
      return this.getCompany();
    });
  }

  // ---------- parties ----------
  listParties(q) {
    const like = `%${(q || '').trim()}%`;
    return this.all(
      `SELECT p.*,
        (SELECT COALESCE(SUM(e.debit_paise - e.credit_paise),0) FROM ledger_entries e
           JOIN vouchers v ON v.id = e.voucher_id AND v.status='active'
           JOIN ledgers l ON l.id = e.ledger_id AND l.party_id = p.id) AS movement
       FROM parties p WHERE p.name LIKE ? OR COALESCE(p.phone,'') LIKE ? ORDER BY p.name`,
      [like, like]
    ).map((r) => ({ ...r, balance_paise: r.movement }));
  }

  getParty(id) { return this.one('SELECT * FROM parties WHERE id = ?', [id]); }

  saveParty(p) {
    return this.tx(() => {
      const gstin = (p.gstin || '').trim().toUpperCase();
      if (gstin && !GSTIN_RE.test(gstin)) throw new Error('GSTIN format is not valid (15 characters, e.g. 19AABCU9603R1ZM)');
      const state = p.state_code || (gstin ? gstin.slice(0, 2) : '19');
      const gstType = p.gst_type || (gstin ? 'registered' : 'unregistered');
      let id = p.id;
      const beforeParty = id ? this.getParty(id) : null;
      if (id) {
        this.db.run(
          `UPDATE parties SET name=?,kind=?,gstin=?,state_code=?,address=?,phone=?,email=?,gst_type=?,
           opening_paise=?,credit_days=?,notes=?,pan=?,pan_form=?,delivery_address=?,updated_at=? WHERE id=?`,
          [p.name, p.kind || 'customer', gstin, state, p.address || '', p.phone || '', p.email || '',
           gstType, Math.round(p.opening_paise || 0), Math.round(p.credit_days || 0), p.notes || '',
           (p.pan || '').toUpperCase().trim(), p.pan_form || '', p.delivery_address || '', nowTs(), id]
        );
        this.audit('update', 'party', id, p.name, beforeParty, this.getParty(id));
      } else {
        this.db.run(
          `INSERT INTO parties (name,kind,gstin,state_code,address,phone,email,gst_type,opening_paise,
            credit_days,notes,pan,pan_form,delivery_address,created_at,updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [p.name, p.kind || 'customer', gstin, state, p.address || '', p.phone || '', p.email || '',
           gstType, Math.round(p.opening_paise || 0), Math.round(p.credit_days || 0), p.notes || '',
           (p.pan || '').toUpperCase().trim(), p.pan_form || '', p.delivery_address || '', nowTs(), nowTs()]
        );
        id = this.stamp('parties', this.lastId());
        this.audit('create', 'party', id, p.name, null, this.getParty(id));
      }
      this.ensurePartyLedger(id);
      this.rebuildOpeningVoucher();
      return this.getParty(id);
    });
  }

  ensurePartyLedger(partyId) {
    const p = this.getParty(partyId);
    if (!p) return null;
    const existing = this.one('SELECT * FROM ledgers WHERE party_id = ?', [partyId]);
    if (existing) {
      const grp = p.kind === 'supplier' ? 'Sundry Creditors' : 'Sundry Debtors';
      if (existing.grp !== grp) this.db.run('UPDATE ledgers SET grp = ? WHERE id = ?', [grp, existing.id]);
      return existing.id;
    }
    let name = p.name;
    if (this.one('SELECT id FROM ledgers WHERE name = ?', [name])) name = `${p.name} #${partyId}`;
    const grp = p.kind === 'supplier' ? 'Sundry Creditors' : 'Sundry Debtors';
    this.db.run('INSERT INTO ledgers (name, grp, party_id, is_system) VALUES (?,?,?,0)', [name, grp, partyId]);
    return this.lastId();
  }

  partyLedgerId(partyId) {
    const l = this.one('SELECT id FROM ledgers WHERE party_id = ?', [partyId]);
    return l ? l.id : this.ensurePartyLedger(partyId);
  }

  deleteParty(id) {
    return this.tx(() => {
      const used = this.one('SELECT COUNT(*) AS c FROM vouchers WHERE party_id = ?', [id]).c;
      if (used) throw new Error('This party has vouchers. Cancel those vouchers first — records cannot be deleted.');
      const removed = this.getParty(id);
      this.db.run('DELETE FROM ledgers WHERE party_id = ?', [id]);
      this.db.run('DELETE FROM parties WHERE id = ?', [id]);
      this.audit('delete', 'party', id, `party removed: ${removed ? removed.name : id}`, removed, null);
      this.rebuildOpeningVoucher();
      return true;
    });
  }

  // ---------- items ----------
  listItems(q) {
    const like = `%${(q || '').trim()}%`;
    const rows = this.all(
      `SELECT i.*,
        (SELECT COALESCE(SUM(qty_delta),0) FROM stock_movements WHERE item_id = i.id) AS movement
       FROM items i WHERE i.name LIKE ? OR COALESCE(i.hsn,'') LIKE ? ORDER BY i.name`,
      [like, like]
    );
    return rows.map((r) => ({ ...r, stock_qty: (r.opening_qty || 0) + (r.movement || 0) }));
  }

  getItem(id) {
    const it = this.one('SELECT * FROM items WHERE id = ?', [id]);
    if (!it) return null;
    const m = this.one(
      `SELECT COALESCE(SUM(qty_delta),0) AS movement FROM stock_movements WHERE item_id = ?`, [id]);
    it.stock_qty = (it.opening_qty || 0) + (m.movement || 0);
    return it;
  }

  saveItem(p) {
    return this.tx(() => {
      let id = p.id;
      const beforeParty = id ? this.getParty(id) : null;
      if (id) {
        this.db.run(
          `UPDATE items SET name=?,hsn=?,uom=?,gst_rate=?,cess_rate=?,sale_paise=?,purchase_paise=?,
           opening_qty=?,opening_rate_paise=?,reorder_qty=?,mrp_paise=?,brand=?,category=?,margin_scheme=?,updated_at=? WHERE id=?`,
          [p.name, (p.hsn || '').trim(), p.uom || 'NOS', Number(p.gst_rate || 0), Number(p.cess_rate || 0),
           Math.round(p.sale_paise || 0), Math.round(p.purchase_paise || 0), Number(p.opening_qty || 0),
           Math.round(p.opening_rate_paise || 0), Number(p.reorder_qty || 0),
           Math.round(p.mrp_paise || 0), (p.brand || '').trim(), (p.category || '').trim(),
           p.margin_scheme ? 1 : 0, nowTs(), id]
        );
        this.audit('update', 'item', id, p.name, beforeItem, this.getItem(id));
      } else {
        this.db.run(
          `INSERT INTO items (name,hsn,uom,gst_rate,cess_rate,sale_paise,purchase_paise,opening_qty,
            opening_rate_paise,reorder_qty,mrp_paise,brand,category,margin_scheme,created_at,updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [p.name, (p.hsn || '').trim(), p.uom || 'NOS', Number(p.gst_rate || 0), Number(p.cess_rate || 0),
           Math.round(p.sale_paise || 0), Math.round(p.purchase_paise || 0), Number(p.opening_qty || 0),
           Math.round(p.opening_rate_paise || 0), Number(p.reorder_qty || 0),
           Math.round(p.mrp_paise || 0), (p.brand || '').trim(), (p.category || '').trim(),
           p.margin_scheme ? 1 : 0, nowTs(), nowTs()]
        );
        id = this.stamp('items', this.lastId());
        this.audit('create', 'item', id, p.name, null, this.getItem(id));
      }
      // 2.1: a price change closes the old row and opens a new one. Nothing is overwritten.
      const open = phase2.openPriceRow(this, id);
      const from = p.effective_from || today();
      const changed = !open || open.sale_paise !== Math.round(p.sale_paise || 0)
        || open.purchase_paise !== Math.round(p.purchase_paise || 0)
        || open.mrp_paise !== Math.round(p.mrp_paise || 0);
      if (changed) {
        phase2.recordPrice(this, id, {
          from, salePaise: p.sale_paise, purchasePaise: p.purchase_paise, mrpPaise: p.mrp_paise,
          source: p.price_source || 'item form'
        });
      }
      this.rebuildOpeningVoucher();
      return this.getItem(id);
    });
  }

  deleteItem(id) {
    return this.tx(() => {
      const used = this.one('SELECT COUNT(*) AS c FROM voucher_lines WHERE item_id = ?', [id]).c;
      if (used) throw new Error('This item appears in vouchers and cannot be deleted.');
      const removed = this.getItem(id);
      this.db.run('DELETE FROM items WHERE id = ?', [id]);
      this.audit('delete', 'item', id, `item removed: ${removed ? removed.name : id}`, removed, null);
      this.rebuildOpeningVoucher();
      return true;
    });
  }

  // ---------- numbering ----------
  // Ported from PenKhata: numbers are per outlet and per series, so two shops can both have
  // 00001 without colliding. MAIN is the placeholder the app invents when a shop has no outlet
  // yet, so a single-outlet shop sees its own firm prefix rather than "MAIN".
  listOutlets() { return this.all('SELECT * FROM outlets ORDER BY id'); }

  saveOutlet(o) {
    return this.tx(() => {
      const codeCheck = compliance.validateSeriesSegment(o.code, 'Outlet code', 8);
      if (!codeCheck.ok) throw new Error(codeCheck.error);
      const code = codeCheck.value;
      if (!code) throw new Error('Outlet code is required');
      const seriesCheck = compliance.validateSeriesSegment(o.series, 'Series', 6);
      if (!seriesCheck.ok) throw new Error(seriesCheck.error);
      const series = seriesCheck.value;
      if (o.id) {
        this.db.run('UPDATE outlets SET code=?, name=?, series=?, address=?, active=? WHERE id=?',
          [code, o.name || '', series, o.address || '', o.active === false ? 0 : 1, o.id]);
        this.audit('update', 'outlet', o.id, code);
        return this.one('SELECT * FROM outlets WHERE id = ?', [o.id]);
      }
      if (this.one('SELECT id FROM outlets WHERE code = ?', [code])) throw new Error('That outlet code already exists');
      this.db.run('INSERT INTO outlets (code,name,series,next_serial,address,active,created_at) VALUES (?,?,?,1,?,?,?)',
        [code, o.name || '', series, o.address || '', o.active === false ? 0 : 1, nowTs()]);
      const id = this.stamp('outlets', this.lastId());
      this.audit('create', 'outlet', id, code);
      return this.one('SELECT * FROM outlets WHERE id = ?', [id]);
    });
  }

  deleteOutlet(id) {
    return this.tx(() => {
      const o = this.one('SELECT * FROM outlets WHERE id = ?', [id]);
      if (!o) throw new Error('Outlet not found');
      if (o.next_serial > 1) throw new Error('This outlet has already issued invoices and cannot be removed.');
      this.db.run('DELETE FROM outlets WHERE id = ?', [id]);
      this.audit('delete', 'outlet', id, `outlet removed: ${o.code}`, o, null);
      return true;
    });
  }

  outletForNumbering() {
    const c = this.getCompany();
    const outlets = this.all('SELECT * FROM outlets WHERE active = 1 ORDER BY id');
    if (!outlets.length) return null;
    const chosen = outlets.find((o) => o.code === c.active_outlet) || outlets[0];
    return { outlet: chosen, count: outlets.length };
  }

  // 1.1: the series is validated before it can be saved, so no bad format can be created.
  // A per-year reset is a setting, because a shop that files series-wise may want one series.
  buildNumber(outlet, count, serial, c, dateStr) {
    const firmPrefix = (c.inv_prefix || 'CK').trim() || 'INV';
    const prefixCheck = compliance.validateSeriesSegment(firmPrefix, 'Invoice prefix', 6);
    if (!prefixCheck.ok) throw new Error(prefixCheck.error);
    let oc = compliance.validateSeriesSegment(outlet.code || '', 'Outlet code', 8);
    if (!oc.ok) throw new Error(oc.error);
    let code = oc.value;
    if ((!code || code.toUpperCase() === 'MAIN') && count === 1) code = prefixCheck.value;
    if (!code) code = prefixCheck.value;
    const seriesCheck = compliance.validateSeriesSegment(outlet.series || '', 'Series', 6);
    if (!seriesCheck.ok) throw new Error(seriesCheck.error);

    let serialToUse = serial;
    if (c.series_reset_yearly && outlet.serial_fy && dateStr) {
      const fy = fyShort(dateStr);
      if (outlet.serial_fy !== fy) serialToUse = 1;
    }
    const built = compliance.buildInvoiceNumber({ prefix: code, series: seriesCheck.value, serial: serialToUse, width: 5 });
    if (!built.ok) throw new Error(built.error);
    return built.vno;
  }

  nextNumber(vtype, dateStr) {
    const c = this.getCompany();
    const picked = this.outletForNumbering();
    if (picked) {
      const { outlet, count } = picked;
      const fy = fyShort(dateStr);
      let serial = outlet.next_serial;
      if (c.series_reset_yearly && outlet.serial_fy && outlet.serial_fy !== fy) serial = 1;
      const vno = this.buildNumber(outlet, count, serial, c, dateStr);
      this.db.run('UPDATE outlets SET next_serial = ?, serial_fy = ? WHERE id = ?', [serial + 1, fy, outlet.id]);
      return vno;
    }
    const fy = fyShort(dateStr);
    const code = VTYPES[vtype].code;
    const rawPrefix = ['sales', 'purchase', 'credit_note', 'debit_note'].includes(vtype)
      ? (c.inv_prefix || 'CK') : code;
    const check = compliance.validateSeriesSegment(rawPrefix, 'Invoice prefix', 6);
    if (!check.ok) throw new Error(check.error);
    const prefix = check.value;
    let row = this.one('SELECT * FROM series WHERE vtype = ? AND fy = ?', [vtype, fy]);
    if (!row) {
      this.db.run('INSERT INTO series (vtype,fy,prefix,next_no) VALUES (?,?,?,1)', [vtype, fy, prefix]);
      row = { next_no: 1, prefix };
    }
    const seq = row.next_no;
    const vno = `${prefix}/${fy}/${pad(seq, 4)}`;
    if (vno.length > 16) throw new Error(`Invoice number "${vno}" exceeds the 16-character limit under GST Rule 46. Shorten the invoice prefix in Settings.`);
    this.db.run('UPDATE series SET next_no = next_no + 1 WHERE vtype = ? AND fy = ?', [vtype, fy]);
    return vno;
  }

  peekNumber(vtype, dateStr) {
    const c = this.getCompany();
    const picked = this.outletForNumbering();
    if (picked) {
      try { return this.buildNumber(picked.outlet, picked.count, picked.outlet.next_serial, c, dateStr); }
      catch (e) { return 'fix the series'; }
    }
    const fy = fyShort(dateStr);
    const code = VTYPES[vtype].code;
    const prefix = ['sales', 'purchase', 'credit_note', 'debit_note'].includes(vtype)
      ? (c.inv_prefix || 'CK') : code;
    const row = this.one('SELECT next_no FROM series WHERE vtype = ? AND fy = ?', [vtype, fy]);
    return `${prefix}/${fy}/${pad(row ? row.next_no : 1, 4)}`;
  }

  // ---------- GST computation ----------
  // The single place a bill is added up. The arithmetic is PenKhata's computeBill():
  // tax-inclusive rates, discount as a divisor or a percentage, a bill discount spread in
  // proportion, round-off to the rupee and exchange off the total. Exclusive-price shops run
  // through the same engine: each rate is converted to its inclusive equivalent first, so there
  // is one implementation to test, not two.
  computeLines(lines, interstate, opts = {}) {
    const c = this.getCompany();
    const priceMode = opts.priceMode || c.price_mode || 'inclusive';
    const discountMode = opts.discountMode || c.discount_mode || 'divisor';
    const divisor = priceMode === 'inclusive' ? discountMode === 'divisor' : false;

    if (priceMode === 'exclusive' && lines.some((l) => Number(l.cess_rate) > 0)) {
      throw new Error('Cess needs inclusive (MRP) pricing. Switch the pricing model in Settings, or remove cess from the item.');
    }

    const engineLines = lines.map((l) => {
      const rate = Math.round(Number(l.rate_paise) || 0);
      const gr = Number(l.gst_rate) || 0;
      const inclRate = priceMode === 'exclusive' ? Math.round(rate * (1 + gr / 100)) : rate;
      return {
        qty: Number(l.qty) || 0, ratePaise: inclRate, discountPct: Number(l.discount_pct) || 0,
        gstRate: gr, cessRate: Number(l.cess_rate) || 0
      };
    });

    const r = money.computeBill(engineLines, {
      billDiscountPaise: Math.round(opts.billDiscountPaise || 0),
      exchangePaise: Math.round(opts.exchangePaise || 0),
      cashPaise: Math.round(opts.cashPaise || 0),
      upiPaise: Math.round(opts.upiPaise || 0),
      cardPaise: Math.round(opts.cardPaise || 0),
      financedPaise: Math.round(opts.financedPaise || 0),
      sellerState: c.state_code, buyerState: opts.placeOfSupply || c.state_code,
      divisor, roundOff: !!c.round_off
    });

    // Spread the bill discount across the lines in proportion, then give the last line whatever
    // is left, so the printed rows add up to the voucher totals to the paisa.
    const before = r.lines.reduce((a, l) => a + l.netPaise, 0);
    const keep = before > 0 ? (before - r.billDiscountPaise) / before : 0;
    const out = [];
    let accTaxable = 0, accTax = 0, accCess = 0;

    r.lines.forEach((l, i) => {
      const last = i === r.lines.length - 1;
      let tx = Math.round(l.taxablePaise * keep);
      let txTax = Math.round(l.taxPaise * keep);
      let cs = Math.round(l.cessPaise * keep);
      if (last) { tx = r.taxablePaise - accTaxable; txTax = r.taxPaise - accTax; cs = r.cessPaise - accCess; }
      accTaxable += tx; accTax += txTax; accCess += cs;
      const cg = interstate ? 0 : Math.round(txTax / 2);
      const sg = interstate ? 0 : txTax - cg;
      const ig = interstate ? txTax : 0;
      const src = lines[i] || {};
      out.push({
        ...src,
        qty: Number(src.qty) || 0,
        rate_paise: Math.round(Number(src.rate_paise) || 0),
        gross_paise: l.grossPaise, discount_paise: l.discountPaise, net_paise: l.netPaise,
        taxable_paise: tx, cgst_paise: cg, sgst_paise: sg, igst_paise: ig, cess_paise: cs,
        total_paise: tx + cg + sg + ig + cs
      });
    });

    return {
      lines: out,
      subtotal_paise: r.grossPaise,
      discount_paise: r.itemDiscountPaise,
      bill_discount_paise: r.billDiscountPaise,
      taxable_paise: r.taxablePaise,
      cgst_paise: r.cgstPaise, sgst_paise: r.sgstPaise, igst_paise: r.igstPaise, cess_paise: r.cessPaise,
      roundoff_paise: r.roundOffPaise,
      exchange_paise: r.exchangePaise,
      total_paise: r.grandPaise,
      cash_paise: r.cashPaise, upi_paise: r.upiPaise, card_paise: r.cardPaise,
      paid_paise: r.paidPaise, financed_paise: r.financedPaise, balance_paise: r.balancePaise,
      price_mode: priceMode, discount_mode: discountMode
    };
  }

  // ---------- vouchers ----------
  saveVoucher(p) {
    return this.tx(() => {
      const c = this.getCompany();
      if (!c.name) throw new Error('Set up your company profile in Settings first.');
      const vtype = p.vtype;
      if (!VTYPES[vtype]) throw new Error('Unknown voucher type');
      const vdate = p.vdate || today();

      const lock = (this.one("SELECT value FROM settings WHERE key='books_locked_upto'") || {}).value;
      if (lock && vdate <= lock) throw new Error(`Books are locked up to ${lock}. Change the lock date in Settings to post this entry.`);

      const party = p.party_id ? this.getParty(p.party_id) : null;
      if (['sales', 'purchase', 'credit_note', 'debit_note', 'receipt', 'payment', 'trade_in'].includes(vtype) && !party)
        throw new Error('Select a party for this voucher.');

      const pos = p.place_of_supply || (party && party.state_code) || c.state_code;
      const interstate = String(pos) !== String(c.state_code);

      let totals;
      let lines = [];
      const isItemVoucher = ['sales', 'purchase', 'credit_note', 'debit_note', 'trade_in', 'warranty_out'].includes(vtype);

      if (isItemVoucher) {
        if (!p.lines || !p.lines.length) throw new Error('Add at least one line item.');
        for (const l of p.lines) {
          if (!Number(l.qty)) throw new Error('Every line needs a quantity.');
        }
        const marginInput = vtype === 'sales' ? p.lines.filter((l) => l.margin_lot_id) : [];
        const plainInput = p.lines.filter((l) => !l.margin_lot_id);
        if (marginInput.length && Math.round(p.bill_discount_paise || 0) > 0) {
          throw new Error('A bill discount cannot be spread over a margin-scheme line. Take the discount off the sale price instead.');
        }
        if (marginInput.length && Math.round(p.exchange_paise || 0) > 0) {
          throw new Error('An exchange on a margin bill is already a trade-in lot. Remove the exchange amount.');
        }
        const ratedLines = plainInput.map((l) => {
          const rule = phase2.rateOn(this, l.hsn, vdate);
          return rule ? { ...l, gst_rate: rule.gst_rate, cess_rate: rule.cess_rate } : l;
        });
        totals = this.computeLines(ratedLines, interstate, {
          roundOff: marginInput.length ? false : undefined,
          placeOfSupply: pos,
          billDiscountPaise: p.bill_discount_paise || 0,
          exchangePaise: vtype === 'sales' ? (p.exchange_paise || 0) : 0,
          cashPaise: p.cash_paise || 0, upiPaise: p.upi_paise || 0, cardPaise: p.card_paise || 0,
          financedPaise: p.financed_paise || 0
        });
        // 5.4: freight and other charges on a purchase belong in the cost of the goods
        if (vtype === 'purchase' && Math.round(p.landed_cost_paise || 0) > 0) {
          const shares = phase5.allocateLandedCost(totals.lines, p.landed_cost_paise);
          totals.lines.forEach((l, i) => { l.landed_extra_paise = shares[i] || 0; });
        }
        if (marginInput.length) {
          const mLines = marginInput.map((l) => {
            const lot = this.one("SELECT * FROM trade_ins WHERE id = ? AND status = 'in_stock'", [l.margin_lot_id]);
            if (!lot) throw new Error('That trade-in lot is not available (already sold or void).');
            const rule = phase2.rateOn(this, l.hsn, vdate);
            const gstRate = rule ? rule.gst_rate : Number(l.gst_rate);
            return phase3.buildMarginLine(l, { interstate, buybackPaise: lot.buyback_paise, gstRate });
          });
          totals = phase3.mergeMarginTotals(totals, mLines, { roundOff: !!c.round_off });
        }
        lines = totals.lines;
      } else {
        totals = {
          lines: [], subtotal_paise: 0, discount_paise: 0, bill_discount_paise: 0, taxable_paise: 0,
          cgst_paise: 0, sgst_paise: 0, igst_paise: 0, cess_paise: 0, roundoff_paise: 0,
          exchange_paise: 0, total_paise: 0, cash_paise: 0, upi_paise: 0, card_paise: 0,
          paid_paise: 0, financed_paise: 0, balance_paise: 0, price_mode: c.price_mode, discount_mode: c.discount_mode
        };
      }

      if (['receipt', 'payment'].includes(vtype)) {
        const amt = Math.round(p.amount_paise || 0);
        if (amt <= 0) throw new Error('Enter an amount greater than zero.');
        totals.taxable_paise = amt;
        totals.total_paise = amt;
        totals.cash_paise = p.mode === 'bank' ? 0 : amt;
        totals.upi_paise = p.mode === 'bank' ? amt : 0;
        totals.paid_paise = amt;
        totals.balance_paise = 0;
      } else if (vtype === 'journal') {
        const jl = (p.journal_lines || []).filter((x) => Math.round(x.amount_paise || 0) > 0);
        if (jl.length < 2) throw new Error('A journal needs at least two ledger lines.');
        const dr = jl.filter((x) => x.type === 'dr').reduce((a, b) => a + Math.round(b.amount_paise), 0);
        const cr = jl.filter((x) => x.type === 'cr').reduce((a, b) => a + Math.round(b.amount_paise), 0);
        if (dr !== cr) throw new Error(`Journal is not balanced: debit ₹${(dr / 100).toFixed(2)} vs credit ₹${(cr / 100).toFixed(2)}.`);
        totals.taxable_paise = dr;
        totals.total_paise = dr;
      }

      const roundoff = Math.round(totals.roundoff_paise || 0);
      const total = Math.round(totals.total_paise || 0);

      // 1.5: the two mandatory gates. Below them the bill saves; above them the invoice would be
      // short of a particular the law requires, so it cannot.
      if (vtype === 'sales') {
        const gateErrors = compliance.invoiceGates({
          party, taxablePaise: totals.taxable_paise, totalPaise: total
        });
        if (gateErrors.length) throw new Error(gateErrors.join(' '));
      }

      // 4.2: a credit note corrects a specific invoice, so it must name it.
      if (vtype === 'credit_note') {
        if (!p.ref_voucher_id) throw new Error('A credit note must reference the invoice it corrects.');
        const orig = this.one("SELECT * FROM vouchers WHERE id = ? AND vtype = 'sales' AND status = 'active'", [p.ref_voucher_id]);
        if (!orig) throw new Error('The original invoice was not found (it may be cancelled).');
        if (party && orig.party_id !== party.id) throw new Error('The credit note must be raised on the same party as the original invoice.');
      }

      const vno = p.vno && String(p.vno).trim() ? String(p.vno).trim() : this.nextNumber(vtype, vdate);
      if (vno.length > 16) throw new Error('Voucher number exceeds 16 characters.');

      this.db.run(
        `INSERT INTO vouchers (vtype,vno,vdate,party_id,place_of_supply,interstate,narration,subtotal_paise,
         discount_paise,taxable_paise,cgst_paise,sgst_paise,igst_paise,cess_paise,roundoff_paise,total_paise,
         bill_discount_paise,exchange_paise,financed_paise,cash_paise,upi_paise,card_paise,balance_paise,
         price_mode,discount_mode,outlet_code,landed_cost_paise,ref_voucher_id,status,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'active',?,?)`,
        [vtype, vno, vdate, p.party_id || null, pos, interstate ? 1 : 0, p.narration || '',
         totals.subtotal_paise, totals.discount_paise, totals.taxable_paise, totals.cgst_paise,
         totals.sgst_paise, totals.igst_paise, totals.cess_paise, roundoff, total,
         totals.bill_discount_paise || 0, totals.exchange_paise || 0, totals.financed_paise || 0,
         totals.cash_paise || 0, totals.upi_paise || 0, totals.card_paise || 0, totals.balance_paise || 0,
         totals.price_mode || c.price_mode, totals.discount_mode || c.discount_mode, p.outlet_code || c.active_outlet || null,
         Math.round(p.landed_cost_paise || 0), p.ref_voucher_id || null, nowTs(), nowTs()]
      );
      const vid = this.stamp('vouchers', this.lastId());

      for (const l of lines) {
        this.db.run(
          `INSERT INTO voucher_lines (voucher_id,item_id,description,hsn,qty,rate_paise,discount_pct,
           taxable_paise,gst_rate,cess_rate,cgst_paise,sgst_paise,igst_paise,cess_paise,total_paise,uom,
           landed_extra_paise,margin_paise,cost_released_paise)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [vid, l.item_id || null, l.description || '', l.hsn || '', l.qty, l.rate_paise, Number(l.discount_pct || 0),
           l.taxable_paise, Number(l.gst_rate || 0), Number(l.cess_rate || 0), l.cgst_paise, l.sgst_paise,
           l.igst_paise, l.cess_paise, l.total_paise, l.uom || '',
           Math.round(l.landed_extra_paise || 0),
           Math.round(l.margin_paise || 0), Math.round(l.cost_released_paise || 0)]
        );
      }

      if (vtype === 'sales') {
        for (const l of (p.lines || []).filter((x) => x.margin_lot_id)) {
          this.db.run("UPDATE trade_ins SET status='sold', sold_voucher_id=?, sold_date=? WHERE id=?",
            [vid, vdate, l.margin_lot_id]);
        }
      }

      this.postLedger(vid, vtype, vdate, p, totals, roundoff, total);

      // 5.2: stock moves through a ledger, written from the saved lines
      const savedLines = this.all('SELECT * FROM voucher_lines WHERE voucher_id = ? ORDER BY id', [vid]);
      for (const l of savedLines) this.stamp('voucher_lines', l.id);
      phase5.postMovements(this, { id: vid, vtype, vdate }, savedLines);
      this.audit('create', 'voucher', vid, `${VTYPES[vtype].label} ${vno} ₹${(total / 100).toFixed(2)}`, null, this.getVoucher(vid));

      // 1.4: cash guardrails. A warning, never a block — the dealer must always be able to bill.
      const warnings = ['sales', 'receipt'].includes(vtype)
        ? compliance.cashWarnings(this, {
            partyId: p.party_id, vdate,
            cashPaise: vtype === 'receipt' ? (p.mode === 'bank' ? 0 : Math.round(p.amount_paise || 0)) : Math.round(totals.cash_paise || 0),
            voucherId: vtype === 'receipt' ? (p.ref_voucher_id || null) : vid
          })
        : [];
      const saved = this.getVoucher(vid);
      saved.warnings = warnings;
      return saved;
    });
  }

  postLedger(vid, vtype, vdate, p, t, roundoff, total) {
    const L = (name) => (this.one('SELECT id FROM ledgers WHERE name = ?', [name]) || {}).id;
    const dr = (ledgerId, amt) => { if (amt) this.db.run('INSERT INTO ledger_entries (voucher_id,ledger_id,vdate,debit_paise,credit_paise) VALUES (?,?,?,?,0)', [vid, ledgerId, vdate, amt]); };
    const cr = (ledgerId, amt) => { if (amt) this.db.run('INSERT INTO ledger_entries (voucher_id,ledger_id,vdate,debit_paise,credit_paise) VALUES (?,?,?,0,?)', [vid, ledgerId, vdate, amt]); };

    if (['sales', 'purchase', 'credit_note', 'debit_note'].includes(vtype)) {
      const pid = this.partyLedgerId(p.party_id);
      const cash = L(p.mode === 'bank' ? 'Bank' : 'Cash');
      const saleL = L('Sales'); const saleRL = L('Sales Returns');
      const purL = L('Purchases'); const purRL = L('Purchase Returns');
      const oCg = L('Output CGST'), oSg = L('Output SGST'), oIg = L('Output IGST'), oCs = L('Output Cess');
      const iCg = L('Input CGST'), iSg = L('Input SGST'), iIg = L('Input IGST'), iCs = L('Input Cess');
      const ro = L('Round Off');

      if (vtype === 'sales') {
        if (p.mode === 'cash' || p.mode === 'bank') dr(cash, total); else dr(pid, total);
        // exchange: the old unit comes back into stock, so it is debited to Purchases
        if (t.exchange_paise) dr(purL, t.exchange_paise);
        // 3.1 margin sale: the buyback part of the price releases the cost of the unit taken in
        if (t.margin_cost_released_paise) cr(purL, t.margin_cost_released_paise);
        cr(saleL, t.taxable_paise);
        cr(oCg, t.cgst_paise); cr(oSg, t.sgst_paise); cr(oIg, t.igst_paise); cr(oCs, t.cess_paise);
        if (roundoff > 0) cr(ro, roundoff); else if (roundoff < 0) dr(ro, -roundoff);
      } else if (vtype === 'purchase') {
        dr(purL, t.taxable_paise);
        dr(iCg, t.cgst_paise); dr(iSg, t.sgst_paise); dr(iIg, t.igst_paise); dr(iCs, t.cess_paise);
        if (roundoff > 0) dr(ro, roundoff); else if (roundoff < 0) cr(ro, -roundoff);
        if (p.mode === 'cash' || p.mode === 'bank') cr(cash, total); else cr(pid, total);
      } else if (vtype === 'credit_note') {
        dr(saleRL, t.taxable_paise);
        dr(oCg, t.cgst_paise); dr(oSg, t.sgst_paise); dr(oIg, t.igst_paise); dr(oCs, t.cess_paise);
        if (roundoff > 0) dr(ro, roundoff); else if (roundoff < 0) cr(ro, -roundoff);
        cr(pid, total);
      } else if (vtype === 'debit_note') {
        dr(pid, total);
        cr(purRL, t.taxable_paise);
        cr(iCg, t.cgst_paise); cr(iSg, t.sgst_paise); cr(iIg, t.igst_paise); cr(iCs, t.cess_paise);
        if (roundoff > 0) cr(ro, roundoff); else if (roundoff < 0) dr(ro, -roundoff);
      }
    } else if (vtype === 'trade_in') {
      // 3.1: the unit taken in is a purchase — we owe the customer for it, with no input credit
      const pur = L('Purchases');
      dr(pur, total); cr(this.partyLedgerId(p.party_id), total);
    } else if (vtype === 'warranty_out') {
      // 3.3: a free replacement carries no tax and no revenue, so it posts nothing. The stock
      // movement and the brand claim are the record.
    } else if (vtype === 'receipt') {
      const cash = L(p.mode === 'bank' ? 'Bank' : 'Cash');
      dr(cash, total); cr(this.partyLedgerId(p.party_id), total);
    } else if (vtype === 'payment') {
      const cash = L(p.mode === 'bank' ? 'Bank' : 'Cash');
      dr(this.partyLedgerId(p.party_id), total); cr(cash, total);
    } else if (vtype === 'journal') {
      for (const jl of p.journal_lines) {
        const amt = Math.round(jl.amount_paise || 0);
        if (!amt) continue;
        const lid = jl.party_id ? this.partyLedgerId(jl.party_id) : jl.ledger_id;
        if (!lid) throw new Error('Every journal line needs a ledger.');
        if (jl.type === 'dr') dr(lid, amt); else cr(lid, amt);
      }
    }

    const chk = this.one(
      'SELECT COALESCE(SUM(debit_paise),0) AS d, COALESCE(SUM(credit_paise),0) AS c FROM ledger_entries WHERE voucher_id = ?',
      [vid]);
    if (Number(chk.d) !== Number(chk.c)) throw new Error('Internal error: voucher does not balance. Entry rejected.');
  }

  getVoucher(id) {
    const v = this.one('SELECT * FROM vouchers WHERE id = ?', [id]);
    if (!v) return null;
    v.lines = this.all('SELECT * FROM voucher_lines WHERE voucher_id = ? ORDER BY id', [id]);
    v.party = v.party_id ? this.getParty(v.party_id) : null;
    v.entries = this.all(
      `SELECT e.*, l.name AS ledger, l.grp FROM ledger_entries e JOIN ledgers l ON l.id = e.ledger_id
       WHERE e.voucher_id = ? ORDER BY e.id`, [id]);
    v.type_label = VTYPES[v.vtype].label;
    return v;
  }

  listVouchers({ vtype, from, to, party_id, q, status = 'active' } = {}) {
    const where = [];
    const params = [];
    if (vtype) { where.push('v.vtype = ?'); params.push(vtype); }
    if (from) { where.push('v.vdate >= ?'); params.push(from); }
    if (to) { where.push('v.vdate <= ?'); params.push(to); }
    if (party_id) { where.push('v.party_id = ?'); params.push(party_id); }
    if (status) { where.push('v.status = ?'); params.push(status); }
    if (q) { where.push('(v.vno LIKE ? OR COALESCE(p.name,\'\') LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
    const sql = `SELECT v.*, COALESCE(p.name,'—') AS party_name, p.gstin AS party_gstin
      FROM vouchers v LEFT JOIN parties p ON p.id = v.party_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY v.vdate DESC, v.id DESC LIMIT 500`;
    return this.all(sql, params).map((r) => ({ ...r, type_label: VTYPES[r.vtype].label }));
  }

  cancelVoucher(id, reason) {
    return this.tx(() => {
      const v = this.one('SELECT * FROM vouchers WHERE id = ?', [id]);
      if (!v) throw new Error('Voucher not found');
      if (v.status === 'cancelled') throw new Error('Already cancelled');
      if (!reason || !String(reason).trim()) throw new Error('A reason is required to cancel a voucher.');
      const lock = (this.one("SELECT value FROM settings WHERE key='books_locked_upto'") || {}).value;
      if (lock && v.vdate <= lock) throw new Error('Books are locked for that date.');
      // 4.3: the compromise the plan recommends — a bill made today can still be cancelled (a
      // mis-key caught within the hour is a draft error), but once the period is reported in a
      // return, only a credit note can correct it.
      const filed = (this.getCompany().gst_filed_upto || '').trim();
      if (filed && v.vdate <= filed) {
        throw new Error(`This voucher sits in a period already reported (returns filed up to ${filed}). Raise a credit note against it instead of cancelling.`);
      }
      this.db.run("UPDATE vouchers SET status='cancelled', cancel_reason=?, updated_at=? WHERE id=?", [reason, nowTs(), id]);
      // 3.1/3.3: put the lots and claims back where they belong
      if (v.vtype === 'sales') {
        this.db.run("UPDATE trade_ins SET status='in_stock', sold_voucher_id=NULL, sold_date=NULL WHERE sold_voucher_id=?", [id]);
      }
      if (v.vtype === 'trade_in') {
        this.db.run("UPDATE trade_ins SET status='void' WHERE voucher_id=?", [id]);
      }
      if (v.vtype === 'warranty_out') {
        this.db.run("UPDATE brand_claims SET status='void' WHERE voucher_id=?", [id]);
      }
      // 5.2: the movement is not erased — it is reversed, so the ledger still tells the story
      phase5.reverseMovements(this, id, reason);
      this.audit('cancel', 'voucher', id, `${v.vno}: ${reason}`, v, this.getVoucher(id));
      return this.getVoucher(id);
    });
  }

  // ---------- opening balances ----------
  rebuildOpeningVoucher() {
    const existing = this.one("SELECT id FROM vouchers WHERE vno LIKE 'OPN/%'");
    if (existing) {
      this.db.run('DELETE FROM ledger_entries WHERE voucher_id = ?', [existing.id]);
      this.db.run('DELETE FROM voucher_lines WHERE voucher_id = ?', [existing.id]);
      this.db.run('DELETE FROM vouchers WHERE id = ?', [existing.id]);
    }
    const parties = this.all('SELECT * FROM parties WHERE opening_paise != 0');
    const items = this.all('SELECT * FROM items WHERE opening_qty != 0 AND opening_rate_paise != 0');
    const stockValue = items.reduce((a, i) => a + Math.round(i.opening_qty * i.opening_rate_paise), 0);
    if (!parties.length && !stockValue) return null;

    const c = this.getCompany();
    const fy = fyShort(c.fy_start || today());
    const vno = `OPN/${fy}/0001`;
    this.db.run(
      `INSERT INTO vouchers (vtype,vno,vdate,place_of_supply,interstate,narration,total_paise,status,created_at,updated_at)
       VALUES ('journal',?,?,?,0,'Opening balances',0,'active',?,?)`,
      [vno, c.fy_start || today(), c.state_code, nowTs(), nowTs()]
    );
    const vid = this.lastId();
    const L = (n) => (this.one('SELECT id FROM ledgers WHERE name = ?', [n]) || {}).id;
    let d = 0, cr2 = 0;
    for (const p of parties) {
      const lid = this.partyLedgerId(p.id);
      const amt = Math.abs(p.opening_paise);
      if (p.opening_paise > 0) { this.db.run('INSERT INTO ledger_entries (voucher_id,ledger_id,vdate,debit_paise,credit_paise) VALUES (?,?,?,?,0)', [vid, lid, c.fy_start, amt]); d += amt; }
      else { this.db.run('INSERT INTO ledger_entries (voucher_id,ledger_id,vdate,debit_paise,credit_paise) VALUES (?,?,?,0,?)', [vid, lid, c.fy_start, amt]); cr2 += amt; }
    }
    if (stockValue) {
      const sid = L('Stock-in-Hand') || (() => { this.db.run("INSERT INTO ledgers (name,grp,is_system) VALUES ('Stock-in-Hand','Stock-in-Hand',1)"); return this.lastId(); })();
      this.db.run('INSERT INTO ledger_entries (voucher_id,ledger_id,vdate,debit_paise,credit_paise) VALUES (?,?,?,?,0)', [vid, sid, c.fy_start, stockValue]); d += stockValue;
    }
    const diff = d - cr2;
    const ob = L('Opening Balance Adjustment');
    if (diff > 0) this.db.run('INSERT INTO ledger_entries (voucher_id,ledger_id,vdate,debit_paise,credit_paise) VALUES (?,?,?,0,?)', [vid, ob, c.fy_start, diff]);
    else if (diff < 0) this.db.run('INSERT INTO ledger_entries (voucher_id,ledger_id,vdate,debit_paise,credit_paise) VALUES (?,?,?,?,0)', [vid, ob, c.fy_start, -diff]);
    this.db.run('UPDATE vouchers SET total_paise = ? WHERE id = ?', [Math.max(d, cr2), vid]);
    return vid;
  }

  // ---------- ledgers ----------
  listLedgers() {
    return this.all(
      `SELECT l.*, COALESCE(p.name,'') AS party_name FROM ledgers l
       LEFT JOIN parties p ON p.id = l.party_id ORDER BY l.grp, l.name`);
  }

  // ---------- settings ----------
  getSettings() {
    const rows = this.all('SELECT * FROM settings');
    const o = {};
    for (const r of rows) o[r.key] = r.value;
    return o;
  }

  saveSettings(p) {
    return this.tx(() => {
      for (const [k, v] of Object.entries(p || {})) {
        const ex = this.one('SELECT key FROM settings WHERE key = ?', [k]);
        if (ex) this.db.run('UPDATE settings SET value = ? WHERE key = ?', [String(v), k]);
        else this.db.run('INSERT INTO settings (key,value) VALUES (?,?)', [k, String(v)]);
      }
      this.audit('update', 'settings', null, JSON.stringify(p));
      return this.getSettings();
    });
  }

  auditTrail(limit = 300) {
    return this.all('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?', [limit]);
  }
}

module.exports = { Store, STATES, GROUPS, VTYPES, fyShort, fyBounds, today, GSTIN_RE };
