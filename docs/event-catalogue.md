# cashkhata — event catalogue

**Brick 0.2.** Draft v0.1, for correction. Every event the system emits, what it carries,
and who is allowed to emit it. The sync contract (0.5) and the Android app (brick 8) are
both built from this list, so a missing event is a screen that cannot work offline.

---

## What an event is

An event is a **fact that already happened**, in the past tense, written down once and
never edited. `invoice.issued` is an event. `issue invoice` is a command, and is not in
this catalogue — commands are how the console asks the server to produce events.

Three rules:

1. **Events are append-only.** No updates, no deletes, no corrections. A mistake is a new
   event that reverses the old one.
2. **An event is not a state.** State is derived by replaying events; the tables in 0.1 are
   the fast read of that state. If the two ever disagree, the events win.
3. **Every event names one actor and one subject.** If an action has two subjects — a
   payment into a handover, say — it is two events, not one with a compound payload.

---

## The envelope

Every event carries these, whatever its type:

| Field | Type | Meaning |
|---|---|---|
| `event_id` | ULID | Unique. Generated on the device that caused it, so an offline event keeps its identity. |
| `type` | text | `entity.verb`, e.g. `sale.captured` |
| `version` | int | Payload schema version. Starts at 1. |
| `occurred_at` | timestamptz | Device clock. Trusted for display, never for ordering. |
| `recorded_at` | timestamptz | Server clock. The only trustworthy ordering. |
| `actor_user_id` | ULID | The person. Never a role. |
| `outlet_id` | ULID | Where it happened. |
| `device_id` | ULID | Which phone or console. |
| `duty_grant_id` | ULID, nullable | Set when the actor was acting under a duty grant. |
| `entity_type`, `entity_id` | text, ULID | The subject. |
| `idempotency_key` | text | Unique. A re-sent event is a no-op, not a duplicate. |
| `payload` | jsonb | Type-specific, below. |

---

## Naming and versioning

`entity.verb`, lowercase, past tense: `invoice.issued`, `cash.declared`, `claim.credited`.

- The entity is the subject, not the module.
- A payload never loses a field. To remove one, bump `version` and keep reading the old
  shape.
- A consumer that meets an unknown `version` refuses the event loudly rather than guessing.
  A consumer that meets an unknown *field* ignores it.

---

## Who may emit what

Three emitters, and the split is not cosmetic:

| Emitter | May emit | Cannot emit |
|---|---|---|
| **Server** | anything | — |
| **Console** (browser) | billing, payments, cash receipt, day close, approvals, claims | anything needing a number before the network answers |
| **Rep's phone** | capture, reservation, challan, cash declaration | invoice, payment receipt, any approval |

**The phone never emits a numbering event.** Invoice numbers exist only inside the server's
transaction. A rep's phone emitting `invoice.issued` would be the exact collision the whole
design exists to prevent.

The phone does emit `challan.issued` — but only with a connection, so the number still comes
from the server. See **Connectivity**.

---

## Connectivity — decided

The outlet is online. The console will not open without a connection, so there is no queue,
no challan and no invoice without one. **There is no offline capture anywhere in the
system.**

- The rep's phone needs the server to create a queue entry. No network, no entry.
- The challan number comes from the server at the moment of issue. No network, no challan.
- A sale attempted with no network does not vanish: it is billed directly at the counter as
  a walk-in — exactly what happens today when no order exists.
- The counter cannot open a day, or bill, without a connection.

This is a large simplification. It removes the offline queue, the conflict resolution for two
reps holding the same IMEI across a partition, the pre-issued number blocks, and most of what
the sync contract would otherwise have had to carry.

### What it does not remove: a half-finished bill

The network can drop *after* the server has issued an invoice number and *before* the console
learns it. That is not offline working — it is a transaction in two halves, and it must be
recoverable:

- every console write carries an `idempotency_key`, so a retry returns the first result
  instead of billing twice;
- on reconnect the console shows the in-flight bill and its outcome before the operator can
  start another;
- a number issued for a bill that never completed is **never reused**. The invoice exists as
  a cancelled draft with a reason, so the series stays unbroken.

### The notepad

When the line drops, nothing is saved. The bill does not exist, the challan is not issued, the
number is not drawn. The customer waits — or the details go into a **notepad**: a scratch pad
in the console or in the rep's app, holding the customer, the unit and the price so the
transaction can be re-entered when the line returns.

