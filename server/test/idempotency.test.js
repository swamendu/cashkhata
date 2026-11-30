// Sync contract §2 for every write, and brick 0.2 for what a bill records.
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

const bill = async (token, key, body) => {
  const res = await fetch(base + "/api/invoices", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      "idempotency-key": key,
      "x-device-id": "dev-counter",
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};

after(() => server.close());

let billedNo = null;

test("a bill carries a request_id, and the same key with a different body is a 409", async () => {
  const t = await login("9000030001");
  const first = await bill(t, "idem-1", {
    sale_request_id: "S01/SO2627/04582",
    payments: [{ mode: "cash", amount_paise: 1749900 }],
  });
  assert.equal(first.status, 201, JSON.stringify(first.body));
  billedNo = first.body.invoice_no;

  const reused = await bill(t, "idem-1", {
    sale_request_id: "S01/SO2627/04582",
    payments: [{ mode: "cash", amount_paise: 100 }],
  });
  assert.equal(reused.status, 409);
  assert.equal(reused.body.error, "request_id_reused");
});

test("a replay returns the stored answer, not a bare acknowledgement", async () => {
  const t = await login("9000030001");
  const again = await bill(t, "idem-1", {
    sale_request_id: "S01/SO2627/04582",
    payments: [{ mode: "cash", amount_paise: 1749900 }],
  });
  assert.equal(again.status, 200);
  assert.equal(again.body.replay, true);
  assert.equal(again.body.invoice_no, billedNo);
  assert.ok(again.body.totals, "the replay still carries the totals the console needs to print");
  assert.equal(again.body.totals.total_paise, 1749900);
});

test("a bill with no request_id at all is refused", async () => {
  const t = await login("9000030001");
  const res = await fetch(base + "/api/invoices", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${t}` },
    body: JSON.stringify({ sale_request_id: "S01/SO2627/04583", payments: [] }),
  });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /request_id/);
});

test("invoice.issued is written in the catalogue's shape, not a summary", async () => {
  const ev = await store.get("SELECT * FROM events WHERE type = 'invoice.issued' AND entity_id = ?", [billedNo]);
  assert.ok(ev, "the event exists");
  assert.equal(ev.actor_user_id, "U-301");
  assert.equal(ev.outlet_id, "S01");
  assert.equal(ev.idempotency_key, "idem-1:invoice.issued");
  const p = JSON.parse(ev.payload);
  for (const field of ["invoice_id", "number", "sale_request_id", "lines", "taxable_paise",
    "cgst_paise", "sgst_paise", "round_off_paise", "total_paise", "customer_absent"]) {
    assert.ok(field in p, `payload carries ${field}`);
  }
  assert.equal(p.number, billedNo);
  assert.equal(p.sale_request_id, "S01/SO2627/04582");
  assert.equal(p.total_paise, 1749900);
  assert.equal(p.taxable_paise + p.cgst_paise + p.sgst_paise + p.round_off_paise, p.total_paise,
    "the event's own numbers add up");
  assert.equal(p.lines.length, 1);
  assert.equal(p.lines[0].sku_id, "SKU-M35");
  assert.equal(typeof p.customer_absent, "boolean");
});

test("every payment the counter takes writes payment.collected", async () => {
  const t = await login("9000030001");
  const out = await bill(t, "idem-split", {
    sale_request_id: "S01/SO2627/04583",
    payments: [
      { mode: "cash", amount_paise: 1000000 },
      { mode: "upi", amount_paise: 549900, utr: "UTR123" },
    ],
  });
  assert.equal(out.status, 201, JSON.stringify(out.body));
  const evs = await store.all(
    "SELECT * FROM events WHERE type = 'payment.collected' AND entity_id = ? ORDER BY id", [out.body.invoice_no]);
  assert.equal(evs.length, 2);
  const modes = evs.map((e) => JSON.parse(e.payload).mode).sort();
  assert.deepEqual(modes, ["cash", "upi"]);
  const upi = evs.map((e) => JSON.parse(e.payload)).find((p) => p.mode === "upi");
  assert.equal(upi.utr, "UTR123");
  assert.equal(upi.collected_by, "U-301");
  assert.equal(upi.invoice_id, out.body.invoice_no);
});

test("money the rep already took is adopted without a second payment event", async () => {
  const t = await login("9000030001");
  // S03/SO2627/01120 was paid 15,999 by UPI at capture: PAY-SR01120
  const out = await bill(t, "idem-prepaid", { sale_request_id: "S03/SO2627/01120", payments: [] });
  assert.equal(out.status, 201, JSON.stringify(out.body));
  const evs = await store.all(
    "SELECT * FROM events WHERE type = 'payment.collected' AND entity_id = ?", [out.body.invoice_no]);
  assert.equal(evs.length, 0, "the capture's payment event stays the capture's event");
});

test("an event's idempotency key is unique, so a re-sent event is a no-op", async () => {
  const { emit } = await import("../src/events.js");
  const first = await emit(store, {
    type: "sale.cancelled", actorUserId: "U-001", outletId: "S01",
    entityType: "sale_request", entityId: "S01/SO2627/09999",
    idempotencyKey: "dup-key-1", payload: { sale_request_id: "S01/SO2627/09999", reason: "test" },
  });
  const second = await emit(store, {
    type: "sale.cancelled", actorUserId: "U-001", outletId: "S01",
    entityType: "sale_request", entityId: "S01/SO2627/09999",
    idempotencyKey: "dup-key-1", payload: { sale_request_id: "S01/SO2627/09999", reason: "test" },
  });
  assert.equal(first.duplicate, false);
  assert.equal(second.duplicate, true);
  assert.equal(second.id, first.id);
  const n = await store.get("SELECT COUNT(*) AS c FROM events WHERE idempotency_key = 'dup-key-1'");
  assert.equal(n.c, 1);
});

test("an event missing a payload field the catalogue requires is refused", async () => {
  const { emit } = await import("../src/events.js");
  await assert.rejects(
    () => emit(store, {
      type: "invoice.issued", entityType: "invoice", entityId: "X", idempotencyKey: "bad-1",
      payload: { invoice_id: "X" },
    }),
    /missing/,
  );
});

test("events are append-only: nothing here updates or deletes one", async () => {
  const before = await store.get("SELECT COUNT(*) AS c FROM events");
  assert.ok(before.c > 0);
  const cols = Object.keys(await store.get("SELECT * FROM events LIMIT 1"));
  assert.ok(cols.includes("recorded_at") && cols.includes("idempotency_key"));
  // the writer exposes no update and no delete
  const events = await import("../src/events.js");
  assert.deepEqual(Object.keys(events).sort(), ["EVENT_VERSION", "EventError", "emit", "eventsFor"]);
});
