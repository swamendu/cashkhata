# cashkhata — entity schema

**Brick 0.1.** Draft v0.1, for you to read and correct. Nothing here is code, and no
table exists yet. Field names, types and the invariants at the end are what brick 1
will be built from, so corrections are cheapest now.

---

## How to read this

Every entity has a purpose, its fields, and what makes it valid. Types are described
in database-neutral terms so the choice of Postgres, SQLite or anything else stays
open until brick 1.

Where a rule cannot be expressed as a column, it appears in **Invariants** at the end.
Those are the rules a database must enforce, not a form that should remember to.

---

## Conventions

| Convention | Decision | Why |
|---|---|---|
| Primary key | `id`, ULID, generated on the client | A rep's phone can create a row offline and keep the same id when it syncs. A server-assigned integer would need a round trip before the phone could save anything. |
| Money | integer **paise**, column named `*_paise` | No floating point anywhere near GST. ₹19,499.00 is stored as `1949900`. |
| Rounding | `ROUND_HALF_UP`, applied at named points only | The live invoice shows what happens when the order is undocumented: three different taxable figures can be derived from it. See **Rounding** below. |
| Timestamps | `*_at`, UTC, timezone-aware | One server, several outlets, one truth. |
| Business dates | `*_date`, `DATE`, in outlet local time | An invoice date and a day-close date are business facts, not instants. |
| Soft delete | `voided_at` + `void_reason` | Nothing that touched money or stock is ever deleted. |
| Naming | snake_case, singular entity names | — |
| Enums | stored as text, constrained | Readable in a database dump, and cheap to add a value to. |
| Personal data | `customer` only | Customer name and phone live in one table, so retention and export rules have one place to apply. |

### Rounding

Fixed order, and it is a test in brick 1:

1. Line gross = `qty × rate_incl_tax_paise`, exact.
2. Line taxable = `round(gross / (1 + gst_rate))`.
3. Line tax = `gross − taxable`, exact.
4. CGST and SGST = `tax / 2` each; the odd paise goes to CGST.
5. Invoice taxable, CGST, SGST, IGST = sums of lines.
6. `round_off_paise` = `invoice total − (taxable + tax)`, printed as its own line.
7. Invariant: `taxable + cgst + sgst + igst + round_off = total`, always.

The sample invoice satisfies 7 but fails a clean derivation of 2, which is exactly
why this order has to be written down.

---

## Entity map

```
IDENTITY            CATALOGUE & STOCK          CAPTURE → BILL
organisation        brand                      customer
  └ outlet          category                   sale_request
      └ user        model                        └ sale_request_line
      └ device        └ sku                      └ delivery_challan
      └ number_series   └ stock_unit             └ invoice
      └ day_close         └ stock_movement         └ invoice_line
  └ role                  └ stock_audit            └ payment
  └ duty_grant              └ stock_audit_line     └ discount_approval

MONEY               SCHEMES                    PLATFORM
cash_handover       scheme                     event
  (→ payment)         └ scheme_slab            attachment
                        └ scheme_application
                            └ claim
                                └ claim_line
```

---

## A · Identity and access

### organisation
The legal entity. One today, more later.
- `id` — ULID, PK
- `legal_name` — text, as on the GST certificate
- `pan` — text(10)
- `registered_address` — text
- `created_at` — timestamptz

### outlet
One billing counter. Owns its own invoice series, its own GST registration, its own day.
- `id` — ULID, PK
- `organisation_id` — FK
- `code` — text(8), e.g. `S11`; unique per organisation
- `name` — text
- `address`, `pincode` — text
- `state_code` — text(2), e.g. `21`; drives CGST/SGST vs IGST
- `gstin` — text(15), nullable
- `bank_account_name`, `bank_account_no`, `bank_ifsc` — text, printed on the invoice
- `invoice_prefix` — text, e.g. `S11/SA`; the series the server issues from
- `is_active` — bool

### user
A person who logs in. Roles are not identities — this is the handover's explicit
correction to PenKhata.
- `id` — ULID, PK
- `name`, `phone` — text; `phone` unique, used as the login handle
- `email` — text, nullable
- `role` — enum `owner | manager | outlet_manager | duty_manager | stock_auditor | brand_rep`
- `brand_id` — FK, required when `role = brand_rep`, else null
- `status` — enum `active | suspended | revoked`
- `created_by` — FK user
- `created_at`, `revoked_at`