The notepad has no authority, and that is the point of it:

- it issues no number of any kind;
- it reserves no IMEI;
- it creates no event and no server record — it lives on the device and nowhere else;
- it bills nothing.

When connectivity returns, the notepad **creates a new queue entry**, which is a fresh
capture: stock is re-checked, the IMEI is re-reserved, the price is re-confirmed with the
customer. If the unit was sold in the meantime, the new entry says so.

**Cleared on confirmation, never on hope.** A notepad entry is deleted only when the console
confirms the queue entry or bill is saved. A mid-bill disconnect can leave the server holding
a bill the console never saw; retrying with the same idempotency key returns that bill instead
of creating a second one.

**It holds personal data, and the app does not block screenshots.** A name and a phone number
on a phone carried by a brand's employee. Screenshots are allowed by decision — the owner
reports bugs with them — so screen content is capturable everywhere in the app, not only here.

A screenshot and a stored note are different exposures, and neither covers the other. A
screenshot is a deliberate act by a person, one image, at one moment. A note is a file that
survives closing the app and rides along in a backup or a stolen handset without anyone
choosing anything.

So the note is held to four rules, all of them free:

- **encrypted at rest**, key in the Android Keystore, never in the app's own storage;
- **`allowBackup="false"`**, so it never rides into a cloud backup;
- **purged** on use, on logout, on unpair, and at the end of the business day;
- **only what the counter needs** — phone, unit, price. No address, no GSTIN, no ID.

### Connectivity is per device

Shop WiFi and mobile data fail independently. The counter on WiFi can bill while a rep's
phone on mobile data cannot capture. That is expected, not an error — and it is the case
that most often produces an order-less bill.

---

## Ordering, duplicates and replay

**Ordering.** `occurred_at` is the phone's clock and may be wrong by hours or set to the
future. Order is `recorded_at` on the server. Per entity, the server assigns a `sequence`
so a replayed history is deterministic.

**Duplicates.** `idempotency_key` is unique per event. The phone retries on a bad network;
the server answers the second attempt with the first result. Nothing is applied twice.

**Replay.** The server never sends a device its own events back as commands. A device that
comes online sends what it holds, receives the events it missed for its outlet, and
reconciles by `entity_id`.

**Conflicts.** Two reps can reserve the same IMEI offline. The server accepts the first
`stock.reserved` by `recorded_at` and emits `stock.reservation_conflict` to the loser, whose
phone must then re-pick. This is the one case where the phone's UI must visibly fail.

---

## The catalogue

### Access and duty

| Event | Emitted when | By | Payload |
|---|---|---|---|
| `user.created` | a person is added | console | `user_id`, `role`, `brand_id`, `outlet_ids` |
| `user.revoked` | access is removed | console | `user_id`, `reason` |
| `user.outlet_scope_changed` | outlets added or removed | console | `user_id`, `added[]`, `removed[]` |
| `duty.granted` | a duty manager is elevated | console | `user_id`, `granted_by`, `starts_at`, `ends_at` |
| `duty.revoked` | it ends, early or by expiry | server | `duty_grant_id`, `reason` |
| `device.paired` | a phone is bound to an outlet | console | `device_id`, `user_id`, `outlet_id` |
| `device.unpaired` | a phone is released | console | `device_id`, `reason` |

### Stock

