// The HTTP surface. Read paths for brick 2; billing arrives in brick 4.
import { login, sessionUser, bearer, homeFor } from "./auth.js";
import { rupees } from "./money.js";
import { billSaleRequest, BillingError } from "./billing.js";
import { captureSale, cancelSale, CaptureError } from "./capture.js";
import { withIdempotency, requestIdOf } from "./idempotency.js";

const requireUser = async (store, req) => {
  const u = await sessionUser(store, bearer(req));
  if (!u) {
    const err = new Error("not signed in");
    err.status = 401;
    throw err;
  }
  return u;
};

const requireRole = async (store, req, roles) => {
  const u = await requireUser(store, req);
  if (!roles.includes(u.role)) {
    const err = new Error(`this screen is not for a ${u.role}`);
    err.status = 403;
    throw err;
  }
  return u;
};

export async function dashboard(store, user) {
  const inv = await store.get(
    `SELECT COUNT(*) AS n, SUM(total_paise) AS gross, SUM(taxable_paise) AS taxable
     FROM invoices WHERE status = 'issued'`);

  const held = await store.get(
    `SELECT COALESCE(SUM(declared_paise - received_paise),0) AS held
     FROM cash_handovers WHERE state = 'holding'`);

  const pending = await store.get(
    "SELECT COUNT(*) AS n FROM sale_requests WHERE status = 'pending'");

  // a bulk line carries one serial label for many units, so the link is the invoice number
  const unbilled = await store.get(
    `SELECT COUNT(*) AS n FROM stock_units
     WHERE state = 'sold' AND (invoice_no IS NULL OR invoice_no = '')`);

  return {
    invoices: inv.n || 0,
    gross: rupees(inv.gross || 0),
    taxable: rupees(inv.taxable || 0),
    cash_holding: rupees(held.held || 0),
    queue_pending: pending.n || 0,
    delivered_unbilled: unbilled.n || 0,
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
      const out = await login(store, phone);
      if (!out) return send(401, { error: "no such user" });
      return send(200, out);
    }

    if (url.pathname === "/api/me" && req.method === "GET") {
      const u = await requireUser(store, req);
      return send(200, { ...u, home: homeFor(u.role) });
    }

    if (url.pathname === "/api/dashboard" && req.method === "GET") {
      const u = await requireRole(store, req, ["owner", "manager"]);
      return send(200, { for: u.role, ...(await dashboard(store, u)) });
    }

    if (url.pathname === "/api/outlets" && req.method === "GET") {
      await requireUser(store, req);
      return send(200, await store.all(`
        SELECT o.id, o.name, o.district, r.gstin, r.id AS registration
        FROM outlets o JOIN gst_registrations r ON r.id = o.gst_registration_id
        ORDER BY o.id`));
    }

    if (url.pathname === "/api/invoices" && req.method === "GET") {
      await requireUser(store, req);
      const outlet = url.searchParams.get("outlet");
      const rows = outlet
        ? await store.all("SELECT * FROM invoices WHERE outlet_id = ? ORDER BY invoice_no", [outlet])
        : await store.all("SELECT * FROM invoices ORDER BY invoice_no");
      return send(200, rows.map((r) => ({
        invoice_no: r.invoice_no, outlet: r.outlet_id, date: r.invoice_date,
        taxable: rupees(r.taxable_paise), cgst: rupees(r.cgst_paise),
        sgst: rupees(r.sgst_paise), total: rupees(r.total_paise), status: r.status,
      })));
    }

    const detail = url.pathname.match(/^\/api\/invoices\/([^/]+)$/);
    if (detail && req.method === "GET") {
      await requireUser(store, req);
      const no = decodeURIComponent(detail[1]);
      const inv = await store.get("SELECT * FROM invoices WHERE invoice_no = ?", [no]);
      if (!inv) return send(404, { error: "no such invoice" });
      const lines = await store.all("SELECT * FROM invoice_lines WHERE invoice_no = ? ORDER BY sl_no", [no]);
      const outlet = await store.get(`
        SELECT o.id, o.name, o.district, o.pincode, o.bank_account_name, o.bank_account_no,
               o.bank_ifsc, r.legal_name, r.gstin, r.state_code, r.pan
        FROM outlets o JOIN gst_registrations r ON r.id = o.gst_registration_id
        WHERE o.id = ?`, [inv.outlet_id]);
      const customer = inv.customer_id
        ? await store.get("SELECT name, phone, address, pincode, state_code FROM customers WHERE id = ?", [inv.customer_id])
        : null;
      return send(200, {
        invoice_no: inv.invoice_no, outlet: inv.outlet_id, date: inv.invoice_date, status: inv.status,
        place_of_supply: inv.place_of_supply_state_code, del_note: inv.sale_request_id || "",
        seller: outlet ? {
          name: outlet.legal_name || outlet.name, counter: outlet.name,
          address: [outlet.district, outlet.pincode].filter(Boolean).join(" - "),
          gstin: outlet.gstin, pan: outlet.pan || "", state_code: String(outlet.state_code),
          bank: outlet.bank_account_name
            ? `${outlet.bank_account_name} · A/c ${outlet.bank_account_no} · IFSC ${outlet.bank_ifsc}`
            : "",
        } : null,
        buyer: customer ? { name: customer.name, phone: customer.phone,
          address: [customer.address, customer.pincode].filter(Boolean).join(" - "),
          state_code: customer.state_code } : null,
        totals: {
          taxable: rupees(inv.taxable_paise), cgst: rupees(inv.cgst_paise),
          sgst: rupees(inv.sgst_paise), round_off: rupees(inv.round_off_paise),
          total: rupees(inv.total_paise),
        },
        payments: (await store.all(
          "SELECT mode, amount_paise FROM payments WHERE invoice_no = ? ORDER BY id", [no]))
          .map((p) => ({ mode: p.mode, amount: rupees(p.amount_paise) })),
        rep: inv.sale_request_id
          ? (await store.get(`SELECT u.name FROM sale_requests q JOIN users u ON u.id = q.rep_user_id
                              WHERE q.id = ?`, [inv.sale_request_id]))?.name || ""
          : "",
        lines: lines.map((l) => ({
          sl: l.sl_no, sku: l.sku_id, description: l.description, hsn: l.hsn, qty: l.qty,
          rate: rupees(l.rate_incl_tax_paise), taxable: rupees(l.taxable_paise),
          discount: rupees(l.discount_paise),
          discount_pct: l.discount_bp ? (l.discount_bp / 100).toFixed(2).replace(/\.00$/, "") : "",
          gst_pct: (l.gst_bp / 100).toFixed(0),
          cgst: rupees(l.cgst_paise), sgst: rupees(l.sgst_paise), amount: rupees(l.amount_paise),
          serial: l.serial,
        })),
      });
    }

    if (url.pathname === "/api/queue" && req.method === "GET") {
      requireRole(store, req, ["outlet_manager", "duty_manager", "manager", "owner"]);
      const rows = await store.all(`
        SELECT q.ref, q.outlet_id, q.rep_user_id, q.customer_id, q.sku_id,
               c.name AS customer_name, c.phone AS customer_phone,
               s.description AS product, u.name AS rep_name,
               COALESCE((SELECT SUM(p.amount_paise) FROM payments p
                         WHERE p.sale_request_id = q.id), 0) AS paid_paise,
               q.price_quoted_paise, q.status, q.created_at
        FROM sale_requests q
        LEFT JOIN customers c ON c.id = q.customer_id
        LEFT JOIN users u ON u.id = q.rep_user_id
        JOIN skus s ON s.id = q.sku_id
        WHERE q.status = 'pending' ORDER BY q.created_at`);
      return send(200, rows.map((r) => ({
        ref: r.ref, outlet: r.outlet_id, rep: r.rep_name || r.rep_user_id,
        customer: r.customer_name, phone: r.customer_phone, product: r.product,
        price_quoted: rupees(r.price_quoted_paise),
        paid: rupees(r.paid_paise || 0), status: r.status,
      })));
    }

    if (url.pathname === "/api/sale-requests" && req.method === "POST") {
      const u = await requireRole(store, req, ["brand_rep", "owner", "manager", "outlet_manager", "duty_manager"]);
      const payload = await body();
      const requestId = requestIdOf(req, payload);
      const out = await withIdempotency(store, {
        requestId, route: "POST /api/sale-requests", userId: u.id, body: payload,
      }, async () => {
        const result = await captureSale(store, {
          outletId: payload.outlet_id,
          repUser: u,
          skuId: payload.sku_id,
          priceQuotedPaise: Number(payload.price_quoted_paise),
          paymentIntent: payload.payment_intent || null,
          customer: payload.customer || null,
          stockUnitId: payload.stock_unit_id || null,
          payments: payload.payments || [],
          requestId,
          occurredAt: payload.occurred_at || null,
          deviceId: req.headers["x-device-id"] || null,
        });
        return { status: result.replay ? 200 : 201, body: result };
      });
      return send(out.status, out.body);
    }

    const cancelRoute = url.pathname.match(/^\/api\/sale-requests\/(.+)\/cancel$/);
    if (cancelRoute && req.method === "POST") {
      const u = await requireRole(store, req, ["brand_rep", "owner", "manager", "outlet_manager", "duty_manager"]);
      const payload = await body();
      const requestId = requestIdOf(req, payload);
      const ref = decodeURIComponent(cancelRoute[1]);
      const out = await withIdempotency(store, {
        requestId, route: `POST /api/sale-requests/${ref}/cancel`, userId: u.id, body: payload,
      }, async () => {
        const result = await cancelSale(store, {
          ref,
          reason: payload.reason || "cancelled at the counter",
          actor: u,
          requestId,
          occurredAt: payload.occurred_at || null,
          deviceId: req.headers["x-device-id"] || null,
        });
        return { status: 200, body: result };
      });
      return send(out.status, out.body);
    }

    if (url.pathname === "/api/invoices" && req.method === "POST") {
      const u = await requireRole(store, req, ["outlet_manager", "duty_manager", "manager", "owner"]);
      const payload = await body();
      const requestId = requestIdOf(req, payload);
      const out = await withIdempotency(store, {
        requestId, route: "POST /api/invoices", userId: u.id, body: payload,
      }, async () => {
        const bill = await billSaleRequest(store, {
          saleRequestId: payload.sale_request_id,
          payments: payload.payments || [],
          billedBy: u.id,
          requestId,
          discountBp: payload.discount_bp || 0,
          occurredAt: payload.occurred_at || null,
          deviceId: req.headers["x-device-id"] || null,
        });
        return { status: bill.replay ? 200 : 201, body: bill };
      });
      return send(out.status, out.body);
    }

    if (url.pathname === "/api/logout" && req.method === "POST") {
      const t = bearer(req);
      if (t) await store.run("DELETE FROM sessions WHERE token = ?", [t]);
      return send(200, { ok: true });
    }

    return send(404, { error: `no route for ${req.method} ${url.pathname}` });
  } catch (err) {
    return send(err.status || 500, { error: err.message });
  }
}
