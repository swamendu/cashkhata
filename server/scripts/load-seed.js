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
  store.run("INSERT OR IGNORE INTO users (id,name,phone,role) VALUES (?,?,?,?)",
    ["U-301", "Counter Manager", "9000030001", "outlet_manager"]);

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