| Event | Emitted when | By | Payload |
|---|---|---|---|
| `stock.received` | a unit arrives and is serialised | console | `stock_unit_id`, `sku_id`, `serial_no`, `cost_paise` |
| `stock.imported` | a batch is loaded from XLSX | console | `stock_import_id`, `rows_imported`, `rows_failed` |
| `stock.reserved` | a rep holds a unit for a queue entry | **phone** | `stock_unit_id`, `sale_request_id` |
| `stock.reservation_released` | the hold is given up or expires | phone or server | `stock_unit_id`, `sale_request_id`, `reason` |
| `stock.reservation_conflict` | two reps held the same unit | server | `stock_unit_id`, `winner_request_id`, `loser_request_id` |
| `stock.delivered` | the customer takes the goods | phone or console | `stock_unit_id`, `sale_request_id`, `delivery_date` |
| `stock.marked_defective` | a unit fails, at once or on return | console | `stock_unit_id`, `reason` |
| `stock.rtv_sent` | returned to the brand | console | `stock_unit_id`, `rtv_reference` |
| `stock.rtv_returned` | the brand sends it back | console | `stock_unit_id`, `credit_note_no` |
| `stock.service_out` | goes for service | console | `stock_unit_id`, `service_centre` |
| `stock.service_in` | comes back from service | console | `stock_unit_id`, `outcome` |
| `stock.written_off` | gone for good | console | `stock_unit_id`, `approved_by`, `reason` |
| `stock.audit_started` | a shelf count begins | console | `stock_audit_id`, `scope` |
| `stock.audit_counted` | one line is counted | console | `stock_audit_id`, `stock_unit_id`, `counted_qty` |
| `stock.audit_approved` | variance accepted | console | `stock_audit_id`, `approved_by`, `variance`, `resolution` |
| `stock.transfer_requested` | one outlet asks for another's unit | console | `stock_transfer_id`, `from_outlet_id`, `to_outlet_id`, `stock_unit_ids` |
| `stock.transfer_dispatched` | goods leave the sending outlet | console | `stock_transfer_id`, `dispatched_at`, `document_attachment_id` |
| `stock.transfer_received` | the receiving counter accepts | console | `stock_transfer_id`, `received_by`, `received_unit_ids` |
| `stock.transfer_disputed` | units arrived short or damaged | console | `stock_transfer_id`, `missing_unit_ids`, `reason` |
| `stock.missing_reported` | a serial was scanned and is not there | **phone** or console | `stock_unit_id`, `sale_request_id` nullable, `reported_by` |
| `stock.incident_opened` | a unit cannot be accounted for | server | `stock_incident_id`, `stock_unit_id`, `kind` |
| `stock.incident_closed` | explained, transferred, recovered or written off | console | `stock_incident_id`, `status`, `written_off_by` |

### Capture

| Event | Emitted when | By | Payload |
|---|---|---|---|
| `sale.captured` | a rep creates a queue entry | **phone** | `sale_request_id`, `customer_id`, `rep_user_id`, `brand_id`, `lines[]`, `price_quoted_paise`, `payment_intent` |
| `sale.repriced` | the quoted price changes before billing | phone | `sale_request_id`, `old_paise`, `new_paise`, `reason` |
| `sale.discount_requested` | a discount beyond the rep's authority is asked for | phone | `sale_request_id`, `requested_paise`, `limit_at_request_paise` |
| `sale.discount_approved` | an approver agrees | console | `sale_request_id`, `approved_by`, `approved_paise` |
| `sale.discount_rejected` | an approver refuses | console | `sale_request_id`, `rejected_by`, `reason` |
| `sale.cancelled` | the customer walks, or the entry dies | phone or console | `sale_request_id`, `reason` |
| `sale.aged` | *(derived, not stored)* crosses 2 or 7 days | — | — |

### Challan

| Event | Emitted when | By | Payload |
|---|---|---|---|
| `challan.issued` | goods leave with a challan | **phone** | `challan_id`, `number`, `sale_request_id`, `lines[]`, `challan_date` |
| `challan.sent` | delivered to the customer | phone | `challan_id`, `channel`, `sent_to` |
| `challan.voided` | issued in error | console | `challan_id`, `voided_by`, `reason` |

### Billing

| Event | Emitted when | By | Payload |
|---|---|---|---|
| `invoice.issued` | the counter bills | console | `invoice_id`, `number`, `sale_request_id`, `lines[]`, `taxable_paise`, `cgst_paise`, `sgst_paise`, `round_off_paise`, `total_paise`, `customer_absent` |
| `invoice.printed` | a copy is produced | console | `invoice_id`, `copy_type`, `pdf_sha256` |
| `invoice.handed_over` | the customer takes the paper | console | `invoice_id`, `handed_over_at` |
| `invoice.cancelled` | a wrong bill is voided | console | `invoice_id`, `cancelled_by`, `reason` |

### Money

