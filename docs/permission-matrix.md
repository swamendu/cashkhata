# cashkhata — permission matrix

**Brick 0.4.** Draft v0.1, for correction. Every capability, every role, and the rules the
server enforces regardless of what a screen chooses to show.

---

## The one rule above all others

**A permission is enforced by the server, per event.** Hiding a button is a courtesy to the
user, not a control. If the console can be made to send an event, the server must still
refuse it.

Every event in 0.2 is checked against this table at the moment it is recorded.

---

## Roles

| Role | Scope | Nature |
|---|---|---|
| **owner** | all outlets | Absolute. Sets limits, approves everything, sees everything. |
| **manager** | several outlets | The approver. Runs the chain, not a counter. |
| **outlet_manager** | one outlet | Bills, takes payment, runs the counter. **Never an approver.** |
| **duty_manager** | one outlet, ≤12 hours | A time-boxed elevation of the outlet manager. Actions tagged. |
| **stock_auditor** | assigned outlets, stock only | Counts shelves. No money, no bills, no customer data. |
| **data_entry** | one or more outlets | Enters schemes, files claims. Creates no money movement. |
| **brand_rep** | own captures | Captures sales for one brand. Bills nothing, approves nothing. |

---

## Legend

| Symbol | Means |
|---|---|
| **Y** | may do it |
| **—** | may not |
| **O** | only on records he created |
| **R** | may request; someone else approves |
| **L** | may, within the owner-set limit for that brand |
| **D** | only while a duty grant is live, and the action is tagged with it |

---

## The matrix

### People and access

| Capability | Owner | Manager | Outlet mgr | Duty mgr | Auditor | Data entry | Rep |
|---|---|---|---|---|---|---|---|
| `user.create` | Y | R | — | — | — | — | — |
| `user.revoke` | Y | R | — | — | — | — | — |
| `user.outlet_scope` | Y | — | — | — | — | — | — |
| `duty.grant` | Y | Y | — | — | — | — | — |
| `device.pair` | Y | Y | Y | — | — | — | — |
| `role.view` | Y | Y | Y | Y | Y | Y | Y |

### Discount and authority

| Capability | Owner | Manager | Outlet mgr | Duty mgr | Auditor | Data entry | Rep |
|---|---|---|---|---|---|---|---|
| `discount.set_limit` | Y | — | — | — | — | — | — |
| `discount.apply` | Y | Y | L | L·D | — | — | R |
| `discount.approve` | Y | Y | — | — | — | — | — |
| `gift.authorise` | Y | Y | — | — | — | — | — |
| `price.change` | Y | — | — | — | — | — | — |

### Capture

| Capability | Owner | Manager | Outlet mgr | Duty mgr | Auditor | Data entry | Rep |
|---|---|---|---|---|---|---|---|
| `sale.capture` | Y | Y | Y | Y·D | — | — | Y |
| `sale.cancel` | Y | Y | Y | Y·D | — | — | O |
| `sale.view_all` | Y | Y | Y | — | — | — | — |
| `sale.view_own` | Y | Y | Y | Y | — | — | O |

### Challan

| Capability | Owner | Manager | Outlet mgr | Duty mgr | Auditor | Data entry | Rep |
|---|---|---|---|---|---|---|---|
| `challan.issue` | Y | Y | Y | Y·D | — | — | Y |
| `challan.void` | Y | Y | — | — | — | — | — |

### Billing

| Capability | Owner | Manager | Outlet mgr | Duty mgr | Auditor | Data entry | Rep |
|---|---|---|---|---|---|---|---|
| `invoice.issue` | Y | Y | Y | Y·D | — | — | — |
| `invoice.cancel` | Y | Y | R | — | — | — | — |
| `invoice.print` | Y | Y | Y | Y·D | — | — | — |
| `invoice.mark_handed_over` | Y | Y | Y | Y·D | — | — | — |
| `number.inspect` | Y | Y | — | — | — | — | — |

### Money

| Capability | Owner | Manager | Outlet mgr | Duty mgr | Auditor | Data entry | Rep |
|---|---|---|---|---|---|---|---|
| `payment.collect` | Y | Y | Y | Y·D | — | — | * |
| `payment.reverse` | Y | Y | — | — | — | — | — |
| `cash.declare` | — | — | — | — | — | — | Y |
| `cash.receive` | Y | Y | Y | — | — | — | — |
| `cash.deposit` | Y | Y | Y | — | — | — | — |
| `cash.variance.note` | Y | Y | Y | — | — | — | — |
| `day.open` | Y | Y | Y | Y·D | — | — | — |
| `day.close` | Y | Y | Y | — | — | — | — |
| `month.close` | Y | Y | — | — | — | — | — |

`*` The rep may take money **only when no manager is present**, and the event records that
fact. It is the one place a rep touches cash, and the console sees it immediately.

### Credit

