# cashkhata — metric definitions

**Brick 0.3.** Draft v0.1, for correction. Every number the console shows, defined once, with
its source and the traps that make it wrong. Brick 1's gate is that these tie to a
spreadsheet to the rupee, so an undefined metric is a number nobody can check.

---

## Rules for every metric here

1. **One definition, one place.** If the dashboard and a report disagree, one of them is not
   using this file.
2. **Money is paise, integers.** A metric is a sum of integers, never an average of averages.
3. **Every metric names its grain and its date field.** "Sales for August" is meaningless
   until it says *invoice date* or *delivery date*.
4. **A metric that cannot be reconciled is not shown.** A number with no check is a number
   that will be wrong for a year before anyone notices.

---

## Two dates, two different sales numbers

This is the single most important distinction in the file, and the most common way retail
dashboards lie.

| Concept | Date used | Means |
|---|---|---|
| **Invoiced sales** | `invoice.invoice_date` | The tax point. What GSTR-1 reports. |
| **Delivered sales** | `stock_unit.delivered_at` | Goods that physically left the shop. |

They differ whenever a customer takes the goods and collects the invoice later — which is a
normal, designed case here. Both numbers are correct; they answer different questions. The
console must label which one it is showing, on every screen, every time.

---

## 1 · Sales

| Metric | Definition | Source | Traps |
|---|---|---|---|
| Invoice count | Count of invoices with `status = issued` in the period | `invoice` | Cancelled invoices are excluded, never netted off |
| Gross sales value | Sum of `invoice.total_paise` | `invoice` | Includes tax. It is what the customer paid, not turnover |
| Taxable turnover | Sum of `invoice.taxable_paise` | `invoice` | This is the number that must equal GSTR-1, not gross |
| Average bill value | Gross sales value ÷ invoice count | derived | Meaningless if invoice count is 0 — show "—", not 0 |
| Units sold | Sum of `invoice_line.qty` | `invoice_line` | One IMEI is one unit; accessories carry their own serial |
| Sales by outlet / brand / category | Same sums, grouped | `invoice_line` → `sku` → `model` → `brand` | Brand comes from the **product**, never from the rep |
| Discount given | Sum of `invoice_line.discount_paise` | `invoice_line` | **Needs a field that does not exist yet — see M1** |
| Discount % | Discount given ÷ (discount given + taxable turnover) | derived | Of the list basic price, not of the discounted one |
| Cancelled invoices | Count and value of `status = cancelled` | `invoice` | Shown separately, never subtracted silently |
| Walk-in share | Invoices with `sale_request_id IS NULL` ÷ invoice count | `invoice` | The health of the queue in one number |

---

## 2 · Tax

| Metric | Definition | Source |
|---|---|---|
| Output CGST / SGST / IGST | Sum of the three columns | `invoice` |
| Total output tax | CGST + SGST + IGST | `invoice` |
| Intra-state vs inter-state split | Grouped by `place_of_supply_state_code` vs `outlet.state_code` | `invoice` |
| Round-off total | Sum of `round_off_paise` | `invoice` |
| HSN summary | Taxable value and tax by HSN | `invoice_line` |

**Trap:** tax is reported by **invoice date**, never by delivery date and never by the date
the customer collected the paper. A bill raised on the 31st for goods delivered on the 29th
belongs to the month it was raised.

---

## 3 · Margin — told honestly

| Metric | Definition | Source |
|---|---|---|
| Gross margin | Sum of (`invoice_line.taxable_paise` − `stock_unit.cost_paise` × qty) | `invoice_line` → `stock_unit` |
| Dealer scheme share | Sum of `scheme_application.dealer_share_paise` | `scheme_application` |
| **Net margin** | Gross margin − dealer scheme share | derived |
| Net margin % | Net margin ÷ taxable turnover | derived |
| Company share receivable | Sum of `scheme_application.company_share_paise` | `scheme_application` |

**The rule this file exists to enforce:** company share is **not** margin. It is a receivable
you have to claim, and it may never be credited. Any screen that adds it into profit is
lying, however good it looks.

---

## 4 · Schemes and claims

| Metric | Definition | Source |
|---|---|---|
| Scheme discount applied | Sum of `scheme_application.total_discount_paise` | `scheme_application` |
| Claimed | Sum of `claim.amount_claimed_paise` where status ≥ submitted | `claim` |
| Credited | Sum of `claim.credited_paise` | `claim` |
| **Claimed but not received** | Claimed − credited | derived |
| **Not claimed, past deadline** | Sum of `company_share_paise` with no claim, where `deadline_date < today` | `scheme_application` |
| Claim ageing | Buckets on `submitted_at`: 0–30, 31–60, 61–90, 90+ days | `claim` |

Those last two are the metrics that matter. Everything else about schemes is decoration.

---

## 5 · Cash and custody

| Metric | Definition | Source |
|---|---|---|
| Cash collected | Sum of `payment.amount_paise` where mode = cash | `payment` |
| Cash declared | Sum of `cash_handover.declared_paise` | `cash_handover` |
| Cash received by a manager | Sum of `received_paise` | `cash_handover` |
| **Cash in holding** | Declared − received, where state = holding | `cash_handover` |
| Cash variance | Sum and count of `variance_paise ≠ 0` | `cash_handover` |
| Cash deposited | Sum of deposits | `cash_handover` |
| Cash expenses | Sum of `cash_expense.amount_paise` | `cash_expense` |
| Cash expected at close | Collected − expenses − deposited | derived |
| Payment mix | Cash / card / UPI / finance / credit, by value | `payment` |
| Finance down-payments | Sum of `down_payment_paise` | `payment` |

