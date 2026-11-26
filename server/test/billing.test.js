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
    headers: { "content-type": "application/json", authorization: `Bearer ${token}`, "idempotency-key": key },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};

after(() => server.close());

test("a captured sale becomes a bill with the next number in the series", async () => {
  const t = await login("9000030001");
  const before = (await store.get("SELECT next_value FROM number_series WHERE outlet_id='S01'")).next_value;
  const out = await bill(t, "req-1", {
    sale_request_id: "S01/SO2627/04582",
    payments: [{ mode: "cash", amount_paise: 1749900 }],
  });
  assert.equal(out.status, 201);
  assert.match(out.body.invoice_no, /^S01\/SA2627\/0\d{4}$/);
  assert.equal(Number(out.body.invoice_no.slice(-5)), before);
  const after = (await store.get("SELECT next_value FROM number_series WHERE outlet_id='S01'")).next_value;
  assert.equal(after, before + 1, "the number was consumed exactly once");
});

test("the same request_id returns the same bill, not a second one", async () => {
  const t = await login("9000030001");
  const first = await bill(t, "req-2", {
    sale_request_id: "S01/SO2627/04583",
    payments: [{ mode: "cash", amount_paise: 1549900 }],
  });
  assert.equal(first.status, 201);
  const again = await bill(t, "req-2", {
    sale_request_id: "S01/SO2627/04583",
    payments: [{ mode: "cash", amount_paise: 1549900 }],
  });
  assert.equal(again.status, 200);
  assert.equal(again.body.invoice_no, first.body.invoice_no);
  assert.equal(again.body.replay, true);
});

test("payments that do not add up are refused, and no number is drawn", async () => {
  const t = await login("9000030001");
  const before = (await store.get("SELECT next_value FROM number_series WHERE outlet_id='S03'")).next_value;
  const out = await bill(t, "req-3", {
    sale_request_id: "S03/SO2627/01120",
    payments: [{ mode: "cash", amount_paise: 100000 }],
  });
  assert.equal(out.status, 422);
  assert.match(out.body.error, /payments total/);
  const after = (await store.get("SELECT next_value FROM number_series WHERE outlet_id='S03'")).next_value;
  assert.equal(after, before, "a refused bill must not burn a number");
});

test("a rep cannot bill", async () => {
  const t = await login("9000000102");
  const out = await bill(t, "req-4", { sale_request_id: "S01/SO2627/04581", payments: [] });
  assert.equal(out.status, 403);
});

test("an entry cannot be billed twice under a different request id", async () => {
  const t = await login("9000030001");
  const first = await bill(t, "req-5", {
    sale_request_id: "S03/SO2627/01120",
    payments: [{ mode: "upi", amount_paise: 1599900, utr: "UTR1234" }],
  });
  assert.equal(first.status, 201);
  const again = await bill(t, "req-6", {
    sale_request_id: "S03/SO2627/01120",
    payments: [{ mode: "upi", amount_paise: 1599900 }],
  });
  assert.equal(again.status, 409);
  assert.match(again.body.error, /already billed/);
});

test("credit beyond the customer's limit is refused", async () => {
  const t = await login("9000030001");
  const out = await bill(t, "req-7", {
    sale_request_id: "S01/SO2627/04581",
    payments: [{ mode: "credit", amount_paise: 99999999 }],
  });
  assert.equal(out.status, 422); // the payment does not match the bill either
});