**outlet scope** is a separate table, not a column, because owner and manager span
several outlets and a stock auditor gets a subset.

### user_outlet
- `user_id` — FK, PK part
- `outlet_id` — FK, PK part
- `granted_at`, `granted_by`

### role_capability
The permission matrix is brick 0.4; this table is where it will land. Listed now only
so the shape is fixed.
- `role` — enum
- `capability` — text, e.g. `invoice.issue`, `discount.approve`, `scheme.approve`,
  `claim.file`, `audit.approve`, `user.create`, `limit.set`, `month.close`
- `allowed` — bool
- PK `(role, capability)`

### duty_grant
A time-boxed elevation, granted at end of shift.
- `id` — ULID, PK
- `user_id` — FK, the person receiving it
- `outlet_id` — FK
- `granted_by` — FK user; must be `manager` or `owner`
- `starts_at`, `ends_at` — timestamptz; `ends_at − starts_at ≤ 12 hours`
- `revoked_at`, `revoke_reason`
- Every action taken while a grant is live is tagged with `duty_grant_id` — see `event`.

### device
A paired phone or a console session. Needed for offline tokens and for knowing which
device wrote an event.
- `id` — ULID, PK
- `type` — enum `android | console`
- `outlet_id` — FK
- `user_id` — FK, nullable until first login
- `pairing_code`, `paired_at`
- `last_seen_at`
- `offline_token_hash` — text

### number_series
The single source of invoice, challan and order numbers. Server-only.
- `id` — ULID, PK
- `outlet_id` — FK
- `doc_type` — enum `invoice | challan | order`
- `prefix` — text, e.g. `S11/SA2627/`
- `next_value` — int, starts at 1
- `padding` — int, 5
- `fiscal_year` — text(4), e.g. `2627`
- unique `(outlet_id, doc_type, fiscal_year)`

Issued inside the transaction that creates the document. Never pre-allocated, never
reserved for a rep, never reused after a void.

---

## B · Catalogue and stock

### brand
- `id` — ULID, PK
- `name`, `code` — text
- `service_center_contact` — text; the field the live invoice fills with product text
- `claim_deadline_default_days` — int, nullable

### category
Hierarchy, because scheme scope and reports both need it.
- `id`, `parent_id` — ULID
- `name` — text; `mobiles | televisions | appliances | accessories | …`

### model
- `id` — ULID, PK
- `brand_id`, `category_id` — FK
- `name` — text, e.g. `Galaxy F56`
- `model_code` — text
- `hsn` — text(8)
- `gst_rate_bp` — int, basis points; `1800` = 18%
- `warranty_months` — int
- `attributes` — jsonb; TV size, tonnage, capacity — used by scheme scope

### sku
A model with its variant fixed. What actually sits on the shelf.
- `id` — ULID, PK
- `model_id` — FK
- `sku_code` — text, unique
- `variant_label` — text, e.g. `8/128`
- `mrp_paise`, `default_selling_price_paise` — int
- `uom` — text; the live invoice has no unit column, and 45 pieces with no unit is a gap
- `is_active` — bool

### stock_unit
**The IMEI.** One physical handset or one serialised item, and it keeps its identity
through every state.
- `id` — ULID, PK
- `sku_id`, `outlet_id` — FK
- `imei1`, `imei2` — text(15), unique when present
- `serial_no` — text, unique when present
- `state` — enum (below)
- `cost_paise` — int, landed cost
- `received_at`, `sold_at`, `written_off_at` — timestamptz
- `delivered_at` — timestamptz, when the goods physically left the shop
- `current_invoice_line_id` — FK, **nullable**; null while delivered but unbilled
- `rtv_reference` — text, brand return authorisation

```
state: in_stock | reserved | sold | defective | with_brand_rtv
       | out_for_service | written_off
```

Non-serialised accessories (a soundbar box, 45 pieces) still get one `stock_unit` each
when they carry a serial; otherwise they are counted as `sku` quantity in
`stock_audit_line`. **Open:** whether every accessory must be serialised — see Q6.

**`sold` means "left the shop", not "invoiced".** A customer in a hurry takes the goods
and comes back days later for the invoice, so `state = sold` with
`current_invoice_line_id = null` is a normal condition, not a hole. The shelf count
stays honest and the unbilled units surface as an exception until the counter bills
them. This keeps the seven settled states intact instead of inventing an eighth.

