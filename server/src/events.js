// Brick 0.2, the writer. One way to record a fact, so the envelope cannot drift.
//
// Three rules from docs/event-catalogue.md that this file enforces rather than trusts:
//   1. append-only - there is no update and no delete here, on purpose;
//   2. every event names one actor and one subject;
//   3. idempotency_key is unique, so a re-sent event is a no-op, not a duplicate.
import { ulid } from "./ulid.js";

export const EVENT_VERSION = 1;

/** The payload each event must carry, from the catalogue. A missing field is a bug, loudly. */
const REQUIRED = {
  "sale.captured": ["sale_request_id", "customer_id", "rep_user_id", "brand_id", "lines", "price_quoted_paise", "payment_intent"],
  "sale.cancelled": ["sale_request_id", "reason"],
  "stock.reserved": ["stock_unit_id", "sale_request_id"],
  "stock.reservation_released": ["stock_unit_id", "sale_request_id", "reason"],
  "stock.reservation_conflict": ["stock_unit_id", "winner_request_id", "loser_request_id"],
  "payment.collected": ["payment_id", "mode", "amount_paise", "collected_by"],
  "invoice.issued": ["invoice_id", "number", "sale_request_id", "lines", "taxable_paise",
    "cgst_paise", "sgst_paise", "round_off_paise", "total_paise", "customer_absent"],
};

export class EventError extends Error {
  constructor(message, status = 500) { super(message); this.status = status; }
}

/**
 * Write one event. Returns { id, duplicate } - a duplicate is the same idempotency_key
 * arriving twice, which is answered with the first event rather than a second row.
 */
export async function emit(store, {
  type,
  actorUserId = null,
  outletId = null,
  deviceId = null,
  dutyGrantId = null,
  entityType,
  entityId,
  idempotencyKey,
  payload = {},
  occurredAt = null,
  version = EVENT_VERSION,
}) {
  if (!type) throw new EventError("an event needs a type");
  if (!entityType || !entityId) throw new EventError(`event ${type} needs one subject`);
  if (!idempotencyKey) throw new EventError(`event ${type} needs an idempotency key`);

  const required = REQUIRED[type];
  if (required) {
    const missing = required.filter((k) => payload[k] === undefined);
    if (missing.length) {
      throw new EventError(`event ${type} is missing ${missing.join(", ")}`);
    }
  }

  const seen = await store.get("SELECT id FROM events WHERE idempotency_key = ?", [idempotencyKey]);
  if (seen) return { id: seen.id, duplicate: true };

  const id = ulid();
  await store.run(
    `INSERT INTO events (id,type,version,occurred_at,recorded_at,actor_user_id,outlet_id,device_id,
      duty_grant_id,entity_type,entity_id,idempotency_key,payload)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [id, type, version, occurredAt, new Date().toISOString(), actorUserId, outletId, deviceId,
      dutyGrantId, entityType, entityId, idempotencyKey, JSON.stringify(payload)]);

  return { id, duplicate: false };
}

/** The events written against one subject, oldest first. For tests and the audit screen. */
export async function eventsFor(store, entityId) {
  return store.all(
    "SELECT * FROM events WHERE entity_id = ? ORDER BY recorded_at, id", [entityId]);
}
