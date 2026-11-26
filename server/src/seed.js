// Loads the synthetic day. The server calls this itself when its database is empty.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

export async function loadSeed(store, seedPath) {
  const path = seedPath || resolve(here, "..", "..", "seed", "day1.json");
  const seed = JSON.parse(readFileSync(path, "utf8"));

  await store.transaction(async () => {
    for (const r of seed.registrations) {
      await store.run("INSERT INTO gst_registrations (id,gstin,legal_name,state_code,note,pan) VALUES (?,?,?,?,?,?)",
        [r.registration, r.gstin, r.legal_name, String(r.state_code), r.note ?? null,
         r.pan || r.gstin.slice(2, 12)]);
    }
    for (const o of seed.outlets) {
      await store.run(`INSERT INTO outlets (id,name,gst_registration_id,district,pincode,
        bank_account_name,bank_account_no,bank_ifsc) VALUES (?,?,?,?,?,?,?,?)`,
        [o.outlet, o.name, o.registration, o.district, String(o.pincode),
         "cashkhata Retail LLP", "0244209300000200", "PUNB0024420"]);
    }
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
    for (const [id, name, phone, role] of demo) {
      await store.run(
        `INSERT INTO users (id,name,phone,role) VALUES (?,?,?,?)
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, phone = EXCLUDED.phone, role = EXCLUDED.role`,
        [id, name, phone, role]);
    }
    await store.run("UPDATE users SET brand_id = 'BR-SAM' WHERE id = 'U-102'");
    await store.run("UPDATE users SET brand_id = 'BR-VIV' WHERE id = 'U-103'");
    await store.run("UPDATE users SET brand_id = 'BR-OPP' WHERE id = 'U-104'");

    for (const c of seed.customers) {
      await store.run(`INSERT INTO customers (id,name,phone,state_code,credit_allowed,
        credit_limit_paise,credit_terms_days,address,pincode) VALUES (?,?,?,?,?,?,?,?,?)`,
        [c.customer, c.name, String(c.phone), String(c.state), c.credit_allowed ? 1 : 0,
         c.credit_limit, c.credit_terms ?? 0, "Cuttack", "753001"]);
    }
    for (const s of seed.skus) {
      await store.run("INSERT INTO skus (id,brand_id,description,hsn,mrp_paise,price_paise,cost_paise,gst_bp,uom) VALUES (?,?,?,?,?,?,?,?,?)",
        [s.sku, s.brand_id, s.description, String(s.hsn), s.mrp, s.selling_price, s.cost, s.gst_bp, s.uom]);
    }
    for (const u of seed.stock_units) {
      await store.run("INSERT INTO stock_units (serial,sku_id,outlet_id,state,cost_paise,invoice_no) VALUES (?,?,?,?,?,?)",
        [u.serial, u.sku, u.outlet, u.state, u.cost, u.invoice_no || null]);
    }
    for (const q of seed.sale_requests) {
          // point each queue entry at a real serial, and hold that unit
      const free = (await store.all(
        "SELECT serial FROM stock_units WHERE state = 'in_stock' AND sku_id = ? LIMIT 1", [q.sku]))[0];
      await store.run(`INSERT INTO sale_requests (id,ref,outlet_id,rep_user_id,rep_brand_id,customer_id,
        sku_id,price_quoted_paise,payment_intent,status,created_at,invoice_no,stock_unit_id)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [q.ref, q.ref, q.outlet, q.rep, q.rep_brand, q.customer, q.sku, q.price_quoted,
         q.intent, q.status, seed.business_date, q.invoice_no || null, free ? free.serial : null]);
      if (free && q.status === "pending") {
        await store.run("UPDATE stock_units SET state = 'reserved' WHERE serial = ?", [free.serial]);
      }
    }
    for (const i of seed.invoices) {
      await store.run(`INSERT INTO invoices (id,invoice_no,outlet_id,customer_id,invoice_date,delivery_date,
        place_of_supply_state_code,taxable_paise,cgst_paise,sgst_paise,igst_paise,round_off_paise,total_paise,status)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [i.invoice_no, i.invoice_no, i.outlet, i.customer, i.invoice_date, i.delivery_date,
         String(i.place_of_supply), i.taxable, i.cgst, i.sgst, i.igst, i.round_off, i.total, i.status]);
    }
    for (const l of seed.invoice_lines) {
      await store.run(`INSERT INTO invoice_lines (id,invoice_no,sl_no,sku_id,description,hsn,qty,uom,
        list_price_paise,discount_paise,discount_bp,scheme_id,rate_incl_tax_paise,taxable_paise,gst_bp,
        cgst_paise,sgst_paise,amount_paise,serial) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [`${l.invoice_no}-${l.sl}`, l.invoice_no, l.sl, l.sku, l.description, String(l.hsn),
         l.qty, l.uom, l.list_price, l.discount, l.discount_bp, l.scheme || null,
         l.rate_incl_tax, l.taxable, l.gst_bp, l.cgst, l.sgst, l.amount, String(l.serial)]);
    }
    for (const p of seed.payments) {
      await store.run(`INSERT INTO payments (id,invoice_no,sale_request_id,mode,amount_paise,utr,collected_by,received_at,note)
        VALUES (?,?,?,?,?,?,?,?,?)`,
        [p.payment_id, String(p.invoice_no).startsWith("SR:") ? null : p.invoice_no,
         String(p.invoice_no).startsWith("SR:") ? String(p.invoice_no).slice(3) : null,
         p.mode, p.amount, p.utr_or_auth || null, p.collected_by, seed.business_date, p.note || null]);
    }
    for (const h of seed.cash_handovers) {
      await store.run(`INSERT INTO cash_handovers (id,outlet_id,rep_user_id,business_date,declared_paise,state,
        received_by,received_paise,variance_paise,note) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [h.handover, h.outlet, h.rep, h.business_date, h.declared, h.state,
         h.received_by || null, h.received, h.variance, h.note || null]);
    }
    for (const e of seed.cash_expenses) {
      await store.run(`INSERT INTO cash_expenses (id,outlet_id,business_date,head,amount_paise,paid_to,recorded_by)
        VALUES (?,?,?,?,?,?,?)`,
        [e.expense, e.outlet, e.business_date, e.head, e.amount, e.paid_to || null, e.recorded_by || null]);
    }
    const d = seed.day_close;
    await store.run(`INSERT INTO day_close (outlet_id,business_date,invoice_count,gross_paise,cash_collected_paise,
      cash_expenses_paise,cash_deposited_paise,cash_expected_paise,cash_counted_paise,cash_variance_paise,status)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [d.outlet, d.business_date, d.invoice_count, d.gross, d.cash_collected, d.cash_expenses,
       d.cash_deposited, d.cash_expected, d.cash_counted, d.variance, "closed"]);

    const nextByOutlet = {};
    for (const inv of seed.invoices) {
      const outlet = inv.invoice_no.split("/")[0];
      const n = Number(inv.invoice_no.slice(-5));
      nextByOutlet[outlet] = Math.max(nextByOutlet[outlet] || 0, n + 1);
    }
    for (const [outlet, next] of Object.entries(nextByOutlet)) {
      await store.run(`INSERT INTO number_series (outlet_id,doc_type,fiscal_year,prefix,next_value,padding)
        VALUES (?,?,?,?,?,?)`, [outlet, "invoice", "2627", `${outlet}/SA2627/`, next, 5]);
    }
  });

  return {
    outlets: (await store.get("SELECT COUNT(*) AS c FROM outlets")).c,
    invoices: (await store.get("SELECT COUNT(*) AS c FROM invoices")).c,
    invoice_lines: (await store.get("SELECT COUNT(*) AS c FROM invoice_lines")).c,
    payments: (await store.get("SELECT COUNT(*) AS c FROM payments")).c,
    stock_units: (await store.get("SELECT COUNT(*) AS c FROM stock_units")).c,
    invoice_total_paise: (await store.get("SELECT SUM(total_paise) AS s FROM invoices")).s,
  };
}