### stock_movement
Append-only history of a unit. Never updated, never deleted.
- `id` — ULID, PK
- `stock_unit_id` — FK
- `from_state`, `to_state` — enum
- `reason` — text
- `ref_type`, `ref_id` — polymorphic; the invoice, the RTV, the audit
- `actor_user_id` — FK
- `occurred_at` — timestamptz

### stock_audit
A shelf count session.
- `id` — ULID, PK
- `outlet_id` — FK
- `scope` — text, e.g. `brand:Samsung` or `category:mobiles`
- `started_by`, `started_at`, `closed_at`
- `status` — enum `open | counted | variance_pending | approved | cancelled`

### stock_audit_line
- `id` — ULID, PK
- `stock_audit_id` — FK
- `stock_unit_id` — FK, nullable for counted-only lines
- `system_qty`, `counted_qty` — int
- `variance` — int, generated
- `variance_reason` — text, required when `variance ≠ 0`
- `approved_by`, `approved_at` — FK user; `outlet_manager` may submit, not approve

---

## C · Capture to bill

### How the flow runs

The rep never bills and never issues a number. He creates a temporary queue entry; the
counter bills it. He may, in the cases below, hold the customer's money in the
meantime.

1. The rep captures on his phone — customer phone and name, the specific serialised
   unit, the price quoted, the payment intent. That creates **one queue entry,
   serialised to that unit** (`sale_request`). Not a bill, not a number.
2. The entry forwards to the outlet manager's console queue.
3. The customer walks to the billing counter and gives his phone number.
4. The manager searches the console by **phone number or name** and the entry comes up.
   This is why `customer.phone` is indexed — it is the counter's only lookup key.
5. The customer verifies the details on screen: product, IMEI, price.
6. The manager bills — cash, card, UPI, credit, finance, down-payment, any mix.
7. The invoice is issued and handed over; the queue entry closes as `billed`.

The entry is temporary. The invoice is the record.

### When the money arrives before the invoice

Three cases the flow has to survive, all normal at a busy outlet.

**A · The manager is absent and the cash box is locked.** The rep takes the customer's
money, records it against the queue entry, and holds it. The entry sits in `holding` —
a visible liability, not a silent one. The next day he hands it over and updates the
entry. The handover carries the day the money was *collected* and the day it was
*received*, and those are different dates.

**B · The counter is packed.** Forty or fifty customers, two or three in a hurry. They
pay — cash, card, UPI, finance, any mix — the rep records the amount and the reference
(UTR, auth code, loan number) against the queue entry, and they take the goods and
leave. The invoice is issued when they come back, possibly days later. Warranty runs
from `delivery_date`, the day they walked out, not the day the invoice was printed.

**C · It is the last two days of the month.** A delivery that would normally wait for
the customer's return cannot: the invoice must be raised in the month it was sold, not
carried into the next. Because the payment is already taken and the details were
verified at capture, the counter can bill it without the customer standing there. That
is the one case where an invoice legitimately precedes the customer seeing it, and it
must be recorded as such.


### customer
The only table holding personal data.
- `id` — ULID, PK
- `name`, `phone` — text; `phone` indexed
- `address`, `pincode`, `state_code` — text
- `gstin`, `pan` — text, nullable; `Un-Registered` is the absence of a value, not a value
- `created_at`
- **Personal data.** Never in a filename, never in an export that leaves the shop
  without the owner's say-so.

### sale_request
**The rep's capture.** One row per attempt to sell, from a brand rep's phone.
- `id` — ULID, PK, generated on the phone
- `ref_no` — text, human-readable, from the order series
- `outlet_id`, `rep_user_id`, `brand_id` — FK
- `customer_id` — FK
- `status` — enum `pending | billed | cancelled`
- `challan_id` — FK, nullable
- `invoice_id` — FK, nullable
- `price_quoted_paise` — int
- `discount_requested_paise` — int, nullable
- `payment_intent` — enum `cash | card | upi | finance | mixed | undecided`
- `created_at`, `billed_at`, `cancelled_at`, `cancel_reason`
- `age_days` — derived; 2–3 amber, 7+ red on the owner's exceptions

Never expires. It ages.

**Open — the reservation, not the entry.** If an entry ages but never expires, the IMEI
stays `reserved` and that unit cannot be sold to anyone else. An abandoned capture
would freeze stock indefinitely. The likely rule is that the *entry* keeps ageing while
the *reservation* releases after a set period (proposed: end of the business day),
leaving the request `pending` and the unit back in `in_stock`. See Q8.

