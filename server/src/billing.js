// The heart: a captured sale becomes a bill, in one transaction, with one number.
import { lineTotals, invoiceTotals } from "./money.js";
import { emit } from "./events.js";

export class BillingError extends Error {
  constructor(message, status = 422) { super(message); this.status = status; }
}

/** Draw the next number for an outlet. Server-side only, inside the caller's transaction. */
async function drawNumber(store, outletId, docType, fiscalYear) {
  const series = await store.get(
    "SELECT prefix, next_value, padding FROM number_series WHERE outlet_id = ? AND doc_type = ? AND fiscal_year = ?",
    [outletId, docType, fiscalYear]);
  if (!series) throw new BillingError(`no ${docType} series for ${outletId} ${fiscalYear}`);
  const n = series.next_value;
  await store.run("UPDATE number_series SET next_value = ? WHERE outlet_id = ? AND doc_type = ? AND fiscal_year = ?",
    [n + 1, outletId, docType, fiscalYear]);
  return series.prefix + String(n).padStart(series.padding, "0");
}

export async function billSaleRequest(store, { saleRequestId, payments, billedBy, requestId, discountBp = 0, occurredAt = null, deviceId = null }) {
  if (!requestId) throw new BillingError("a bill must carry a request_id", 400);

  const existing = await store.get("SELECT invoice_no FROM invoices WHERE request_id = ?", [requestId]);
  if (existing) return { invoice_no: existing.invoice_no, replay: true };

  const req = await store.get("SELECT * FROM sale_requests WHERE id = ?", [saleRequestId]);
  if (!req) throw new BillingError("no such queue entry", 404);
  if (req.status === "billed") throw new BillingError("this entry is already billed", 409);
  if (req.status !== "pending") throw new BillingError(`cannot bill a ${req.status} entry`, 409);

  const sku = await store.get("SELECT * FROM skus WHERE id = ?", [req.sku_id]);
  const unit = req.stock_unit_id
    ? await store.get("SELECT * FROM stock_units WHERE serial = ?", [req.stock_unit_id])
    : null;
  if (!sku) throw new BillingError("the product no longer exists", 422);

  const outlet = await store.get("SELECT * FROM outlets WHERE id = ?", [req.outlet_id]);
  const line = lineTotals({
    qty: 1,
    rateInclTaxPaise: req.price_quoted_paise,
    gstBp: sku.gst_bp,
    discountBp,
  });
  const totals = invoiceTotals([line], 0);

  // money taken at capture belongs to this bill — never collect it twice
  const prepaid = await store.all(
    "SELECT id, amount_paise, mode FROM payments WHERE sale_request_id = ?", [req.id]);
  const prepaidTotal = prepaid.reduce((a, p) => a + p.amount_paise, 0);

  const paid = (payments || []).reduce((a, p) => a + p.amount_paise, 0) + prepaidTotal;
  const credit = (payments || []).filter((p) => p.mode === "credit")
    .reduce((a, p) => a + p.amount_paise, 0);
  if (paid !== totals.totalPaise) {
    throw new BillingError(
      `payments total ${paid} (including ${prepaidTotal} already taken) but the bill is ${totals.totalPaise}`, 422);
  }
  if (credit > 0) {
    const cust = await store.get("SELECT * FROM customers WHERE id = ?", [req.customer_id]);
    if (!cust || !cust.credit_allowed) throw new BillingError("this customer has no credit line", 403);
    if (credit > cust.credit_limit_paise) throw new BillingError("credit exceeds the customer's limit", 403);
  }

  return store.transaction(async () => {
    const invoiceNo = await drawNumber(store, req.outlet_id, "invoice", "2627");
    await store.run(`INSERT INTO invoices (id,invoice_no,outlet_id,customer_id,sale_request_id,invoice_date,
      delivery_date,place_of_supply_state_code,taxable_paise,cgst_paise,sgst_paise,igst_paise,round_off_paise,
      total_paise,status,request_id,billed_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [invoiceNo, invoiceNo, req.outlet_id, req.customer_id, req.id, new Date().toISOString().slice(0, 10),
       new Date().toISOString().slice(0, 10), outlet ? "21" : "21",
       totals.taxablePaise, totals.cgstPaise, totals.sgstPaise, 0, totals.roundOffPaise,
       totals.totalPaise, "issued", requestId, billedBy]);

    await store.run(`INSERT INTO invoice_lines (id,invoice_no,sl_no,sku_id,description,hsn,qty,uom,
      list_price_paise,discount_paise,discount_bp,rate_incl_tax_paise,taxable_paise,gst_bp,
      cgst_paise,sgst_paise,amount_paise,serial) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [`${invoiceNo}-1`, invoiceNo, 1, sku.id, sku.description, sku.hsn, 1, sku.uom,
       req.price_quoted_paise, line.discountPaise, discountBp, req.price_quoted_paise,
       line.taxablePaise, sku.gst_bp, line.cgstPaise, line.sgstPaise, line.amountPaise,
       unit ? unit.serial : null]);

    if (unit) {
      // the unit leaves the shelf with this bill, and keeps its identity
      await store.run("UPDATE stock_units SET state = 'sold', invoice_no = ?, reserved_by = NULL WHERE serial = ?",
        [invoiceNo, unit.serial]);
    }

    // adopt what was already taken against the queue entry
    for (const p of prepaid) {
      await store.run("UPDATE payments SET invoice_no = ?, sale_request_id = NULL WHERE id = ?",
        [invoiceNo, p.id]);
    }

    const collected = [];
    let i = 0;
    for (const p of payments) {
      const paymentId = `${invoiceNo}-P${++i}`;
      await store.run(`INSERT INTO payments (id,invoice_no,mode,amount_paise,utr,collected_by,received_at)
        VALUES (?,?,?,?,?,?,?)`,
        [paymentId, invoiceNo, p.mode, p.amount_paise, p.utr || null, billedBy,
         new Date().toISOString()]);
      collected.push({ id: paymentId, ...p });
    }

    await store.run("UPDATE sale_requests SET status = 'billed', invoice_no = ?, billed_at = ? WHERE id = ?",
      [invoiceNo, new Date().toISOString(), req.id]);

    // brick 0.2: the bill's events, in the catalogue's payload, not a summary of it
    await emit(store, {
      type: "invoice.issued",
      actorUserId: billedBy,
      outletId: req.outlet_id,
      deviceId,
      entityType: "invoice",
      entityId: invoiceNo,
      idempotencyKey: `${requestId}:invoice.issued`,
      occurredAt,
      payload: {
        invoice_id: invoiceNo,
        number: invoiceNo,
        sale_request_id: req.id,
        lines: [{
          sku_id: sku.id, qty: 1, rate_incl_tax_paise: req.price_quoted_paise,
          discount_paise: line.discountPaise, taxable_paise: line.taxablePaise,
          gst_bp: sku.gst_bp, cgst_paise: line.cgstPaise, sgst_paise: line.sgstPaise,
          amount_paise: line.amountPaise, serial: unit ? unit.serial : null,
        }],
        taxable_paise: totals.taxablePaise,
        cgst_paise: totals.cgstPaise,
        sgst_paise: totals.sgstPaise,
        round_off_paise: totals.roundOffPaise,
        total_paise: totals.totalPaise,
        customer_absent: !req.customer_id,
      },
    });

    // money the counter took now, one event each. What the rep took at capture already
    // has its payment.collected event, so adopting it here must not emit a second one.
    for (const [n, p] of collected.entries()) {
      await emit(store, {
        type: "payment.collected",
        actorUserId: billedBy,
        outletId: req.outlet_id,
        deviceId,
        entityType: "invoice",
        entityId: invoiceNo,
        idempotencyKey: `${requestId}:payment.collected:${n + 1}`,
        occurredAt,
        payload: {
          payment_id: p.id, invoice_id: invoiceNo, mode: p.mode,
          amount_paise: p.amount_paise, utr: p.utr || null, collected_by: billedBy,
        },
      });
    }

    return {
      invoice_no: invoiceNo,
      totals: {
        taxable_paise: totals.taxablePaise, cgst_paise: totals.cgstPaise,
        sgst_paise: totals.sgstPaise, total_paise: totals.totalPaise,
      },
      replay: false,
    };
  });
}
