import { randomUUID } from "node:crypto";

/** Where each role lands. The gate for brick 2: no two roles share a home. */
export const HOME = {
  owner: "/home/owner",
  manager: "/home/manager",
  outlet_manager: "/home/counter",
  duty_manager: "/home/counter",
  stock_auditor: "/home/audit",
  data_entry: "/home/schemes",
  brand_rep: "/home/capture",
};

export function homeFor(role) {
  const h = HOME[role];
  if (!h) throw new Error(`no home for role: ${role}`);
  return h;
}

export async function login(store, phone) {
  const user = await store.get(
    "SELECT id, name, phone, role, brand_id FROM users WHERE phone = ? AND status = 'active'",
    [String(phone).trim()]);
  if (!user) return null;
  const token = randomUUID();
  const now = new Date();
  const expires = new Date(now.getTime() + 12 * 3600 * 1000);
  await store.run("INSERT INTO sessions (token,user_id,created_at,expires_at) VALUES (?,?,?,?)",
    [token, user.id, now.toISOString(), expires.toISOString()]);
  store.persist();
  return { token, user, home: homeFor(user.role) };
}

export async function sessionUser(store, token) {
  if (!token) return null;
  const row = await store.get(
    `SELECT u.id, u.name, u.phone, u.role, u.brand_id, s.expires_at
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token = ?`, [token]);
  if (!row) return null;
  if (new Date(row.expires_at) < new Date()) return null;
  return row;
}

export function bearer(req) {
  const h = req.headers.authorization || "";
  return h.startsWith("Bearer ") ? h.slice(7) : null;
}