### sale_request_line
- `id` — ULID, PK
- `sale_request_id` — FK
- `sku_id` — FK
- `stock_unit_id` — FK; this is the IMEI reservation
- `qty` — int
- `unit_price_paise` — int

### delivery_challan
The rep's document. Own series. **Never consumes an invoice number.**
- `id` — ULID, PK
- `number` — text, from the challan series, unique
- `outlet_id`, `sale_request_id`, `issued_by` — FK
- `challan_date` — DATE, when the rep issued it
- `delivery_date` — DATE, when the customer received the goods
- `customer_signature_attachment_id` — FK
- `pdf_attachment_id` — FK
- `voided_at`, `void_reason`

**No GST columns.** The challan carries the product, the IMEI, the quantity, the value,
the customer and the signature — and no tax breakup, because it is not a tax invoice.
It is the document that lets the goods leave the shop and the customer's proof until
the invoice is handed over. Its number is what the counter searches for when the
customer eventually returns.

### invoice
The counter's document. The only issuer of numbers.
- `id` — ULID, PK
- `number` — text, from the invoice series, unique, immutable
- `outlet_id`, `customer_id`, `billed_by_user_id` — FK
- `sale_request_id` — FK, nullable; a walk-in bill has none
- `invoice_date` — DATE, the date it was raised; never the date it was handed over
- `delivery_date` — DATE, nullable; warranty runs from here, not from invoice date
- `issued_at` — timestamptz; when the invoice came into legal existence
- `handed_over_at` — timestamptz, **nullable**; when the customer actually took the
  paper. May be months or years later, and may never happen at all.
- `place_of_supply_state_code` — text(2)
- `taxable_paise`, `cgst_paise`, `sgst_paise`, `igst_paise`, `round_off_paise`,
  `total_paise` — int
- `status` — enum `issued | cancelled`
- `cancel_reason`, `cancelled_at`, `cancelled_by`
- `irn`, `qr_payload` — text, nullable; e-invoice, if turnover crosses the threshold
- `is_duty_billed` — bool, plus `duty_grant_id`
- `customer_absent_at_billing` — bool; raised from the queue entry without the customer
  standing at the counter

**Snapshots, not joins.** The printed values are copied onto the invoice and never read
live again, because a reprint two years later must show what was printed on the day:
- `customer_name`, `customer_address`, `customer_gstin` — text, copied at issue
- `outlet_snapshot` — jsonb: name, address, GSTIN, PAN, bank details as they stood

If the customer's address is corrected next month, last year's invoice still prints the
old one. That is not a bug; it is the document.

### invoice_print
An invoice is issued once and printed many times. The customer may collect the paper
two years later, so every print is recorded and every reprint is identical.
- `id` — ULID, PK
- `invoice_id` — FK
- `printed_at`, `printed_by_user_id`
- `copy_type` — enum `original | duplicate | triplicate`
- `reason` — text; required for anything but the first print
- `pdf_sha256` — text; proof that the reprint matched the original byte for byte

`handed_over_at` is set on the first print the customer actually takes. Until then the
invoice exists, the tax is reported, and the shop still owes the customer a piece of
paper.

### invoice_line
- `id` — ULID, PK
- `invoice_id` — FK
- `sl_no` — int, printed column
- `sku_id`, `stock_unit_id` — FK
- `description` — text; printed as entered, not truncated to 25 characters
- `hsn` — text(8)
- `qty` — int; `uom` — text
- `rate_incl_tax_paise` — int, per unit
- `basic_price_unit_paise` — int, derived, printed for the customer
- `taxable_paise`, `gst_rate_bp`, `cgst_paise`, `sgst_paise`, `igst_paise`,
  `amount_paise` — int

### payment
Split payments are first class — the design's worked example is cash + card + finance
on one sale.
- `id` — ULID, PK
- `sale_request_id` — FK, nullable; the payment taken at capture, before any invoice
- `invoice_id` — FK, nullable; set when the sale is billed
- Constraint: at least one of the two is set; once a prepaid capture is billed, both are
- `mode` — enum `cash | card | upi | cheque | finance | credit_note | adjustment`
- `amount_paise` — int
- `utr` — text; the reference the customer can quote — UPI UTR, NEFT reference
- `ref_no`, `auth_no`, `bank_name`, `branch_name`, `card_type`, `cheque_date` — text/null
- `finance_provider`, `loan_no`, `tenure_months`, `down_payment_paise` — finance only
- `collected_by_user_id` — FK; the rep when he took it, the manager at the counter
- `received_at` — timestamptz, when the money was taken
- `handover_line_id` — FK, nullable; set when the cash part enters a handover

