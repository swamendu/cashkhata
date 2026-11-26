// Runs against a seeded database. CI does `npm run seed` first.
import test, { after } from "node:test";
import assert from "node:assert/strict";

process.env.NODE_ENV = "test";
import { setupTestDb } from "./helpers.js";
const { server, VERSION } = await setupTestDb();
const port = await new Promise((r) => server.listen(0, () => r(server.address().port)));
const base = `http://127.0.0.1:${port}`;

// these endpoints now require a session, so the suite signs in as the owner first
const login = await (await fetch(base + "/api/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ phone: "9000000001" }),
})).json();
const auth = { authorization: `Bearer ${login.token}` };

const get = async (p) => {
  const res = await fetch(base + p, { headers: auth });
  return { status: res.status, body: await res.json() };
};

after(() => server.close());

test("health reports the build", async () => {
  const { status, body } = await get("/health");
  assert.equal(status, 200);
  assert.equal(body.status, "ok");
  assert.equal(body.version, VERSION);
});

test("all eleven outlets, with their registration", async () => {
  const { body } = await get("/api/outlets");
  assert.equal(body.length, 11);
  assert.equal(new Set(body.map((o) => o.registration)).size, 4);
  assert.ok(body.every((o) => o.gstin));
});

test("thirty issued invoices and one cancelled, totalling 5,92,506.46", async () => {
  const { body } = await get("/api/invoices");
  assert.equal(body.length, 31);
  assert.equal(body.filter((i) => i.status === "issued").length, 30);
  const total = body.reduce((a, i) => a + Math.round(Number(i.total) * 100), 0);
  assert.equal(total, 59250646);
});

test("one invoice reads back with its lines and totals that add up", async () => {
  const { body } = await get("/api/invoices/" + encodeURIComponent("S01/SA2627/05630"));
  assert.equal(body.status, "issued");
  assert.equal(body.lines[0].qty, 45);
  assert.equal(body.lines[0].amount, "40500.00");
  const t = body.totals;
  const p = (s) => Math.round(Number(s) * 100);
  assert.equal(p(t.taxable) + p(t.cgst) + p(t.sgst) + p(t.round_off), p(t.total));
});

test("the queue shows only what is still pending", async () => {
  const { body } = await get("/api/queue");
  assert.equal(body.length, 4);
  assert.ok(body.every((q) => q.status === "pending"));
});

test("an unknown invoice is a 404, not an empty invoice", async () => {
  const { status } = await get("/api/invoices/NOPE");
  assert.equal(status, 404);
});
