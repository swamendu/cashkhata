// Capture: the rep's write. One queue entry, one held unit, the catalogue's events.
import test, { after } from "node:test";
import assert from "node:assert/strict";

process.env.NODE_ENV = "test";
import { setupTestDb } from "./helpers.js";
const { server, store } = await setupTestDb();
const port = await new Promise((r) => server.listen(0, () => r(server.address().port)));
const base = `http://127.0.0.1:${port}`;

const login = async (phone) => (await (await fetch(base + "/api/login", {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ phone }),
})).json()).token;

const capture = async (token, key, body) => {
  const res = await fetch(base + "/api/sale-requests", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      "idempotency-key": key,
      "x-device-id": "dev-test",
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};

const cancel = async (token, key, ref, reason) => {
  const res = await fetch(`${base}/api/sale-requests/${encodeURIComponent(ref)}/cancel`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}`, "idempotency-key": key },
    body: JSON.stringify({ reason }),
  });
  return { status: res.status, body: await res.json() };
};

after(() => server.close());

const UNIT = "356789000000086"; // SKU-F56 in stock at S01, not already held by the seeded day
const ORDER = {
  outlet_id: "S01",
  sku_id: "SKU-F56",
  price_quoted_paise: 1949900,
  payment_intent: "CASH",
  customer: { phone: "9812345670", name: "Test Buyer" },
  stock_unit_id: UNIT,
};

let firstRef = null;

test("a capture creates the entry, holds the unit, and writes both events", async () => {
  const t = await login("9000000102"); // Rep S. Mishra, brand BR-SAM
  const out = await capture(t, "cap-1", ORDER);
  assert.equal(out.status, 201, JSON.stringify(out.body));
  assert.match(out.body.sale_request.ref, /^S01\/SO2627\/\d{5}$/);
  assert.equal(out.body.sale_request.status, "pending");
  assert.equal(out.body.sale_request.stock_unit_id, UNIT);
  assert.equal(out.body.sale_request.rep_user_id, "U-102");
  firstRef = out.body.sale_request.ref;

  const unit = await store.get("SELECT state, reserved_by FROM stock_units WHERE serial = ?", [UNIT]);
  assert.equal(unit.state, "reserved");
  assert.equal(unit.reserved_by, firstRef, "the hold names the entry that owns it");

  const events = await store.all("SELECT * FROM events WHERE entity_id = ? ORDER BY recorded_at, id", [firstRef]);
  const captured = events.find((e) => e.type === "sale.captured");
  assert.ok(captured, "sale.captured was written");
  const payload = JSON.parse(captured.payload);
  assert.equal(payload.sale_request_id, firstRef);
  assert.equal(payload.price_quoted_paise, 1949900);
  assert.equal(payload.brand_id, "BR-SAM");
  assert.equal(payload.lines[0].serial, UNIT);
  assert.equal(captured.actor_user_id, "U-102");
  assert.equal(captured.outlet_id, "S01");

  const reserved = await store.get("SELECT * FROM events WHERE entity_id = ? AND type = 'stock.reserved'", [UNIT]);
  assert.ok(reserved, "stock.reserved was written");
  assert.equal(JSON.parse(reserved.payload).sale_request_id, firstRef);
});

test("the same request_id returns the same entry and reserves nothing twice", async () => {
  const t = await login("9000000102");
  const again = await capture(t, "cap-1", ORDER);
  assert.equal(again.status, 200);
  assert.equal(again.body.replay, true);
  assert.equal(again.body.sale_request.ref, firstRef);

  const rows = await store.all("SELECT ref FROM sale_requests WHERE request_id = ?", ["cap-1"]);
  assert.equal(rows.length, 1, "one request id, one queue entry");
});

test("the same request_id with a different body is a 409, not a replay", async () => {
  const t = await login("9000000102");
  const out = await capture(t, "cap-1", { ...ORDER, price_quoted_paise: 100000 });
  assert.equal(out.status, 409);
  assert.equal(out.body.error, "request_id_reused");
});

test("a write with no request_id is refused", async () => {
  const t = await login("9000000102");
  const res = await fetch(base + "/api/sale-requests", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${t}` },
    body: JSON.stringify({ ...ORDER, stock_unit_id: "356789000000086" }),
  });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /request_id/);
});