The live invoice prints ten payment columns and uses one. UPI and finance have no
field at all on it.

**Payment outlives its parent.** A payment can exist for days with no invoice at all,
which is why it hangs off the queue entry first and the invoice second rather than the
other way round.

### discount_approval
The paper trail for the one thing that is easiest to abuse.
- `id` — ULID, PK
- `sale_request_id` — FK, or `invoice_line_id` when raised at the counter
- `requested_by` — FK user
- `requested_paise` — int
- `limit_at_request_paise` — int, snapshot of the owner's limit that day
- `status` — enum `pending | approved | rejected | expired`
- `approved_by` — FK user; **never the outlet manager**
- `approved_at`, `reason`

---

## D · Money custody

### cash_handover
The chain that must never break silently: collected → handover → received → deposited.
- `id` — ULID, PK
- `outlet_id`, `rep_user_id` — FK
- `business_date` — DATE, the day the money was collected
- `handover_date` — DATE, the day it was actually handed over; often the next day
- `declared_paise` — int, what the rep says he holds
- `cash_paise`, `card_paise`, `upi_paise` — int, the declared mix
- `state` — enum `collected | handover_declared | received | deposited | holding`
- `received_by_user_id`, `received_at`, `received_paise`
- `variance_paise` — int, generated: `received − declared`
- `variance_note` — text, required when `variance ≠ 0`
- `deposited_at`, `deposit_reference`, `bank_account`

`holding` is the visible liability when no manager is present to receive.

### cash_handover_line
The envelope must be provable line by line, or a variance has no owner.
- `id` — ULID, PK
- `cash_handover_id` — FK
- `payment_id` — FK, unique; one payment sits in exactly one handover
- `amount_paise` — int

Handing over "₹47,300" means nothing. Handing over twelve payments that sum to ₹47,300,
each traceable to a bill, is a reconciliation.

### day_close
One row per outlet per business day.
- `id` — ULID, PK
- `outlet_id`, `business_date` — FK + DATE, unique together
- `opened_by`, `opened_at`, `closed_by`, `closed_at`
- `invoice_count`, `gross_paise`, `taxable_paise`, `tax_paise`
- `cash_expected_paise`, `cash_counted_paise`, `cash_variance_paise`
- `challans_unbilled` — int; must be 0 before the month closes
- `delivered_unbilled_count`, `delivered_unbilled_paise` — int; units already sold with
  no invoice, and the money collected against them
- `cash_holding_paise` — int; money a rep is still holding
- `status` — enum `open | closed | reopened`
- `closed_by` must be `manager` or `owner`; the outlet manager cannot close a month

---

## E · Schemes and claims

### scheme
Three amounts wearing one label.
- `id` — ULID, PK
- `brand_id` — FK
- `code` — text, unique per brand
- `name` — text
- `type` — enum `upgrade | exchange | cashback | subvention | gift | buyback | volume`
- `valid_from`, `valid_to` — DATE
- `claim_deadline` — DATE, nullable; often later than `valid_to`
- `scope` — jsonb: category, model, sku, attributes (`43-inch+`, `1.5T`, `260L`)
- `stacking_rule` — text, which other schemes may run alongside
- `status` — enum `draft | approved | expired | withdrawn`
- `entered_by`, `approved_by` — FK; approval by `manager` or `owner` only
- `circular_attachment_id` — FK, the brand's PDF

### scheme_slab
**The slab carries the amounts, not the scheme** — a finance sale and a cash sale of the
same scheme pay differently.
- `id` — ULID, PK
- `scheme_id` — FK
- `payment_mode` — enum, matching `payment.mode`
- `condition` — jsonb, e.g. min qty, min value
- `total_discount_paise` — int
- `company_share_paise` — int, a receivable
- `dealer_share_paise` — int, margin forgone
- Invariant: `company_share + dealer_share = total_discount`

### scheme_application
Where a scheme meets a bill.
- `id` — ULID, PK
- `invoice_line_id` — FK
- `scheme_id`, `scheme_slab_id` — FK
- `total_discount_paise`, `company_share_paise`, `dealer_share_paise` — int,
  snapshotted at billing so a later edit to the scheme cannot rewrite history
