# cashkhata — handover brief

A fresh session can start from this file alone. Written 26 Nov 2026.

---

## 0. What this is, and what it is not

**cashkhata** is a new product: a multi-outlet retail system for consumer electronics, with three parts.

```
   Android capture app  ──┐
   (brand sales reps)     │
                          ├──►  SERVER  ◄──►  WEB CONSOLE
   Web console  ──────────┘     (one truth)     (PC / tablet / phone)
```

**It is not PenKhata.** PenKhata (`swamendu/penkhata`) is an existing single-shop Android till that
stays in service and keeps shipping. cashkhata borrows some of its logic — GST maths, PDF layout, XLSX
writer — deliberately, by porting it, not by inheriting a 3,500-line single file.

---

## 1. The rule the whole design rests on

**A brand sales rep captures a sale. The outlet manager bills it.**

Only the counter issues invoice numbers, so numbering can never collide — which removes reserved
blocks, provisional bills, and every GST question from a rep's phone.

## 2. The three parts

| Part | Who | What it is |
|---|---|---|
| **Console** | Owner, manager, outlet manager, duty manager, stock auditor | Responsive web app (PWA). Bills, takes payment, closes the day, runs audits, approves |
| **Capture app** | Brand sales reps (Samsung, OPPO, vivo, OnePlus, Motorola, Voltas …) | Android. Captures the sale, reserves the IMEI, prints the delivery challan, declares cash custody |
| **Server** | Nobody directly | Identity, roles, outlets, events, invoice numbering, sync, audit trail |

## 3. Design already settled

Full text in `docs/system-design.md`; the PDF carries the three flowcharts.

- **Numbering** — one series per outlet (`MOBMAN/S11/00001`), issued by the server at billing
- **Three dates** — challan date, delivery date, invoice date. Warranty runs from *delivery*
- **Request lifecycle** — `PENDING → BILLED / CANCELLED`; never expires, it ages (2–3 days amber,
  7+ days red on the owner's exceptions)
- **Month-end** — countdown from the 25th; a challan raised on the last day must be billed that day
- **Cash custody** — collected → handover (rep declares) → received (manager acknowledges) → deposited;
  mismatch flagged, never silently accepted
- **Stock states** — in stock · reserved · sold · defective/DOA · with brand (RTV) · out for service ·
  written off; the IMEI never loses its identity
- **Schemes** — three amounts wearing one label: invoice discount, company share (a receivable you must
  claim), dealer share (margin forgone, recorded per bill). Claim ledger with ageing
- **Authority** — the outlet manager is never an approver; discounts are owner or manager-above only
- **Connectivity** — online only. A disconnection saves nothing: the customer waits, or the details go
  to a local notepad and a fresh queue entry is created when the line returns
- **Duty manager** — granted by manager or owner, end of shift, max 12 hours, auto-revoked, actions tagged

## 4. The build plan

| # | Brick | Gate |
|---|---|---|
| 0.1 | Entity schema (document) | The user reads and corrects it |
| 0.2 | Event catalogue | — |
| 0.3 | Metric definitions | Numbers agreed before code |
| 0.4 | Permission matrix | — |
| 0.5 | Sync contract | — |
| 0.6 | Screen inventory | — |
| 1 | Server skeleton + seed data | Numbers verified against a spreadsheet |
| 2 | Console shell, login, role landing pages | Each role sees a different home |
| 3 | Owner dashboard (read-only) | Matches to the rupee |
| 4 | **Queue + billing — the heart** | A captured sale billed in under a minute |
| 5 | Cash custody + day-close | Handover and deposit move the numbers |
| 6 | Stock workspace + audit | A shelf counted, variance approved |
| 7 | Schemes + claim ledger | ₹2,200 becomes a receivable |
| 8 | Capture app rebuilt thin | Capture on phone, bill on console |
| 9 | Failure recovery, idempotency and the notepad (online only — no offline capture) | Internet pulled mid-bill |
| 10 | Reports and exports | Installation Register, GSTR-1, margin, claims |
| 11 | Rollout outlet by outlet | — |

**Next action: brick 0.1 — the entity schema, as a document, not code.**

## 5. Open questions blocking the spec

1. The discount limit value (only the owner sets it).
2. Defective stock: reduce value the day it fails, or when the brand credits?
3. May a Samsung rep bill a vivo phone at all?
4. Is the claim deadline separate from the scheme validity window?
5. May an outlet manager approve a scheme, or only a manager above / the owner?

## 6. What can be borrowed from PenKhata, and how

| Worth porting | Where it lives | Note |
|---|---|---|
| GST maths (IGST vs CGST/SGST, discounts, round-off) | `MainActivity.kt` | Port to a shared module, with tests |
| PDF invoice layout and drawing | same file | The geometry is proven; the code needs splitting |
| XLSX writer (no library, plain zip + XML) | same file | Small and dependency-free |
| Installation Register column set | same file | The 22 columns are already right |
| Master data shapes (brand, model, SKU, unit) | same file | The relationships are settled |

**Do not port**: the single-file structure, the SharedPreferences-based state, the local-only numbering,
or the role labels (they are not identities).

## 7. Constraints

- One test phone, no laptop, no budget for paid services. Anything requiring hardware, a PC build or a
  subscription must be free or produced through GitHub Actions.
- Customer names are personal data: never in filenames or shared text.
- The user tests every build on a real device and reports with screenshots. Keep replies short and state
  what was verified and what was not.

## 8. Documents with this brief

- `cashkhata-system-design.pdf` — the design with three flowcharts, including schemes
- `docs/system-design-deck.html` — a 14-slide deck (← → to navigate, F for full screen; the download
  button exports to PPTX or PDF)
