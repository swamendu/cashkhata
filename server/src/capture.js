// The rep's write: a captured sale becomes a queue entry and holds one unit.
// Contract §3 (one round trip, one transaction) and §7 (two reps, one IMEI).
import { ulid } from "./ulid.js";
import { emit } from "./events.js";

export class CaptureError extends Error {
  constructor(message, status = 422) { super(message); this.status = status; }
}

const PAYMENT_MODES = new Set(["cash", "card", "upi", "cheque", "finance", "credit_note", "adjustment", "credit"]);
const FISCAL_YEAR = "2627";

/** The counter's own number for a queue entry: S01/SO2627/04583. Never drawn by a phone. */
async function nextRef(store, outletId) {
  const series = await store.get(
    "SELECT * FROM number_series WHERE outlet_id = ? AND doc_type = 'order' AND fiscal_year = ?",
    [outletId, FISCAL_YEAR]);

  if (!series) {
    // first capture at this outlet: continue after whatever the seeded day already used
    const refs = await store.all("SELECT ref FROM sale_requests WHERE outlet_id = ?", [outletId]);
    let highest = 0;
    for (const r of refs) {
      const tail = Number(String(r.ref).split("/").pop());
      if (Number.isFinite(tail) && tail > highest) highest = tail;
    }
    await store.run(
      `INSERT INTO number_series (outlet_id,doc_type,fiscal_year,prefix,next_value,padding)
       VALUES (?,?,?,?,?,?)`,
      [outletId, "order", FISCAL_YEAR, `${outletId}/SO${FISCAL_YEAR}/`, highest + 1, 5]);
    return nextRef(store, outletId);
  }

  await store.run(
    "UPDATE number_series SET next_value = ? WHERE outlet_id = ? AND doc_type = 'order' AND fiscal_year = ?",
    [series.next_value + 1, outletId, FISCAL_YEAR]);
  return series.prefix + String(series.next_value).padStart(series.padding, "0");
}

async function customerFor(store, { phone, name, stateCode }) {
  const clean = String(phone ?? "").trim();
  if (!/^\d{10}$/.test(clean)) throw new CaptureError("customer.phone must be 10 digits", 422);
  const found = await store.get("SELECT * FROM customers WHERE phone = ? ORDER BY id LIMIT 1", [clean]);
  if (found) return found;
  const id = `C-${ulid().slice(-10)}`;
  await store.run(
    `INSERT INTO customers (id,name,phone,state_code,credit_allowed,credit_limit_paise,credit_terms_days)
     VALUES (?,?,?,?,?,?,?)`,
    [id, (name || "Walk-in").toString().trim().slice(0, 120), clean, stateCode || "21", 0, 0, 0]);
  return store.get("SELECT * FROM customers WHERE id = ?", [id]);
}

function shape(row) {
  return {
    ref: row.ref,
    outlet: row.outlet_id,
    sku_id: row.sku_id,
    customer_id: row.customer_id,
    rep_user_id: row.rep_user_id,
    price_quoted_paise: row.price_quoted_paise,
    payment_intent: row.payment_intent,
    status: row.status,
    stock_unit_id: row.stock_unit_id,
    created_at: row.created_at,
  };
}

/**
 * Create a queue entry.
 *
 * stockUnitId is optional: give it and that unit is held, leave it out and the first
 * free unit of the SKU at the outlet is held instead. Either way the hold is written
 * with a conditional UPDATE, so two reps racing for one IMEI produce one winner and
 * one stock.reservation_conflict - never two holds.
 */