**Trap:** cash in holding is a **liability**, not an asset. It is money the shop cannot use
and someone is carrying. It gets its own line on the dashboard, in red, with a name attached.

---

## 6 · Credit

| Metric | Definition | Source |
|---|---|---|
| Credit granted | Sum of `credit_entry.principal_paise` in period | `credit_entry` |
| Outstanding | Sum of `outstanding_paise` | `credit_entry` |
| Overdue | Outstanding where `due_date < today` | `credit_entry` |
| Ageing | 0–30, 31–60, 61–90, 90+ days past due | `credit_entry` |
| Limit utilisation | Per customer: outstanding ÷ `credit_limit_paise` | `credit_entry`, `customer` |
| Written off | Sum where status = written_off | `credit_entry` |

---

## 7 · Stock

| Metric | Definition | Source |
|---|---|---|
| Units by state | Count per `stock_unit.state` | `stock_unit` |
| Stock value at cost | Sum of `cost_paise` where state = in_stock | `stock_unit` |
| Stock value at MRP | Sum of `sku.mrp_paise` where state = in_stock | `stock_unit` → `sku` |
| **Delivered but unbilled** | Units `sold` with no invoice line, count and value | `stock_unit` |
| Stock ageing | Days since `received_at`, bucketed | `stock_unit` |
| Dead stock | In stock, unsold, past 90 days | `stock_unit` |
| Audit variance | Sum and count of `variance` from approved audits | `stock_audit_line` |

**Trap:** stock value at cost is **not** profit foregone when a unit is written off. A
write-off removes an asset; it does not create a loss in the margin calculation. Mixing them
double-counts the loss.

---

## 8 · Operations and the queue

| Metric | Definition | Source |
|---|---|---|
| Captured | Count of `sale_request` in period | `sale_request` |
| Billed | Count with status = billed | `sale_request` |
| Cancelled | Count with status = cancelled | `sale_request` |
| Pending | Count with status = pending | `sale_request` |
| Conversion | Billed ÷ captured | derived |
| Median age of pending | Median(`now` − `created_at`) | `sale_request` |
| Aged 2–3 days / 7+ days | Count in each band | `sale_request` |
| Time to bill | Median(`billed_at` − `created_at`) | `sale_request` |
| Cross-brand captures | Captures where the product brand ≠ the rep's brand | `sale_request_line` → `sku` |

---

## 9 · People

| Metric | Definition | Source |
|---|---|---|
| Captures per rep | Count by `rep_user_id` | `sale_request` |
| Value per rep | Sum of billed value by rep | `sale_request` → `invoice` |
| Rep conversion | Billed ÷ captured, per rep | derived |
| Discount usage by approver | Sum of approved discounts by `approved_by` | `discount_approval` |
| Bills above the brand limit | Count where discount % > `discount_limit.limit_bp` | `invoice_line`, `discount_limit` |
| Duty-grant actions | Count of events with `duty_grant_id` set | `event` |

**Trap:** a rep's value is attributed to the **sale he captured**, not to the brand he works
for. A Samsung rep who queues a vivo phone counts for the vivo sale, and the vivo rep still
sees it in his own stock report.

---

## Reconciliation gates

Five checks. If any fails, the dashboard is wrong and no screen should be trusted.

| # | Check | Must equal |
|---|---|---|
| R1 | Sum of `invoice.total_paise` for a month | The month's GSTR-1 total invoice value |
| R2 | Taxable + CGST + SGST + IGST + round-off, summed over invoices | Sum of `total_paise`, to the paise |
| R3 | Cash collected in a day | Cash received + cash in holding + cash deposited + **cash expenses** |
| R4 | Stock value at cost, opening + receipts − COGS − write-offs ± audit variance | Stock value at cost, closing |
| R5 | Count of invoices | Count of invoice numbers consumed in `number_series` |

R5 is the quiet one: it catches a bill that was numbered and never saved.

---

## Deliberately not metrics

- **"Profit" including unclaimed company share.** A receivable that may be rejected is not
  profit.
- **Stock value at MRP shown as an asset.** MRP is a wish; cost is what you paid.
- **Average of daily averages.** Sum the paise, then divide once.
- **Anything computed from the phone's clock.**

---

## Open questions

| # | Question | Why it matters |
|---|---|---|
| M1 | `invoice_line` has no **pre-discount list price**. Without it, "discount given" cannot be computed at all. Add `list_price_incl_tax_paise` and `discount_paise` to every line? | This is a missing field, not a missing report. It has to be fixed in 0.1 before brick 1. |
| M2 | There is **no credit note or sales return** entity anywhere. Can a customer return a phone? If yes, that is a new document with its own series, its own GST treatment and its own stock state. | Returns are the one thing every retail system gets asked for and this one cannot do. |
| M3 | Does the dashboard default to **invoiced** or **delivered** sales? | They differ by design. My default: invoiced, with delivered shown beside it. |
| M4 | Is a day's business a calendar day, or does it close at a set time after midnight? | `day_close` implies a business day; metrics must use the same boundary or the two will never tie. |