test("a rep cannot capture another brand's product", async () => {
  const t = await login("9000000102"); // BR-SAM
  const out = await capture(t, "cap-brand", { ...ORDER, sku_id: "SKU-T3X", stock_unit_id: null });
  assert.equal(out.status, 403);
  assert.match(out.body.error, /not your brand/);
});

test("a capture at an outlet with none of that product is a 409", async () => {
  const t = await login("9000000102");
  const out = await capture(t, "cap-nostock", { ...ORDER, outlet_id: "S02", stock_unit_id: null });
  assert.equal(out.status, 409);
  assert.match(out.body.error, /no stock/);
});

test("two reps, one IMEI: the second is told who holds it, and the conflict is recorded", async () => {
  // a second rep of the same brand, so the race is a real one
  await store.run(`INSERT INTO users (id,name,phone,role,brand_id) VALUES (?,?,?,?,?)`,
    ["U-199", "Rep Two", "9000000199", "brand_rep", "BR-SAM"]);
  const t = await login("9000000199");

  const out = await capture(t, "cap-race", { ...ORDER, stock_unit_id: UNIT });
  assert.equal(out.status, 409);
  assert.match(out.body.error, new RegExp(firstRef.replace(/\//g, "\\/")), "the loser is told which entry holds it");

  const conflict = await store.get(
    "SELECT * FROM events WHERE type = 'stock.reservation_conflict' AND entity_id = ?", [UNIT]);
  assert.ok(conflict, "stock.reservation_conflict was written");
  const payload = JSON.parse(conflict.payload);
  assert.equal(payload.winner_request_id, firstRef);
  assert.equal(payload.loser_request_id, "cap-race");

  const unit = await store.get("SELECT reserved_by FROM stock_units WHERE serial = ?", [UNIT]);
  assert.equal(unit.reserved_by, firstRef, "the first capture still holds it");
});

test("cancelling releases the unit and writes its own events", async () => {
  const t = await login("9000000102");
  const out = await cancel(t, "cap-cancel", firstRef, "customer walked");
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.equal(out.body.sale_request.status, "cancelled");

  const unit = await store.get("SELECT state, reserved_by FROM stock_units WHERE serial = ?", [UNIT]);
  assert.equal(unit.state, "in_stock", "the unit is back on the shelf");
  assert.equal(unit.reserved_by, null);

  const released = await store.get(
    "SELECT * FROM events WHERE type = 'stock.reservation_released' AND entity_id = ?", [UNIT]);
  assert.ok(released);
  assert.equal(JSON.parse(released.payload).reason, "customer walked");
  const cancelled = await store.get("SELECT * FROM events WHERE type = 'sale.cancelled' AND entity_id = ?", [firstRef]);
  assert.ok(cancelled);
});

test("the released unit can be captured again", async () => {
  const t = await login("9000000102");
  const out = await capture(t, "cap-again", ORDER);
  assert.equal(out.status, 201, JSON.stringify(out.body));
  assert.notEqual(out.body.sale_request.ref, firstRef);
});

test("a billed entry cannot be cancelled", async () => {
  const t = await login("9000000102");
  // a different product, because the F56 units are spoken for by now
  const cap = await capture(t, "cap-tobill", {
    ...ORDER, sku_id: "SKU-M35", price_quoted_paise: 1749900, stock_unit_id: null,
  });
  assert.equal(cap.status, 201, JSON.stringify(cap.body));
  const ref = cap.body.sale_request.ref;

  const counter = await login("9000030001");
  const bill = await fetch(base + "/api/invoices", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${counter}`, "idempotency-key": "bill-1" },
    body: JSON.stringify({ sale_request_id: ref, payments: [{ mode: "cash", amount_paise: 1749900 }] }),
  });
  assert.equal(bill.status, 201, JSON.stringify(await bill.clone().json()));

  const out = await cancel(counter, "cap-cancel-billed", ref, "too late");
  assert.equal(out.status, 409);
  assert.match(out.body.error, /billed/);
});

test("a rep cannot cancel someone else's capture", async () => {
  const t = await login("9000000199"); // the second rep, not the owner of anything pending
  const other = await store.get("SELECT ref FROM sale_requests WHERE rep_user_id = 'U-102' AND status = 'pending'");
  if (!other) return; // nothing pending to test against
  const out = await cancel(t, "cap-cancel-other", other.ref, "not mine");
  assert.equal(out.status, 403);
});