export async function captureSale(store, {
  outletId,
  repUser,
  skuId,
  priceQuotedPaise,
  paymentIntent = null,
  customer = null,
  stockUnitId = null,
  payments = [],
  requestId,
  occurredAt = null,
  deviceId = null,
}) {
  // the request log is the fast answer; this is the durable one
  const prior = await store.get("SELECT * FROM sale_requests WHERE request_id = ?", [requestId]);
  if (prior) return { sale_request: shape(prior), replay: true };

  if (!Number.isInteger(priceQuotedPaise) || priceQuotedPaise <= 0) {
    throw new CaptureError("price_quoted_paise must be a positive integer", 422);
  }
  const outlet = await store.get("SELECT * FROM outlets WHERE id = ?", [outletId]);
  if (!outlet) throw new CaptureError("no such outlet", 404);

  const sku = await store.get("SELECT * FROM skus WHERE id = ?", [skuId]);
  if (!sku) throw new CaptureError("no such product", 404);
  if (repUser.brand_id && sku.brand_id !== repUser.brand_id) {
    throw new CaptureError("this product is not your brand", 403);
  }

  let taken = 0;
  for (const p of payments) {
    if (!PAYMENT_MODES.has(p.mode)) throw new CaptureError(`unknown payment mode ${p.mode}`, 422);
    if (!Number.isInteger(p.amount_paise) || p.amount_paise <= 0) {
      throw new CaptureError("a payment must be a positive integer in paise", 422);
    }
    taken += p.amount_paise;
  }
  if (taken > priceQuotedPaise) throw new CaptureError("money taken exceeds the quoted price", 422);

  const cust = customer ? await customerFor(store, customer) : null;

  // §7: refuse early, and tell the loser who has it
  if (stockUnitId) {
    const unit = await store.get("SELECT * FROM stock_units WHERE serial = ?", [stockUnitId]);
    if (!unit) throw new CaptureError("no such unit", 404);
    if (unit.sku_id !== skuId) throw new CaptureError("that unit is a different product", 422);
    if (unit.outlet_id !== outletId) throw new CaptureError("that unit is at another outlet", 409);
    if (unit.state === "sold") throw new CaptureError("that unit is already sold", 409);
    if (unit.state !== "in_stock") {
      const winner = await store.get(
        `SELECT ref FROM sale_requests WHERE stock_unit_id = ? AND status = 'pending'
         ORDER BY created_at LIMIT 1`, [stockUnitId]);
      await emitConflict(store, {
        stockUnitId, winnerRef: winner?.ref || null, loserRequestId: requestId,
        actorUserId: repUser.id, outletId, deviceId,
      });
      throw new CaptureError(
        `that unit is held by ${winner ? winner.ref : "another queue entry"}`, 409);
    }
  }

  return store.transaction(async () => {
    const ref = await nextRef(store, outletId);

    let unitSerial = stockUnitId;
    if (!unitSerial) {
      const free = await store.get(
        `SELECT serial FROM stock_units WHERE sku_id = ? AND outlet_id = ? AND state = 'in_stock'
         ORDER BY serial LIMIT 1`, [skuId, outletId]);
      if (!free) throw new CaptureError("no stock of this product at the outlet", 409);
      unitSerial = free.serial;
    }

    // conditional hold: whoever sets reserved_by wins, and the loser can see why
    await store.run(
      "UPDATE stock_units SET state = 'reserved', reserved_by = ? WHERE serial = ? AND state = 'in_stock'",
      [ref, unitSerial]);
    const held = await store.get("SELECT state, reserved_by FROM stock_units WHERE serial = ?", [unitSerial]);
    if (!held || held.state !== "reserved" || held.reserved_by !== ref) {
      throw new CaptureError("that unit was taken a moment ago, pick another", 409);
    }

    const now = new Date().toISOString();
    await store.run(
      `INSERT INTO sale_requests (id,ref,outlet_id,rep_user_id,rep_brand_id,customer_id,sku_id,
        price_quoted_paise,payment_intent,status,created_at,invoice_no,stock_unit_id,request_id)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [ref, ref, outletId, repUser.id, repUser.brand_id || sku.brand_id, cust?.id ?? null, skuId,
        priceQuotedPaise, paymentIntent, "pending", now, null, unitSerial, requestId]);

    let i = 0;
    for (const p of payments) {
      await store.run(
        `INSERT INTO payments (id,invoice_no,sale_request_id,mode,amount_paise,utr,collected_by,received_at,note)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [`${ref}-P${++i}`, null, ref, p.mode, p.amount_paise, p.utr || null, repUser.id, now, p.note || null]);
      await emit(store, {
        type: "payment.collected",
        actorUserId: repUser.id,
        outletId,
        deviceId,
        entityType: "sale_request",
        entityId: ref,
        idempotencyKey: `${requestId}:payment.collected:${i}`,
        occurredAt,
        payload: {
          payment_id: `${ref}-P${i}`, sale_request_id: ref, mode: p.mode,
          amount_paise: p.amount_paise, utr: p.utr || null, collected_by: repUser.id,
        },
      });
    }

    await emit(store, {
      type: "stock.reserved",
      actorUserId: repUser.id,
      outletId,
      deviceId,
      entityType: "stock_unit",
      entityId: unitSerial,
      idempotencyKey: `${requestId}:stock.reserved`,
      occurredAt,
      payload: { stock_unit_id: unitSerial, sale_request_id: ref },
    });

    await emit(store, {
      type: "sale.captured",
      actorUserId: repUser.id,
      outletId,
      deviceId,
      entityType: "sale_request",
      entityId: ref,
      idempotencyKey: `${requestId}:sale.captured`,
      occurredAt,
      payload: {
        sale_request_id: ref,
        customer_id: cust?.id ?? null,
        rep_user_id: repUser.id,
        brand_id: repUser.brand_id || sku.brand_id,
        lines: [{ sku_id: skuId, qty: 1, price_paise: priceQuotedPaise, serial: unitSerial }],
        price_quoted_paise: priceQuotedPaise,
        payment_intent: paymentIntent,
      },
    });

    const row = await store.get("SELECT * FROM sale_requests WHERE ref = ?", [ref]);
    return { sale_request: shape(row), replay: false };
  });
}

