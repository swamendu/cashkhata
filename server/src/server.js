// cashkhata server skeleton. Read-only endpoints for now; billing arrives in brick 4.
import { createServer } from "node:http";
import { openDatabase } from "./db.js";
import { rupees } from "./money.js";

export const VERSION = "0.1.0";
export const BUILD = "2026-11-26T13:30Z";

const store = await openDatabase();
store.migrate();

function json(res, code, body) {
  const s = JSON.stringify(body, null, 1);
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(s) });
  res.end(s);
}

const routes = [
  ["GET", /^\/health$/, () => ({
    status: "ok", version: VERSION, build: BUILD, time: new Date().toISOString(),
  })],

  ["GET", /^\/api\/outlets$/, () => store.all(`
    SELECT o.id, o.name, o.district, r.gstin, r.id AS registration
    FROM outlets o JOIN gst_registrations r ON r.id = o.gst_registration_id
    ORDER BY o.id`)],

  ["GET", /^\/api\/invoices$/, (url) => {
    const outlet = url.searchParams.get("outlet");
    const rows = outlet
      ? store.all("SELECT * FROM invoices WHERE outlet_id = ? ORDER BY invoice_no", [outlet])
      : store.all("SELECT * FROM invoices ORDER BY invoice_no");
    return rows.map((r) => ({
      invoice_no: r.invoice_no, outlet: r.outlet_id, date: r.invoice_date,
      taxable: rupees(r.taxable_paise), cgst: rupees(r.cgst_paise),
      sgst: rupees(r.sgst_paise), total: rupees(r.total_paise), status: r.status,
    }));
  }],

  ["GET", /^\/api\/invoices\/([^/]+)$/, (url, m) => {
    const inv = store.get("SELECT * FROM invoices WHERE invoice_no = ?", [decodeURIComponent(m[1])]);
    if (!inv) return null;
    const lines = store.all("SELECT * FROM invoice_lines WHERE invoice_no = ? ORDER BY sl_no", [inv.invoice_no]);
    return {
      invoice_no: inv.invoice_no, outlet: inv.outlet_id, date: inv.invoice_date,
      status: inv.status,
      totals: {
        taxable: rupees(inv.taxable_paise), cgst: rupees(inv.cgst_paise),
        sgst: rupees(inv.sgst_paise), round_off: rupees(inv.round_off_paise),
        total: rupees(inv.total_paise),
      },
      lines: lines.map((l) => ({
        sl: l.sl_no, sku: l.sku_id, description: l.description, qty: l.qty,
        rate: rupees(l.rate_incl_tax_paise), taxable: rupees(l.taxable_paise),
        cgst: rupees(l.cgst_paise), sgst: rupees(l.sgst_paise), amount: rupees(l.amount_paise),
        serial: l.serial,
      })),
    };
  }],

  ["GET", /^\/api\/queue$/, () => store.all(`
    SELECT ref, outlet_id, rep_user_id, customer_id, sku_id, price_quoted_paise, status
    FROM sale_requests WHERE status = 'pending' ORDER BY created_at`)],

  ["GET", /^\/api\/day-close$/, () => store.all("SELECT * FROM day_close ORDER BY business_date DESC")],
];

const server = createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  for (const [method, pattern, handler] of routes) {
    const m = url.pathname.match(pattern);
    if (!m || req.method !== method) continue;
    try {
      const body = handler(url, m);
      if (body === null) return json(res, 404, { error: "not found" });
      return json(res, 200, body);
    } catch (err) {
      console.error(`${req.method} ${url.pathname} failed:`, err.message);
      return json(res, 500, { error: err.message });
    }
  }
  json(res, 404, { error: `no route for ${req.method} ${url.pathname}` });
});

const port = Number(process.env.PORT || 8080);
if (process.env.NODE_ENV !== "test") {
  server.listen(port, () => console.log(`cashkhata ${VERSION} (${BUILD}) listening on :${port}`));
}

export { server };
