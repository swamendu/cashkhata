// Sync contract §2, once, for every write.
//
//   first time a request_id is seen  -> apply it, store the result
//   seen again, same body            -> return the stored result, apply nothing
//   seen again, different body       -> 409 request_id_reused
//
// The stored response is what a retry gets, so a bill sent twice is one bill and the
// console can print it either way.
import { createHash } from "node:crypto";

export class IdempotencyError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

/** Key order must not change the hash, or an equal body would look like a different one. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export const bodyHash = (body) => createHash("sha256").update(canonical(body)).digest("hex");

/** The key travels in a header or in the body; the header wins. */
export function requestIdOf(req, body) {
  const header = req.headers["idempotency-key"] || req.headers["x-request-id"];
  const key = (header || body?.request_id || "").toString().trim();
  return key || null;
}

/**
 * Run a write exactly once per request_id.
 * fn() owns its own transaction; this wrapper never opens one, because the domain
 * functions already do and neither driver nests transactions.
 */
export async function withIdempotency(store, { requestId, route, userId = null, body = {} }, fn) {
  if (!requestId) throw new IdempotencyError("a write must carry a request_id", 400);
  if (requestId.length > 200) throw new IdempotencyError("request_id is too long", 400);

  const hash = bodyHash(body);
  const seen = await store.get("SELECT * FROM request_log WHERE request_id = ?", [requestId]);
  if (seen) return replay(seen, hash);

  const out = await fn();
  const status = out.status ?? 200;
  const payload = out.body ?? out;

  try {
    await store.run(
      `INSERT INTO request_log (request_id,user_id,route,body_sha256,status,response,created_at)
       VALUES (?,?,?,?,?,?,?)`,
      [requestId, userId, route, hash, status, JSON.stringify(payload), new Date().toISOString()]);
  } catch (err) {
    // a concurrent retry won the insert; its answer is as good as ours
    const raced = await store.get("SELECT * FROM request_log WHERE request_id = ?", [requestId]);
    if (!raced) throw err;
    return replay(raced, hash);
  }

  return { replay: false, status, body: payload };
}

function replay(row, hash) {
  if (row.body_sha256 !== hash) {
    throw new IdempotencyError("request_id_reused", 409);
  }
  return {
    replay: true,
    status: 200,
    body: { ...JSON.parse(row.response), replay: true },
  };
}