| Event | Emitted when | By | Payload |
|---|---|---|---|
| `payment.collected` | money is taken, by rep or counter | phone or console | `payment_id`, `sale_request_id` or `invoice_id`, `mode`, `amount_paise`, `utr`, `collected_by` |
| `payment.reversed` | a payment is undone | console | `payment_id`, `reversed_by`, `reason` |
| `cash.declared` | a rep states he is holding money | **phone** | `cash_handover_id`, `sale_request_id`, `declared_paise`, `mix` |
| `cash.received` | a manager acknowledges the money | console | `cash_handover_id`, `received_by`, `received_paise` |
| `cash.variance_flagged` | declared and received differ | server | `cash_handover_id`, `variance_paise`, `note` |
| `cash.deposited` | money reaches the bank | console | `cash_handover_id`, `deposit_reference`, `bank_account` |
| `day.opened` | the counter opens | console | `day_close_id`, `business_date` |
| `day.closed` | the counter closes | console | `day_close_id`, `invoice_count`, `cash_counted_paise`, `cash_variance_paise` |

### Credit

| Event | Emitted when | By | Payload |
|---|---|---|---|
| `credit.limit_changed` | the owner sets or moves a limit | console | `customer_id`, `old_limit_paise`, `new_limit_paise`, `reason` |
| `credit.granted` | a bill is part-paid on credit | console | `credit_entry_id`, `invoice_id`, `principal_paise`, `due_date` |
| `credit.payment_received` | the customer pays some of it back | console | `credit_entry_id`, `amount_paise`, `mode` |
| `credit.written_off` | the debt is abandoned | console | `credit_entry_id`, `written_off_by`, `reason` |

### Schemes and claims

| Event | Emitted when | By | Payload |
|---|---|---|---|
| `scheme.drafted` | a circular is entered | console | `scheme_id`, `brand_id`, `type`, `valid_from`, `valid_to`, `claim_deadline` |
| `scheme.approved` | it may be used | console | `scheme_id`, `approved_by` |
| `scheme.withdrawn` | it stops being usable | console | `scheme_id`, `reason` |
| `scheme.applied` | it is used on a bill | console | `scheme_application_id`, `invoice_line_id`, `scheme_id`, `slab_id`, `total_paise`, `company_paise`, `dealer_paise` |
| `claim.filed` | a claim is submitted to the brand | console | `claim_id`, `brand_id`, `amount_claimed_paise`, `late_filed` |
| `claim.approved` | the brand agrees | console | `claim_id`, `approved_paise` |
| `claim.rejected` | the brand refuses | console | `claim_id`, `reason` |
| `claim.credited` | the credit note lands | console | `claim_id`, `credited_paise`, `credit_note_no` |

### Notifications

| Event | Emitted when | By | Payload |
|---|---|---|---|
| `notification.raised` | something needs a person's attention | server | `notification_id`, `type`, `recipient_user_id`, `severity`, `entity_id` |
| `notification.read` | it was seen | console | `notification_id`, `read_by` |

---

## Deliberately not events

Some things look like events and must not be, because a stored copy of them goes stale:

- **Ageing.** "Unbilled past 2 days" is a query over `sale_request.created_at`, not an
  event. A stored `sale.aged` would need a second event to un-age it, and would be wrong
  the moment someone bills.
- **Balances.** Cash held, credit outstanding, claim receivable — all derived. Storing them
  as events means two sources of truth that drift.
- **Anything on a timer.** No `expiry` events. Expiry is computed at read time.

---

## Decisions

| # | Question | Decision |
|---|---|---|
| E1 | The challan number, offline | **Option C — online only.** The challan is issued only with a connection, and its number comes from the server at that moment. No offline capture, no reserved blocks, no per-device series. |
| E3 | Does the phone keep its events forever? | It does not need to. Always online means events are forwarded as they happen; the phone holds only the retry buffer. |
| E4 | Is `payment.collected` really a phone event? | Yes, and it stays one — the rep may take money when the manager is absent, with a connection. |
| E6 | Are screenshots blocked in the app? | **No — allowed.** The owner reports bugs with screenshots, so `FLAG_SECURE` would fight the only testing loop there is. The cost is accepted: anything on screen is capturable, so screens show only what the task needs. |

## Still open

| # | Question | Why it matters |
|---|---|---|
| E2 | How long do events live before archiving? | The audit trail is permanent; the retry buffer is not. Two different retentions. |
| E5 | Does brick 9 still exist? | **Yes, re-scoped.** It becomes *failure recovery, idempotency and the notepad*. No offline capture, but a disconnection still has to be survivable without losing money or duplicating a bill. |