| Capability | Owner | Manager | Outlet mgr | Duty mgr | Auditor | Data entry | Rep |
|---|---|---|---|---|---|---|---|
| `credit.set_limit` | Y | — | — | — | — | — | — |
| `credit.grant` | Y | Y | Y | Y·D | — | — | — |
| `credit.payment_receive` | Y | Y | Y | Y·D | — | — | — |
| `credit.write_off` | Y | — | — | — | — | — | — |

### Stock

| Capability | Owner | Manager | Outlet mgr | Duty mgr | Auditor | Data entry | Rep |
|---|---|---|---|---|---|---|---|
| `stock.receive` | Y | Y | Y | — | — | — | — |
| `stock.import` | Y | Y | — | — | — | — | — |
| `stock.mark_defective` | Y | Y | Y | Y·D | Y | — | — |
| `stock.rtv_send` | Y | Y | Y | — | — | — | — |
| `stock.write_off` | Y | R | — | — | — | — | — |
| `stock.audit_start` | Y | Y | Y | — | Y | — | — |
| `stock.audit_count` | Y | Y | Y | — | Y | — | — |
| `stock.audit_approve` | Y | Y | — | — | — | — | — |
| `stock.view` | Y | Y | Y | Y | Y | — | Y (own brand) |

### Schemes and claims

| Capability | Owner | Manager | Outlet mgr | Duty mgr | Auditor | Data entry | Rep |
|---|---|---|---|---|---|---|---|
| `scheme.draft` | Y | Y | — | — | — | Y | — |
| `scheme.approve` | Y | Y | — | — | — | — | — |
| `scheme.withdraw` | Y | Y | — | — | — | — | — |
| `scheme.apply` | Y | Y | Y | Y·D | — | — | — |
| `claim.file` | Y | Y | Y | — | — | Y | — |
| `claim.record_credit` | Y | Y | — | — | — | Y | — |
| `claim.reject_note` | Y | Y | — | — | — | — | — |

### Reports and exports

| Capability | Owner | Manager | Outlet mgr | Duty mgr | Auditor | Data entry | Rep |
|---|---|---|---|---|---|---|---|
| `report.sales` | Y | Y | Y | — | — | — | — |
| `report.margin` | Y | Y | — | — | — | — | — |
| `report.cash` | Y | Y | Y | — | — | — | — |
| `report.credit` | Y | Y | — | — | — | — | — |
| `report.stock` | Y | Y | Y | Y | Y | — | — |
| `report.people` | Y | Y | — | — | — | — | — |
| `export.data` | Y | Y | — | — | — | — | — |
| `export.customer_data` | Y | — | — | — | — | — | — |

---

## Separation of duties

These are not preferences. Each one closes a specific way to steal or to hide a loss.

| Rule | Why |
|---|---|
| The outlet manager **never approves** — not a discount, a scheme, a variance, a credit limit or a write-off | He is the one who benefits from the loophole, and he is the one who would be trusted to catch it |
| Whoever **counts** the stock cannot **approve** the variance | Otherwise a shortage is a one-person decision |
| Whoever **enters** a scheme cannot **approve** it | An invented scheme is a discount with a paper trail that looks legitimate |
| Whoever **collects** cash cannot **receive** it into the bank | The handover needs two people, or it is not a handover |
| `credit.write_off` is the owner's alone | Writing off a debt is giving away money |
| `export.customer_data` is the owner's alone | Customer names and numbers leave the shop only on his word |

---

## Duty manager

Not a role so much as a loan of one.

- Granted by a **manager or the owner**, never by the outlet manager himself.
- Maximum 12 hours, then auto-revoked by the server, not by the app.
- Every action taken under it carries `duty_grant_id` and prints as **duty** in the audit.
- It never carries an approval right. A duty manager can bill and take payment; he cannot
  approve a discount, close a month, or touch credit limits.
- Revoking it mid-shift takes effect on the next event, not the next login.

---

## Stock auditor

The narrowest role, and deliberately so:

- Sees stock screens only. No money, no bills, no margin.
- Sees serials, models and counts — **not** customer names, even on sold units.
- Can start an audit and count it. Cannot approve it.
- Cannot see prices. A count is a count.

---

## Brand rep

- Sees his own captures, and his brand's stock.
- Sees sales of **his brand's units** even when another rep captured them — that is his
  stock, and he is entitled to know it moved.
- Cannot see another brand's stock, price or schemes.
- Cannot see another rep's customer.
- Bills nothing, approves nothing, numbers nothing.

---

## Open questions

| # | Question | Assumed |
|---|---|---|
| P1 | May the outlet manager **receive** cash from a rep, or must a manager above? | Yes — he is the one at the counter. Otherwise the chain stalls whenever the manager is out. |
| P2 | Who may **cancel an invoice**? | Manager above or owner. The outlet manager may only request it. A cancelled invoice is a tax event. |
| P3 | May a **duty manager** apply a discount within the brand limit? | Yes, tagged, and only within the limit. No approvals. |
| P4 | May a **stock auditor** see customer names on sold units? | No. Serials and counts only. |
| P5 | Is a **two-person rule** needed for write-offs above a value? | Assumed yes above a threshold you set, since a write-off is the easiest way to hide a stolen handset. |