- `applied_by` — FK user

### claim
The money you have to chase.
- `id` — ULID, PK
- `brand_id`, `outlet_id` — FK
- `period_from`, `period_to` — DATE
- `amount_claimed_paise` — int
- `status` — enum `pending | submitted | approved | credited | rejected`
- `submitted_at`, `approved_at`, `credited_at`
- `credit_note_no`, `credited_paise` — int, the brand rarely pays in full
- `rejection_reason` — text
- `deadline_date` — DATE, copied from the scheme at claim time

### claim_line
- `id` — ULID, PK
- `claim_id` — FK
- `scheme_application_id` — FK
- `amount_paise` — int

The console must be able to show five different numbers, because they differ:
**applied · claimed · credited · claimed-but-not-received · not-claimed-past-deadline.**

---

## F · Platform

### event
The sync and audit spine. Append-only.
- `id` — ULID, PK, generated on the device
- `type` — text, from the event catalogue (brick 0.2)
- `entity_type`, `entity_id` — text
- `actor_user_id`, `device_id`, `outlet_id` — FK
- `duty_grant_id` — FK, nullable; set when the action was taken under a duty grant
- `payload` — jsonb
- `occurred_at` — timestamptz, device clock
- `received_at` — timestamptz, server clock
- `idempotency_key` — text, unique; how a re-sent offline event is deduplicated

### attachment
- `id` — ULID, PK
- `kind` — enum `challan_pdf | invoice_pdf | signature | circular | photo`
- `storage_key`, `mime`, `bytes`, `sha256`
- `uploaded_by`, `uploaded_at`

### exception (derived, not stored)
Not a table. A query over the others, because a stale flag is worse than no flag.
- unbilled challans ageing past 2 days
- units `sold` with no invoice, ageing past 2 days
- payments with no invoice, ageing past 2 days
- cash in `holding` for more than one business day
- month-end: `challans_unbilled > 0` after the 25th countdown
- month-end: `delivered_unbilled_count > 0` inside the last two days of the month
- delivered units unbilled past 2 days — the owner's list to press the outlet manager
  with, every day, not only at month-end
- invoices issued but never handed over, ageing — the customer is owed the paper
- claims past `deadline_date` and not submitted
- `cash_handover` variances above zero
- stock units `reserved` with no open `sale_request`

---

## Invariants

The database must refuse these, not the form:

1. An invoice number is issued only by the server, in the same transaction that
   creates the invoice. No gaps, no reuse, no reservation for a rep.
2. A delivery challan number never comes from the invoice series.
3. A `stock_unit` is `reserved` by at most one open `sale_request`.
4. A `stock_unit` in state `sold` has exactly one `invoice_line`.
5. `invoice.taxable + cgst + sgst + igst + round_off = total`.
6. Each line: `taxable + cgst + sgst + igst = amount`, and
   `amount = qty × rate_incl_tax` rounded per **Rounding**.
7. `scheme_slab.company_share + dealer_share = total_discount`.
8. `claim.amount_claimed ≤ sum(claim_line.amount)` for its applications, and a
   `scheme_application` may be claimed once.
9. `duty_grant.ends_at − starts_at ≤ 12h`; expired grants cannot authorise anything.
10. An `outlet_manager` is never `approved_by` on `discount_approval`,
    `stock_audit_line` or `scheme`.
11. `cash_handover` variance is recorded, never zeroed to make the day balance.
12. `day_close` cannot reach `closed` while `challans_unbilled > 0` in month-end.
13. No `customer` field appears in a generated filename.
14. `event` rows are never updated or deleted.
15. A `payment` carries a `sale_request_id` or an `invoice_id`, never neither. Once
    billed it carries both.
16. A `cash` payment belongs to exactly one `cash_handover_line`, or to none when the
    counter took it directly.
17. A unit `sold` with no `current_invoice_line_id` is permitted, but blocks `day_close`
    at month-end.
18. `invoice.delivery_date` may fall before `invoice.invoice_date`, never after the day
    the goods left the shop.
19. An invoice is **immutable** once `issued_at` is set. Corrections are a credit note
    or a cancellation, never an edit.
20. A reprint reproduces the original number, dates, amounts and snapshots exactly. No
    field on a printed invoice is read from live master data.
