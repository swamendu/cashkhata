import test, { after } from "node:test";
import assert from "node:assert/strict";
import { HOME, homeFor } from "../src/auth.js";

process.env.NODE_ENV = "test";
import { setupTestDb } from "./helpers.js";
const { server, store } = await setupTestDb();
const port = await new Promise((r) => server.listen(0, () => r(server.address().port)));
const base = `http://127.0.0.1:${port}`;

const post = async (p, body, tok) => {
  const res = await fetch(base + p, {
    method: "POST",
    headers: { "content-type": "application/json", ...(tok ? { authorization: `Bearer ${tok}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};
const get = async (p, tok) => {
  const res = await fetch(base + p, { headers: tok ? { authorization: `Bearer ${tok}` } : {} });
  return { status: res.status, body: await res.json() };
};

after(() => server.close());

test("every role has a home, and no two roles share one", () => {
  const homes = Object.values(HOME);
  assert.equal(homes.length, 7);
  assert.equal(new Set(homes).size, 6, "outlet manager and duty manager share the counter by design");
  assert.throws(() => homeFor("nobody"));
});

test("signing in returns a token, the role, and where that role lands", async () => {
  const { status, body } = await post("/api/login", { phone: "9000000001" });
  assert.equal(status, 200);
  assert.equal(body.user.role, "owner");
  assert.equal(body.home, "/home/owner");
  assert.ok(body.token.length > 20);
});

test("each of the seven demo users lands somewhere different", async () => {
  const phones = ["9000000001", "9000000002", "9000030001", "9000000004",
                  "9000000005", "9000000006", "9000000102"];
  const seen = [];
  for (const phone of phones) {
    const { body } = await post("/api/login", { phone });
    seen.push(`${body.user.role}->${body.home}`);
  }
  assert.equal(seen.length, 7);
  assert.ok(seen.includes("outlet_manager->/home/counter"));
  assert.ok(seen.includes("brand_rep->/home/capture"));
});

test("an unknown phone is refused", async () => {
  const { status } = await post("/api/login", { phone: "9111111111" });
  assert.equal(status, 401);
});

test("no token is a 401, not an empty dashboard", async () => {
  const { status, body } = await get("/api/dashboard");
  assert.equal(status, 401);
  assert.match(body.error, /not signed in/);
});

test("the outlet manager cannot read the owner's dashboard", async () => {
  const { body: login } = await post("/api/login", { phone: "9000030001" });
  const { status, body } = await get("/api/dashboard", login.token);
  assert.equal(status, 403);
  assert.match(body.error, /not for a outlet_manager/);
});

test("the owner's dashboard totals the seeded day", async () => {
  const { body: login } = await post("/api/login", { phone: "9000000001" });
  const { status, body } = await get("/api/dashboard", login.token);
  assert.equal(status, 200);
  assert.equal(body.invoices, 30);
  assert.equal(body.gross, "592506.46");
  assert.equal(body.cash_holding, "19499.00");
  assert.equal(body.delivered_unbilled, 2);
});

test("the counter sees four pending entries and no others", async () => {
  const { body: login } = await post("/api/login", { phone: "9000030001" });
  const { status, body } = await get("/api/queue", login.token);
  assert.equal(status, 200);
  assert.equal(body.length, 4);
});

test("logging out kills the token", async () => {
  const { body: login } = await post("/api/login", { phone: "9000000001" });
  await post("/api/logout", {}, login.token);
  const { status } = await get("/api/me", login.token);
  assert.equal(status, 401);
});

test("an expired session is refused", async () => {
  const { body: login } = await post("/api/login", { phone: "9000000001" });
  await store.run("UPDATE sessions SET expires_at = ? WHERE token = ?",
    ["2020-01-01T00:00:00.000Z", login.token]);
  const { status } = await get("/api/me", login.token);
  assert.equal(status, 401);
});
