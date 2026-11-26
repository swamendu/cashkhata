# cashkhata — screen inventory

**Brick 0.6.** Draft v0.1, for correction. Every screen, which role lands on it, what it must
show, and what it must never show. The last design brick before code.

Two surfaces: the **console** (responsive PWA, counter tablet or phone) and the **rep's
Android app**. Same server, same events, different jobs.

---

## The rule for every screen

A screen may only show what its role's capabilities allow in the permission matrix (0.4), and
it must show the **date basis** of every money figure — invoiced or delivered (0.3). A number
without its basis is a number that will be argued about.

---

## Landing pages

The gate for brick 2: **each role lands somewhere different.** The role decides the home, not
the other way round.

| Role | Lands on | Because |
|---|---|---|
| Owner | Chain dashboard — today | He runs eleven outlets, not one counter |
| Manager | Multi-outlet dashboard — today | Same, for his outlets |
| Outlet manager | **The queue** | His job is the customer standing in front of him |
| Duty manager | The queue, marked "duty" | Same job, borrowed for a shift |
| Stock auditor | Audit workspace | Counting is the whole job |
| Data entry | Scheme workspace | Circulars in, claims out |
| Brand rep | Capture | One tap to a new sale |

---

## Console

### Entry and recovery

| # | Screen | Role | Must show | Actions |
|---|---|---|---|---|
| C-01 | Login | all | Phone + PIN, outlet, device name | Sign in |
| C-02 | **In-flight recovery** | OM, manager | The unknown bill: customer, amount, time, and whether the server has it | Retry · Look it up · Confirm and re-bill |
| C-03 | Notifications | all | What needs this person, unread first | Open · mark read |

C-02 is the screen nobody builds and everybody needs. It must appear on its own when a bill's
outcome is unknown — not buried in a menu.

### The counter — the heart

| # | Screen | Role | Must show | Actions |
|---|---|---|---|---|
| C-04 | **Queue** | OM, duty | Pending entries, oldest first; customer, product, serial, amount, age; amber at 2 days, red at 7 | Search by phone · open · cancel |
| C-05 | Queue entry | OM, duty | Everything the rep captured, and what the customer must confirm: product, IMEI, price, payment intent | Verify with customer · bill · cancel |
| C-06 | **Billing** | OM, duty | Lines with tax, discount and scheme; totals; the running invoice total | Edit price within limit · apply scheme · take payment · issue |
| C-07 | Payment | OM, duty | Mode per row: cash, card, UPI, finance, credit. Split allowed. UTR / auth / loan fields appear per mode | Add a mode · confirm |
| C-08 | Invoice issued | OM, duty | Number, date, totals, "Original for Recipient" | Print · mark handed over · WhatsApp / SMS |
| C-09 | Customer lookup | OM, duty | One result for a phone: name, past bills, credit limit, outstanding | Open · start a bill |
| C-10 | Walk-in bill | OM, duty | Billing without a queue entry — the fallback when a rep was not there | Same as C-06, no entry |

**The brick 4 gate lives in C-04 → C-08:** a captured sale billed in under a minute. Six
interactions, no more — search, select, verify, pay, issue, print. If it takes seven, the
design is wrong, not the operator.

### Cash and the day

| # | Screen | Role | Must show | Actions |
|---|---|---|---|---|
| C-11 | Cash custody | OM, manager | Handovers declared by reps, what is held, what was received, variance | Receive · note variance · deposit |
| C-12 | Cash expenses | OM, manager | Money out of the box today, by head, with receipts | Add expense |
| C-13 | Day close | OM, manager | Collected − expenses − deposited = expected; counted; variance; unbilled deliveries | Close day · reopen (manager) |

### Stock

| # | Screen | Role | Must show | Actions |
|---|---|---|---|---|
| C-14 | Stock workspace | OM, manager, auditor | Units by state, with serial, model, age, value | Filter · open unit |
| C-15 | Unit timeline | all stock roles | Every state change, who and when, the document that caused it | — |
| C-16 | Receive / import | OM, manager | XLSX upload, column mapping, rows failed with reasons | Import · correct |
| C-17 | Transfers | OM, manager | Outgoing and incoming, in transit, disputed | Request · dispatch · receive · dispute |
| C-18 | Audit session | auditor, OM | Scope, units expected, scanned so far, unexplained count | Scan · pause · submit |
| C-19 | **Variance review** | auditor | Each difference and its four checks: elsewhere? delivered-unbilled? in service? in transit? | Resolve · open incident |
| C-20 | Incident | owner, auditor | The unit, the value, who was on the floor, the investigation, police / insurance reference | Explain · write off (owner) |

C-19 is where a shortage stops being a number and becomes a decision. It must offer the four
checks as buttons, not as a free-text reason — otherwise every shortage becomes "unknown".

### Schemes and claims