21. An invoice is never held back waiting for the customer. Payment taken at capture is
    enough to raise it.

---

## Reproducing the live invoice

The counter's paper must keep looking like the paper the shop issues today. Field by
field, where each printed value comes from:

| Printed on the invoice | Comes from |
|---|---|
| Supplier name, address, GSTIN, PAN | `organisation`, `outlet` |
| Invoice No. `S11/SA2627/05620` | `number_series` |
| Order No. `S11/SO2627/04578` | `sale_request.ref_no` |
| Invoice Date, Bill Time | `invoice.invoice_date`, `invoice.created_at` |
| Place of Supply `ODISHA(21)` | `outlet.state_code` / `invoice.place_of_supply_state_code` |
| Receiver / Consignee block | `customer` |
| Description, HSN, Qty, Rate, Basic Price, Taxable, GST%, CGST, SGST, Amount | `invoice_line` |
| Total in words | derived from `total_paise` |
| Payment block (10 columns) | `payment` rows, one per mode |
| Bank details | `outlet` |
| ISD Name (the brand rep) | `sale_request.rep_user_id` → `user.name`, `brand.name` |
| Delivered From: SHOP 11 | `outlet.code` |
| User: JAYANT (HO) | `invoice.billed_by_user_id` → `user.name` |

**Not reproduced, deliberately** — these are the defects found in the sample:
the merged "Tax Invoice cum Delivery Challan" (challan and invoice are separate
documents here), the truncated 25-character description, "Original For Receipient",
the missing supplier signature, and the absent reverse-charge declaration.

---

## Open questions

Each has a proposed default so brick 1 is not blocked. Your correction overrides it.

| # | Question | Proposed default |
|---|---|---|
| Q1 | Discount limit value | `outlet.discount_limit_paise`, owner-set, one value per outlet, changes logged. No global default shipped. |
| Q2 | Defective stock: reduce value when it fails, or when the brand credits? | Reduce at failure, to a separate `defective` valuation, and reverse only on the brand's credit note. Stock stops lying to you on day one. |
| Q3 | May a Samsung rep's phone **queue** a vivo unit? (The manager bills it either way — the word "bill" in the original question meant capture.) | Queueing is allowed — a shop sells what walks in. The entry carries the *selling* brand, so a vivo unit queued by a Samsung rep is flagged for the owner, not blocked. |
| Q4 | Is the claim deadline separate from the scheme validity window? | Yes. Separate columns, `valid_to` for the sale and `claim_deadline` for the paperwork. They are different dates and conflating them is how money is lost. |
| Q5 | May an outlet manager approve a scheme? | No. `manager` or `owner` only, matching the design's authority table. |
| Q6 | *(new, raised by the live invoice)* Must every accessory be serialised? | No. Serialised where a serial exists; counted by quantity in `stock_audit_line` otherwise. |
| Q7 | *(new)* What does "STOCK SHORT BILL" mean on the current paper? | Unknown. Needs your answer before brick 4 reproduces the template. |
| Q8 | *(new)* Does an unbilled queue entry release its IMEI, or hold it? | Releases at end of business day. The entry stays `pending` and keeps ageing; the unit returns to `in_stock` so it can be sold to the next customer. |
| Q9 | *(new)* What does **credit** mean as a payment mode — credit card, or customer credit (pay later)? | Credit card; the live invoice has a Card Type column. If it means pay-later, that is a receivable and a new entity. |
| Q10 | *(new)* Does the rep take payment routinely at capture, or only when the manager is absent? | Both allowed. Any cash he takes sits in `holding` until a manager receives it. |
| Q11 | *(new)* May the counter bill a delivery at month-end without the customer present? | **Corrected:** the invoice is raised without waiting for the customer, every day, not only at month-end. Only the printed copy waits for him. |
| Q12 | *(new)* Does the customer sign anything when the goods leave before the invoice? | Yes — the challan signature on the rep's phone. Without it the goods left on nobody's word. |
| Q13 | *(new)* When a customer collects an invoice two years later, is it printed Original or Duplicate? | `Original` if no copy was ever handed over; `Duplicate` otherwise. Either way the number, date and amounts are unchanged. |
| Q14 | *(new)* The invoice template has a customer signature box. Who signs when the invoice is raised with the customer absent? | Left blank and signed on collection, with `customer_absent_at_billing` printed on the face of the invoice. Needs your decision before brick 4. |
