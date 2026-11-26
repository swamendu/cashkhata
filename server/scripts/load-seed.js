// Load seed/day1.json into a fresh database. Idempotent: wipes the file first.
import { readFileSync, rmSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabase } from "../src/db.js";

const here = dirname(fileURLToPath(import.meta.url));
const seedPath = resolve(here, "..", "..", "seed", "day1.json");
const dbPath = process.env.CASHKHATA_DB || resolve(here, "..", "cashkhata.db");

if (existsSync(dbPath)) rmSync(dbPath);

const seed = JSON.parse(readFileSync(seedPath, "utf8"));
const store = await openDatabase(dbPath);
store.migrate();

store.transaction(() => {
  for (const r of seed.registrations) {
    store.run("INSERT INTO gst_registrations (id,gstin,legal_name,state_code,note) VALUES (?,?,?,?,?)",
      [r.registration, r.gstin, r.legal_name, String(r.state_code), r.note ?? null]);
  }
  for (const o of seed.outlets) {
    store.run("INSERT INTO outlets (id,name,gst_registration_id,district,pincode) VALUES (?,?,?,?,?)",
      [o.outlet, o.name, o.registration, o.district, String(o.pincode)]);
  }
  const reps = [...new Set(seed.sale_requests.map((q) => `${q.rep}|${q.rep_brand}`))];
  for (const r of reps) {
    const [id, brand] = r.split("|");
    store.run("INSERT OR IGNORE INTO users (id,name,phone,role,brand_id) VALUES (?,?,?,?,?)",
      [id, `Rep ${id}`, `90000${id.replace(/\D/g, "")}`, "brand_rep", brand]);
  }
  // One demo user per role, so every landing page can be seen. Synthetic numbers.
  const demo = [
    ["U-001", "Owner", "9000000001", "owner"],
    ["U-002", "Area Manager", "9000000002", "manager"],
    ["U-301", "Counter Manager", "9000030001", "outlet_manager"],
    ["U-401", "Duty Manager", "9000000004", "duty_manager"],
    ["U-501", "Stock Auditor", "9000000005", "stock_auditor"],
    ["U-601", "Data Entry", "9000000006", "data_entry"],
    ["U-102", "Rep S. Mishra", "9000000102", "brand_rep"],
    ["U-103", "Rep A. Pradhan", "9000000103", "brand_rep"],
    ["U-104", "Rep J. Sethi", "9000000104", "brand_rep"],
  ];
  for (const u of demo) {
    store.run("INSERT OR REPLACE INTO users (id,name,phone,role) VALUES (?,?,?,?)", u);
  }
  store.run("UPDATE users SET brand_id = 'BR-SAM' WHERE id = 'U-102'");
  store.run("UPDATE users SET brand_id = 'BR-VIV' WHERE id = 'U-103'");
  store.run("UPDATE users SET brand_id = 'BR-OPP' WHERE id = 'U-104'");

  for (const c of seed.customers) {
    store.run("INSERT INTO customers (id,name,phone,state_code,credit_allowed,credit_limit_paise,credit_terms_days) VALUES (?,?,?,?,?,?,?)",
      [c.customer, c.name, String(c.phone), String(c.state), c.credit_allowed ? 1 : 0,
       c.credit_limit, c.credit_terms ?? 0]);
  }
  for (const s of seed.skus) {
    store.run("INSERT INTO skus (id,brand_id,description,hsn,mrp_paise,price_paise,cost_paise,gst_bp,uom) VALUES (?,?,?,?,?,?,?,?,?)",
      [s.sku, s.brand_id, s.description, String(s.hsn), s.mrp, s.selling_price, s.cost, s.gst_bp, s.uom]);
  }
  for (const u of seed.stock_units) {
    store.run("INSERT INTO stock_units (serial,sku_id,outlet_id,state,cost_paise,invoice_no) VALUES (?,?,?,?,?,?)",
      [u.serial, u.sku, u.outlet, u.state, u.cost, u.invoice_no || null]);
  }
  for (const q of seed.sale_requests) {
    store.run("INSERT INTO sale_requests (id,ref,outlet_id,rep_user_id,rep_brand_id,customer_id,sku_id,price_quoted_paise,payment_intent,status,created_at,invoice_no) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
      [q.ref, q.ref, q.outlet, q.rep, q.rep_brand, q.customer, q.sku, q.price_quoted,
       q.intent, q.status, seed.business_date, q.invoice_no || null]);
  }
  for (const i of seed.invoices) {
    store.run(`INSERT INTO invoices (id,invoice_no,outlet_id,customer_id,invoice_date,delivery_date,
      place_of_supply_state_code,taxable_paise,cgst_paise,sgst_paise,igst_paise,round_off_paise,total_paise,status)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [i.invoice_no, i.invoice_no, i.outlet, i.customer, i.invoice_date, i.delivery_date,
       String(i.place_of_supply), i.taxable, i.cgst, i.sgst, i.igst, i.round_off, i.total, i.status]);
  }
  for (const l of seed.invoice_lines) {
    store.run(`INSERT INTO invoice_lines (id,invoice_no,sl_no,sku_id,description,hsn,qty,uom,
      list_price_paise,discount_paise,discount_bp,scheme_id,rate_incl_tax_paise,taxable_paise,gst_bp,
      cgst_paise,sgst_paise,amount_paise,serial) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [`${l.invoice_no}-${l.sl}`, l.invoice_no, l.sl, l.sku, l.description, String(l.hsn),
       l.qty, l.uom, l.list_price, l.discount, l.discount_bp, l.scheme || null,
       l.rate_incl_tax, l.taxable, l.gst_bp, l.cgst, l.sgst, l.amount, String(l.serial)]);
  }
  for (const p of seed.payments) {
    store.run(`INSERT INTO payments (id,invoice_no,sale_request_id,mode,amount_paise,utr,collected_by,received_at,note)
      VALUES (?,?,?,?,?,?,?,?,?)`,
      [p.payment_id, String(p.invoice_no).startsWith("SR:") ? null : p.invoice_no,
       String(p.invoice_no).startsWith("SR:") ? String(p.invoice_no).slice(3) : null,
       p.mode, p.amount, p.utr_or_auth || null, p.collected_by, seed.business_date, p.note || null]);
  }

  for (const h of seed.cash_handovers) {
    store.run(`INSERT INTO cash_handovers (id,outlet_id,rep_user_id,business_date,declared_paise,state,
      received_by,received_paise,variance_paise,note) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [h.handover, h.outlet, h.rep, h.business_date, h.declared, h.state,
       h.received_by || null, h.received, h.variance, h.note || null]);
  }
  for (const e of seed.cash_expenses) {
    store.run(`INSERT INTO cash_expenses (id,outlet_id,business_date,head,amount_paise,paid_to,recorded_by)
      VALUES (?,?,?,?,?,?,?)`,
      [e.expense, e.outlet, e.business_date, e.head, e.amount, e.paid_to || null, e.recorded_by || null]);
  }
  const d = seed.day_close;
  store.run(`INSERT INTO day_close (outlet_id,business_date,invoice_count,gross_paise,cash_collected_paise,
    cash_expenses_paise,cash_deposited_paise,cash_expected_paise,cash_counted_paise,cash_variance_paise,status)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [d.outlet, d.business_date, d.invoice_count, d.gross, d.cash_collected, d.cash_expenses,
     d.cash_deposited, d.cash_expected, d.cash_counted, d.variance, "closed"]);

  // number series continue where the day's paper left off
  const nextByOutlet = {};
  for (const inv of seed.invoices) {
    const [outlet, rest] = [inv.invoice_no.split("/")[0], inv.invoice_no];
    const n = Number(rest.slice(-5));
    nextByOutlet[outlet] = Math.max(nextByOutlet[outlet] || 0, n + 1);
  }
  for (const [outlet, next] of Object.entries(nextByOutlet)) {
    store.run(`INSERT INTO number_series (outlet_id,doc_type,fiscal_year,prefix,next_value,padding)
      VALUES (?,?,?,?,?,?)`, [outlet, "invoice", "2627", `${outlet}/SA2627/`, next, 5]);
  }
});

const n = (t) => store.get(`SELECT COUNT(*) AS c FROM ${t}`).c;
console.log(JSON.stringify({
  db: dbPath,
  outlets: n("outlets"),
  invoices: n("invoices"),
  invoice_lines: n("invoice_lines"),
  payments: n("payments"),
  stock_units: n("stock_units"),
  invoice_total_paise: store.get("SELECT SUM(total_paise) AS s FROM invoices").s,
}, null, 2));