/** The customer walked, or the entry died. The unit goes back on the shelf. */
export async function cancelSale(store, { ref, reason, actor, requestId, occurredAt = null, deviceId = null }) {
  const row = await store.get("SELECT * FROM sale_requests WHERE ref = ?", [ref]);
  if (!row) throw new CaptureError("no such queue entry", 404);
  if (row.status === "cancelled") return { sale_request: shape(row), replay: true };
  if (row.status === "billed") throw new CaptureError("a billed entry cannot be cancelled here", 409);

  const isOwner = row.rep_user_id === actor.id;
  const mayCancel = ["owner", "manager", "outlet_manager", "duty_manager"].includes(actor.role)
    || (actor.role === "brand_rep" && isOwner);
  if (!mayCancel) throw new CaptureError("this is not your capture", 403);

  return store.transaction(async () => {
    await store.run("UPDATE sale_requests SET status = 'cancelled' WHERE ref = ?", [ref]);
    if (row.stock_unit_id) {
      await store.run(
        "UPDATE stock_units SET state = 'in_stock', reserved_by = NULL WHERE serial = ? AND reserved_by = ?",
        [row.stock_unit_id, ref]);
      await emit(store, {
        type: "stock.reservation_released",
        actorUserId: actor.id,
        outletId: row.outlet_id,
        deviceId,
        entityType: "stock_unit",
        entityId: row.stock_unit_id,
        idempotencyKey: `${requestId}:stock.reservation_released`,
        occurredAt,
        payload: { stock_unit_id: row.stock_unit_id, sale_request_id: ref, reason },
      });
    }
    await emit(store, {
      type: "sale.cancelled",
      actorUserId: actor.id,
      outletId: row.outlet_id,
      deviceId,
      entityType: "sale_request",
      entityId: ref,
      idempotencyKey: `${requestId}:sale.cancelled`,
      occurredAt,
      payload: { sale_request_id: ref, reason },
    });
    const after = await store.get("SELECT * FROM sale_requests WHERE ref = ?", [ref]);
    return { sale_request: shape(after), replay: false };
  });
}

/** The server emits this one, to the rep who lost the race. */
async function emitConflict(store, { stockUnitId, winnerRef, loserRequestId, actorUserId, outletId, deviceId }) {
  await store.transaction(async () => {
    await emit(store, {
      type: "stock.reservation_conflict",
      actorUserId,
      outletId,
      deviceId,
      entityType: "stock_unit",
      entityId: stockUnitId,
      idempotencyKey: `conflict:${stockUnitId}:${loserRequestId}`,
      payload: {
        stock_unit_id: stockUnitId,
        winner_request_id: winnerRef,
        loser_request_id: loserRequestId,
      },
    });
  });
}