| # | Screen | Role | Must show | Actions |
|---|---|---|---|---|
| C-21 | Schemes | all money roles | Brand, code, type, validity, claim deadline, slabs, status | Open |
| C-22 | Scheme entry | data entry, manager | The circular beside the form: scope, slabs per payment mode, stacking rule | Save draft · submit for approval |
| C-23 | Scheme approval | manager, owner | What is being approved, by whom it was entered, what it costs | Approve · reject |
| C-24 | Claims | data entry, manager, owner | Five numbers that differ: applied, claimed, credited, claimed-not-received, not-claimed-past-deadline | File · record credit note |
| C-25 | Claim detail | same | Each application in the claim, the deadline, the credit note | Submit · record outcome |

### Credit

| # | Screen | Role | Must show | Actions |
|---|---|---|---|---|
| C-26 | Credit ledger | manager, owner | Outstanding, overdue, ageing buckets, per customer | Open customer |
| C-27 | Customer credit | owner, manager | Limit, utilisation, every entry, every payment | Change limit (owner) · receive payment · write off (owner) |

### Reports

| # | Screen | Role | Must show |
|---|---|---|---|
| C-28 | Sales and tax | owner, manager, OM | Invoiced vs delivered, by day / outlet / brand / category; GSTR-1 view by invoice date |
| C-29 | Margin | owner, manager | Gross, dealer share, **net**, company share receivable shown separately |
| C-30 | Stock | owner, manager, OM, auditor | Value at cost, ageing, dead stock, audit variance history |
| C-31 | Claims ageing | owner, manager, data entry | The money you have not chased |
| C-32 | People | owner, manager | Captures and conversion per rep, discount usage per approver, duty-grant actions |
| C-33 | Exceptions | owner, manager | Unbilled deliveries, aged queue, cash in holding, overdue claims, missing stock |

C-33 is the owner's real home screen, and the one that earns the system its keep.

### Administration

| # | Screen | Role | Must show |
|---|---|---|---|
| C-34 | Users and roles | owner, manager (request) | Who exists, their role, their outlet scope |
| C-35 | Duty grants | owner, manager | Who is elevated, until when, what they did |
| C-36 | Devices | owner, manager, OM | Paired phones, last seen, unpair |
| C-37 | Discount limits | owner | Per brand, per registration, effective from, who advised |
| C-38 | Outlets and registrations | owner | The eleven outlets, four GSTINs, number series per outlet |
| C-39 | Event log | owner | Any entity's full history, append-only |

---

## Android — the rep's app

| # | Screen | Must show | Actions |
|---|---|---|---|
| A-01 | Pairing | A QR code from the console | Scan |
| A-02 | Login | Phone + PIN | Sign in |
| A-03 | Home | Today's captures, billed and pending; one big Capture button | Capture · open |
| A-04 | Capture · customer | Name, phone, and whether this customer already exists | Next |
| A-05 | Capture · product | Brand's models; scan the serial to pick the unit; shows if it is already held | Scan · pick |
| A-06 | Capture · price | Price quoted, discount within limit or a request, payment intent | Next |
| A-07 | Capture · review | Everything, and a plain warning that the counter bills it | Send to queue |
| A-08 | My queue | Each entry and its state: pending, billed, cancelled, and who billed it | Open |
| A-09 | Challan | Issue and send: WhatsApp, SMS or print | Send |
| A-10 | Cash holding | Declare money held against a queue entry; states it plainly as a liability | Declare · hand over |
| A-11 | My brand stock | Units in stock for his brand, with serials | Search |
| A-12 | Sales of my stock | What sold, including sales captured by another rep | Open |
| A-13 | Scan for audit | Scan serials; each one answers present / not here | Scan |
| A-14 | Notepad | Local scratch when the line is down; a warning that nothing is saved | Create capture from note · delete |

**A-07 must be honest.** The rep's last screen says the sale is *not billed* and the customer
must go to the counter. A screen that implies a completed sale is how a customer walks out
believing he is done.

**A-12 is your Q3 answer made visible:** a rep sees his brand's units sold by anyone.

---

## What each role must never see

| Role | Never |
|---|---|
| Outlet manager | Margin, credit write-off, customer export, other outlets' cash |
| Duty manager | Any approval screen; anything outside his shift's outlet |
| Stock auditor | Money anywhere — prices, bills, cash, margin — and customer names |
| Data entry | Money movement of any kind; no cash, no credit, no write-off |
| Brand rep | Another brand's stock, prices or schemes; another rep's customer; any invoice |
| Manager | Credit write-off, customer export, discount limits (owner only) |

---

## Screen states that must exist

Every screen needs four states, and the third is the one that gets forgotten:

1. **Empty** — "no pending entries", not a blank table.
2. **Loading** — with the action disabled, not a spinner over a live button.
3. **Unknown** — the server did not answer. This is C-02, and it must never look like success.
4. **Refused** — the server said no, with the reason in plain words.

---

## Open questions

| # | Question | Assumed |
|---|---|---|
| N1 | Does the counter work on a tablet, a phone, or both? | Both — the billing screen is designed for a 10-inch tablet first and reflows to a phone. |
| N2 | Is there a printed queue token for the customer? | No. The customer gives his phone number, per your flow. |
| N3 | Does the invoice print from the console directly, or via a print service? | Direct to a thermal or A4 printer on the counter's network. Needs confirming against your hardware. |
| N4 | Should the rep's app show the customer's past purchases? | No. He needs the phone number and name, not a history. |
