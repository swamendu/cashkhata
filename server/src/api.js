// The HTTP surface. Read paths for brick 2; billing arrives in brick 4.
import { login, sessionUser, bearer, homeFor } from "./auth.js";
import { rupees } from "./money.js";
import { billSaleRequest, BillingError } from "./billing.js";

const requireUser = (store, req) => {
  const u = sessionUser(store, bearer(req));
  if (!u) {
    const err = new Error("not signed in");
    err.status = 401;
    throw err;
  }
  return u;
};

const requireRole = (store, req, roles) => {
  const u = requireUser(store, req);
  if (!roles.includes(u.role)) {
    const err = new Error(`this screen is not for a ${u.role}`);
    err.status = 403;
    throw err;
  }
  return u;
};

export function dashboard(store, user) {
  const invoices = store.get(
    `SELECT COUNT(*) AS n, SUM(total_paise) AS gross, SUM(taxable_paise) AS taxable
     FROM invoices WHERE status = 'issued'`).n
    ? store.get(`SELECT COUNT(*) AS n, SUM(total_paise) AS gross, SUM(taxable_paise) AS taxable
                 FROM invoices WHERE status = 'issued'`)
    : { n: 0, gross: 0, taxable: 0 };

  const holding = store.get(
    `SELECT COALESCE(SUM(declared_paise - received_paise),0) AS held
     FROM cash_handovers WHERE state = 'holding'`).held;

  const pending = store.get(
    "SELECT COUNT(*) AS n FROM sale_requests WHERE status = 'pending'").n;

  // a bulk line carries one serial label for many units, so the link is the invoice number
  const unbilled = store.get(
    `SELECT COUNT(*) AS n FROM stock_units
     WHERE state = 'sold' AND (invoice_no IS NULL OR invoice_no = '')`).n;

  return {
    invoices: invoices.n,
    gross: rupees(invoices.gross || 0),
    taxable: rupees(invoices.taxable || 0),
    cash_holding: rupees(holding),
    queue_pending: pending,
    delivered_unbilled: unbilled,
  };
}

export async function handle(store, req, res, url) {
  const send = (code, body) => {
    const s = JSON.stringify(body, null, 1);
    res.writeHead(code, { "content-type": "application/json; charset=utf-8" });
    res.end(s);
  };
  const body = async () => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    if (!chunks.length) return {};
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  };

  try {
    if (url.pathname === "/api/login" && req.method === "POST") {
      const { phone } = await body();
      const out = login(store, phone);
      if (!out) return send(401, { error: "no such user" });
      return send(200, out);
    }

    if (url.pathname === "/api/me" && req.method === "GET") {
      const u = requireUser(store, req);
      return send(200, { ...u, home: homeFor(u.role) });
    }

    if (url.pathname === "/api/dashboard" && req.method === "GET") {
      const u = requireRole(store, req, ["owner", "manager"]);
      return send(200, { for: u.role, ...dashboard(store, u) });
    }

    if (url.pathname === "/api/outlets" && req.method === "GET") {
      requireUser(store, req);
      return send(200, store.all(`
        SELECT o.id, o.name, o.district, r.gstin, r.id AS registration
        FROM outlets o JOIN gst_registrations r ON r.id = o.gst_registration_id
        ORDER BY o.id`));
    }

    if (url.pathname === "/api/invoices" && req.method === "GET") {
      requireUser(store, req);
      const outlet = url.searchParams.get("outlet");
      const rows = outlet
        ? store.all("SELECT * FROM invoices WHERE outlet_id = ? ORDER BY invoice_no", [outlet])
        : store.all("SELECT * FROM invoices ORDER BY invoice_no");
      return send(200, rows.map((r) => ({
        invoice_no: r.invoice_no, outlet: r.outlet_id, date: r.invoice_date,
        taxable: rupees(r.taxable_paise), cgst: rupees(r.cgst_paise),
        sgst: rupees(r.sgst_paise), total: rupees(r.total_paise), status: r.status,
      })));
    }

    const detail = url.pathname.match(/^\/api\/invoices\/([^/]+)$/);
    if (detail && req.method === "GET") {
      requireUser(store, req);
      const no = decodeURIComponent(detail[1]);
      const inv = store.get("SELECT * FROM invoices WHERE invoice_no = ?", [no]);
      if (!inv) return send(404, { error: "no such invoice" });
      const lines = store.all("SELECT * FROM invoice_lines WHERE invoice_no = ? ORDER BY sl_no", [no]);
      return send(200, {
        invoice_no: inv.invoice_no, outlet: inv.outlet_id, date: inv.invoice_date, status: inv.status,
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
      });
    }

    if (url.pathname === "/api/queue" && req.method === "GET") {
      requireRole(store, req, ["outlet_manager", "duty_manager", "manager", "owner"]);
      const rows = store.all(`
        SELECT q.ref, q.outlet_id, q.rep_user_id, q.customer_id, q.sku_id,
               c.name AS customer_name, c.phone AS customer_phone,
               s.description AS product, u.name AS rep_name,
               q.price_quoted_paise, q.status, q.created_at
        FROM sale_requests q
        LEFT JOIN customers c ON c.id = q.customer_id
        LEFT JOIN users u ON u.id = q.rep_user_id
        JOIN skus s ON s.id = q.sku_id
        WHERE q.status = 'pending' ORDER BY q.created_at`);
      return send(200, rows.map((r) => ({
        ref: r.ref, outlet: r.outlet_id, rep: r.rep_name || r.rep_user_id,
        customer: r.customer_name, phone: r.customer_phone, product: r.product,
        price_quoted: rupees(r.price_quoted_paise), status: r.status,
      })));
    }

    if (url.pathname === "/api/invoices" && req.method === "POST") {
      const u = requireRole(store, req, ["outlet_manager", "duty_manager", "manager", "owner"]);
      const payload = await body();
      const out = billSaleRequest(store, {
        saleRequestId: payload.sale_request_id,
        payments: payload.payments || [],
        billedBy: u.id,
        requestId: req.headers["idempotency-key"] || payload.request_id,
        discountBp: payload.discount_bp || 0,
      });
      return send(out.replay ? 200 : 201, out);
    }

    if (url.pathname === "/api/logout" && req.method === "POST") {
      const t = bearer(req);
      if (t) store.run("DELETE FROM sessions WHERE token = ?", [t]);
      return send(200, { ok: true });
    }

    return send(404, { error: `no route for ${req.method} ${url.pathname}` });
  } catch (err) {
    return send(err.status || 500, { error: err.message });
  }
}
