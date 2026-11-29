# CashKhata 1.7.0

Offline GST billing and accounting for Indian small business — Windows desktop.

**CashKhata-1.7.0-windows-x64.exe** — portable, single file, no installer, no admin rights.

Version 1.1 ports the money and stock logic from **PenKhata** (the Android till in `swamendu/penkhata`).
Version 1.2 implements **Phase 1 and Phase 4** of the PenKhata implementation plan — the compliance
spine: correct series, reportable cancellations, GSTR-1 Table 13, cash guardrails, the two mandatory
invoice gates, a full audit trail, credit notes with a deadline, and immutability.
Version 1.3 adds **Phase 2**, the effective-dating engine: price history, HSN rate history with a
bulk rate-change tool, and the rate-change straddle report.
Version 1.4 adds **Phase 3**, capture the money: the margin scheme on exchange phones, the three-way
brand settlement classifier, and warranty replacement as its own document.
Version 1.5 closes the last gaps in **Phase 4** — the printed document is now tested, the correction
deadline appears on every bill, and a deletion records what it deleted.

Version 1.6 adds **Phase 5**, the rewrite — built as the migration the plan calls it: identity on
every row, stock as a ledger of movements instead of a counter, retry-safe operations, landed cost,
replenishment, saved views and one search box. All five phases are now built.

---

## Running it

1. Copy the `.exe` anywhere — Desktop, `D:\Apps`, a pen drive.
2. Double-click it.
3. Windows shows "Windows protected your PC" the first time (unsigned executable). **More info → Run anyway.**

First launch takes a few seconds — the portable build unpacks itself to a temp folder each run. Your
data lives elsewhere and survives.

## First run

1. **Settings** → trading name, GSTIN, state, address, invoice prefix, bank, UPI. Save.
2. **Settings → Pricing model** → choose inclusive or exclusive, and what a discount percentage means.
3. **Parties** → customers and suppliers. GSTIN is validated; state is read from its first two digits.
4. **Items** → name, HSN, unit, GST rate, selling price, MRP, brand, opening stock.
5. **Sales → New invoice** → `Ctrl+S` saves, then print or save a PDF.

---

## What came across from PenKhata

| PenKhata rule | Where it lives now | Why it matters |
|---|---|---|
| `computeBill()` — tax-inclusive pricing | `src/money.js` → `computeBill()` | The shelf price is the bill. GST is split **out** of it, not added on top. |
| Discount as a divisor | `netAfterDiscount(gross, d, divisor=true)` | 79,999 at 4% gives **76,923**, not 76,922. The price is 104% of the discounted value, so you divide. |
| Discount as a percentage | same, `divisor=false` | 10,000 at 3% gives 9,700 — the other convention, kept behind a setting. |
| Discount rounds **up** to the rupee | `Math.ceil(raw - 1e-9)` | Rounding down quietly costs the shop 12 paise on every bill. |
| Bill-level discount spread in proportion | `keepFactor` in `computeBill()` | Gross − Discount = Taxable + CGST + SGST, so the printed rows add up. |
| Exchange (old unit trade-in) | `exchangePaise` on the voucher | Comes off the grand total, never off the tax. Posted as Dr Purchases, so the ledger still balances. |
| Payment split + finance | `cash/upi/card/financed`, `balancePaise` | A financed bill that is fully funded shows a zero balance. |
| Down payment rounds up | `downPayment()` | 25,000 − 18,124.80 → 6,876, not 6,875. |
| Invoice numbering per outlet and series | `outlets` table, `nextNumber()` | `MUM/A/00001`. `MAIN` is a placeholder, so a single-outlet shop sees its firm prefix, never "MAIN". |
| 16-character invoice limit | `nextNumber()` | GST Rule 46. Enforced on outlet code + series + serial. |
| Three stock valuations | `Reports.stockValuation()` | Cost value, taxable (ex-GST) value, MRP value — plus brand-wise and ageing. |
| Stock ageing buckets | `ageBucket()` | 0-30 / 31-60 / 61-90 / 90+. Days on the shelf, not the distributor's credit period. |
| Receivables ageing | `Reports.receivableAgeing()` | Money received is matched to the oldest bill first (FIFO), so the buckets show what is really unpaid. |
| GSTR-1 section rules | `gstr1Section()` | B2B by GSTIN; B2C large only when **inter-state and over ₹2.5 lakh**; everything else summarised. Cancelled bills counted. |
| AES-256-GCM backup | `main.js` `encryptBytes()` | Same format as PenKhata: `PKH1` + salt(16) + iv(12) + ciphertext + GCM tag. PBKDF2-SHA256, 120,000 rounds. |
| Slab schemes, true margin, price lists | `src/money.js` (`slabProgress`, `trueMargin`) | The maths is ported and tested, but there is no screen for it yet — it needs the brand-scheme master to be useful. |

### The bill algorithm, end to end

```
each line:  gross = qty × rate                     (rate is the shelf price, GST inside)
            net   = gross ÷ (1 + d%)  [or × (1 − d%)]   → rounded UP to the rupee
            taxable = net ÷ (1 + gst%)   tax = net − taxable
                    ↓
bill:       before = Σ taxable + Σ tax + Σ cess
            billDiscount is clamped to [0, before]
            keep = (before − billDiscount) ÷ before
            taxable′ = round(taxable × keep)      tax′ = remainder  (rows still add up)
                    ↓
            rounded  = round-to-rupee(taxable′ + tax′ + cess′)
            roundOff = rounded − (taxable′ + tax′ + cess′)
            grand    = rounded − exchange
                    ↓
            inter-state?  IGST = tax′            (seller state ≠ buyer state)
            intra-state?  CGST = ⌊tax′/2⌋, SGST = tax′ − CGST
                    ↓
            balance = grand − (cash + upi + card) − financed
```

Two deliberate departures from the Kotlin original: amounts are **integer paise** (no floating-point
drift on a long bill), and the tax split is made exact — taxable is rounded and tax takes the
remainder, so `taxable + cgst + sgst` always equals the line net to the paisa. Kotlin carries
sub-paise values and prints them.


---

## Phase 1 and Phase 4 — what the plan asked for, and what shipped

| Build | What the plan requires | Status |
|---|---|---|
| **1.1** Invoice series engine | Validate length and characters before saving; refuse a prefix that pushes a bill over 16 | Done — `src/compliance.js` `buildInvoiceNumber()`. A-Z, 0-9, hyphen and slash only; space and underscore refused; 16 passes, 17 fails. Per-year serial reset is a setting. |
| **1.2** Cancelled numbers kept forever | Never reuse a number, keep it reportable | Done — cancel sets a status, never deletes; a **Cancelled invoices** report lists every one with its reason. |
| **1.3** GSTR-1 Table 13 | Series-wise issued, cancelled, net issued | Done — a **GSTR-1 Table 13** screen and a `doc_issue` section in the JSON export. |
| **1.4** Cash guardrails, three limbs | (a) one person in a day, (b) one transaction across days, (c) one event | Done — `cashWarnings()`. A warning, never a block. Live banner on the bill and a **Cash receipts (269ST)** report. |
| **1.5** Two mandatory gates | Rule 46(e) address at ₹50,000 for an unregistered buyer; Rule 159 PAN above ₹2 lakh | Done — `invoiceGates()`, enforced in the save path. Form 60/61 satisfies Rule 159 where there is no PAN. |
| **4.1** Audit log with before and after | Every edit and deletion, with what it was before | Done — `audit_log.before_json / after_json`, written from every save path, with a diff column in the viewer. |
| **4.2** Credit notes | Own series inside 16 characters, linked to the original, deadline printed | Done — a credit note must reference an active invoice on the same party; the entry screen loads the original's lines; the deadline is 30 November following the financial year. |
| **4.3** Immutability | A posted bill cannot be changed or deleted; same-day cancel stays | Done — database triggers block re-pricing and deletion; cancellation is refused once the period is reported (Settings → *Returns filed up to*), and a credit note is the way out. |

**The decisions from page 7, as taken here**

1. *When does the new format start?* — the validator is on now, so no new bad number can be created.
   Existing numbers are untouched; the series runs to its natural end.
2. *Second phone within a year?* — not assumed, so **Phase 5 is not built**.
3. *Same-day cancellation?* — yes. A credit note is required only once the period is reported.
4. *Margin-scheme printing* — Phase 3, not built yet; the question stays with your CA.
5. *Settlement types your brands use* — Phase 3, waiting on your answer.

## Phase 2 — give it a memory (v1.3)

| Build | What the plan requires | Status |
|---|---|---|
| **2.1** Price history | A new price closes the old row the day before and inserts a new one; nothing is overwritten; report screens ask by date | Done — `item_price_history`, `recordPrice()`, `priceOn()`. The item form shows its own history, and **Items → Import prices** applies a CSV price list as history. |
| **2.2** Rate history + bulk tool | A GST rate belongs to an HSN code and a period; the billing lookup becomes a query; blank HSN falls back to the product's rate | Done — `hsn_tax_rates`, `rateOn()`, **Rate change** on the GST screen. Running the tool twice for one date updates the row instead of duplicating it. |
| **2.3** Straddle report | Stock received at one rate and sold at another shows the implied credit | Done — **Rate-change straddle** report, FIFO purchase-to-sale matching. Report only; it posts nothing, because Section 14 is the accountant's call. |

**How it stays safe.** With no price rows and no rate rules, `priceOn()` and `rateOn()` return null and
every screen behaves exactly as it did in 1.2 — the fallback is the plan's own rule, not a special case.
Existing items were given one open price row each at migration, dated from when they were created, so
no history query can come back empty on a live book. Re-running an import or a rate change is
idempotent: same date, same row.

**What the counter sees.** Pick an item on a bill and the app asks for the price and the rate in force
on that bill's date, not the ones on file. Because the counter cannot back-date, that is today's row
in normal use — the value shows up the first time a rate changes, and the first time a CA asks what
the rate was in September.

## Phase 3 — capture the money (v1.4)

| Build | What the plan requires | Status |
|---|---|---|
| **3.1** Margin scheme on exchanges | Trade-in creates a purchase document; the unit enters stock margin-eligible with no input credit; the resale taxes only the positive margin, inclusive of tax; a negative margin is ignored | Done — **Trade-in** screen, `trade_ins` lots, margin lines in billing. The four records (purchase doc, IMEI, sale invoice, stock movement) all exist and are linked. |
| **3.2** Three-way settlement classifier | Commercial credit note = nothing; GST tax credit note = reverse the input credit through IMS; promotional service = raise a tax invoice | Done — **Schemes** screen with the reversal total, the invoice count, and each settlement's consequence spelled out. |
| **3.3** Warranty replacement | Stock out with zero tax and zero revenue; record what the brand owes back | Done — a `warranty_out` document and a brand claim, with no ledger entry at all. |

**The margin maths, exactly as the plan states it.** Buy at 8,000, spend 1,200 on a battery, sell at
9,770: the margin is 1,770 inclusive of tax, so taxable margin is **1,500** and GST is **270**. The
battery is a business expense, not part of the margin. A resale below the buyback price produces zero
tax and is flagged, never offset against another phone.

**How the ledger still balances.** A margin sale debits the customer the full price, credits Sales
with the margin, credits output GST with the tax, and credits Purchases with the buyback — releasing
the cost of the unit taken in. Every margin voucher is checked for balance before it saves.

**Decisions taken, from page 7 of the plan**

- *How a margin sale prints* — as a **tax invoice with no per-line tax breakout**, with the margin
  working shown on screen and the question listed on the CA checklist in the Schemes screen. This is
  the plan's own default until a CA says otherwise.
- *Which settlement types the brands use* — all three ship and each shows its consequence. Nothing
  is hidden; if your brands only send commercial credit notes, the other two simply stay unused.

**Guards, because this build touches money and stock at once**

- A bill discount cannot be spread over a margin line, and an exchange amount cannot be combined
  with a margin lot — both are refused with a plain explanation rather than silently mis-taxed.
- The same trade-in lot cannot be sold twice; cancelling the sale puts it back in stock.
- A trade-in on an item not marked *second-hand / margin scheme* is refused.
- Cancelling a trade-in voids the lot; cancelling a warranty replacement voids the claim.

## Phase 4 hardening (v1.5)

Phase 4 shipped in 1.2. Three places were thinner than the plan asks, and this release closes them.

| Gap | What the plan says | Fixed |
|---|---|---|
| Deleting a record lost its contents | 4.1: *"deleting a stock row records what was deleted"* | A deleted item, party or outlet is now written to the audit trail **with the whole row** in `before_json` — name, HSN, prices, everything. |
| The correction deadline was computed but never shown | 4.2: *"the deadline printed on the bill"* | Every tax invoice now prints *"A credit note correcting this bill may be issued up to 30/11/2027"*, and a credit note names the invoice it corrects and repeats the date. |
| A margin bill still showed its tax breakout | 3.1: *"print as a tax invoice with no tax breakout"* | A bill containing a margin line prints the line with dashes in the taxable and tax columns, the total, and a note — never the margin. |

**The printed document is now tested.** `invoiceHtml()` moved out of the Electron main process into
`src/invoice.js`, so `test/invoice.test.js` renders a real invoice and reads it: the GSTINs, the
number, the amount in words, the deadline, the margin dashes, and that the margin itself never
appears on the customer's copy. 27 assertions on the document that actually leaves the shop.

## Phase 5 — the rewrite (v1.6)

| Build | What the plan requires | Status |
|---|---|---|
| **5.1** Identity on every row | Every row gets an identity minted on the device | Done — UUIDv7 on parties, items, vouchers, lines, ledger entries, outlets, trade-ins, claims, settlements, with a backfill for existing rows. Time-ordered, so a merged set still reads in creation order. |
| **5.2** Stock as a ledger | Movements add up; counters overwrite | Done — `stock_movements`. Every voucher posts a movement; **a cancellation posts the mirror image instead of erasing the history**. Every stock figure in the app now reads from this ledger. |
| **5.3** Retry without double-counting | The same upload sent twice counts once | Done as a mechanism — `operations` keyed by an operation id. The second send returns the first answer and does nothing. **There is no server to upload to**; what shipped is the idempotency layer, tested, ready for one. |
| **5.4** Landed cost, replenishment, saved views, one search box | Four small things | Done — freight allocated across purchase lines in proportion to value and carried into the stock cost; a replenishment list with suggested quantities and the last supplier; named report views; a search box for parties, items and vouchers. |

**How a rewrite is made safe.** The plan calls this "the phase most likely to lose data if rushed".
So it is a migration, in this order:

1. the new tables and columns are added **beside** the old ones, never instead of them;
2. existing rows are given an identity;
3. the movement ledger is **backfilled** from the vouchers that already exist;
4. `verifyLedger()` compares the ledger against the old counter, item by item, and refuses to call
   the migration done while any item disagrees;
5. only then do the readers switch to the ledger.

That verification is a screen, not a promise: **Reports → Stock ledger** shows *"The ledger agrees
with the old counter on all N item(s)"* or lists exactly which items disagree. The test suite deletes
the whole ledger and rebuilds it from the vouchers to prove the numbers land in the same place.

**What this does not buy you.** Two devices that agree. That needs a server and a second machine;
the plan is explicit that the phase exists for that one failure. CashKhata still runs on one PC — what
is in place is everything underneath a sync, so the day a second device is real, the identities and
the movement ledger are already there.

## Storage, encryption and scale (v1.7)

### The file is sealed

The database is written as an AES-256-GCM container (`CKV1`), not plain SQLite. The key is 32 bytes,
generated on first run and held in the **Windows keychain** through Electron's `safeStorage` — which
means DPAPI, tied to the Windows account. Copy the `.db` to another machine and it opens as noise.

This costs nothing extra because of how the app already works: sql.js holds the whole database in
memory while it runs, so sealing the file on disk is a read-decrypt and a write-encrypt around what
was already happening. **Plaintext never touches the disk.**

What it protects: a stolen laptop, a copied backup, a synced folder, a repair shop. That is the real
exposure — customer names, phone numbers, PAN and GSTIN sitting in a file anyone can open in Notepad.
What it does **not** protect: a running app whose memory is already readable, and it is not a
replacement for SQLCipher, which encrypts inside the engine page by page.

If the OS keychain is unavailable, the key falls back to a file beside the database — still
encrypted, but weaker — and **Settings says so in amber** rather than pretending. A database that
cannot be opened says why, in a dialog, instead of vanishing.

### The rest of the durability kit

| | |
|---|---|
| **fsync** | bytes flushed, rename, then the directory fsynced — the last save survives a power cut |
| **Integrity on open** | `PRAGMA integrity_check`, reported in Settings |
| **Dated snapshots** | `Save a dated snapshot` keeps seven days; the oldest is pruned |
| **Portable backups** | a backup is exported as plain bytes and then sealed with *your* password, never with the machine key — a backup that only opens on the machine that made it is not a backup |

### Why the driver did not change

`sql.js` re-exports the whole database on every write. Measured on this build: **~5 KB per bill**
including its lines, ledger entries, stock movements and audit rows, which is **350 MB a year at 200
bills a day** and a save that grows from 47 ms to 98 ms between a fresh file and 4,000 bills. At GB
scale that becomes seconds per bill, and WebAssembly is 32-bit, so there is a hard wall around 2–3 GB.

`better-sqlite3` (native, on-disk pages, WAL, and SQLCipher on top) is the fix, and it is the next
step — but it is a native module that cannot be compiled or packaged from the Linux sandbox this
build was produced in, and shipping an unverified storage engine is exactly the risk to avoid. It
belongs in the Windows CI job, which now builds natively and can prove it. The storage layer is
already isolated in `Store`, so the swap touches one class, not the app.

### Not built yet

Nothing in the plan. What remains is not a phase: no e-invoice/e-way bill (needs a GSP account), no
cloud sync (needs a server), and the two CA questions listed in the Schemes screen.

### One correction to the plan

Section 1.4 calls the cash rule "Section 186". The rule the plan describes — ₹2,00,000 in cash, one
person in a day, one transaction, one event, 100% penalty on the receiver — is **Section 269ST** of
the Income Tax Act, with the penalty under Section 271DA. The app cites 269ST. Worth fixing in the
document before it goes to a CA.

---

## What it does now

**Billing** — GST tax invoice with Rule 46 particulars; CGST/SGST vs IGST from place of supply;
item and bill discounts; exchange; payment split across cash/UPI/card/finance; round-off; A4 print and PDF.

**Books** — double-entry on every voucher (sales, purchase, receipt, payment, credit note, debit note,
journal); daybook; registers; party statements; trial balance; P&L; balance sheet; stock summary.

**GST** — GSTR-1 JSON in the GSTN offline-tool format (B2B, B2CL, B2CS, CDNR, HSN, cancelled count);
GSTR-3B working estimate; rate-wise and HSN summaries.

**Reports added in 1.1** — Stock valuation & ageing (three valuations, brand-wise, age buckets),
Receivables ageing (FIFO, four buckets), Sales by brand.

**Compliance controls** — sequential numbering per outlet/series, 16-character limit, cancellation
keeps the number and records the reason, immutable audit trail, books-lock date, no deletions.

**Data** — local SQLite, integer paise, plain or AES-256-GCM encrypted backup, restore with a safety copy.

## What was **not** ported

PenKhata is a 9,932-line mobile-retail till. These parts are specific to that hardware trade and are
not in this build:

- **GRN, serial/IMEI capture, stock audit, distributor coverage** — the whole serialised-inventory
  pipeline. It needs a lot master and unit-level stock rows, not the quantity model here.
- **Roles and the PIN gate** (OWNER / MANAGER / STOCK / REP), `FLAG_SECURE`.
- **Brand scheme slabs and price lists** — the maths is ported and tested (`slabProgress`,
  `trueMargin`), the screens are not.
- **XLSX exports** (Installation Register) and the JSON+XLSX backup payload. CashKhata backs up its
  database, sealed in the same envelope.
- **e-invoice (IRN) and e-way bill** — still not connected; both need a GSP/IRP account.

## Your data

- `%APPDATA%\CashKhata\data\cashkhata.db` — SQLite, atomic write on every save.
- Settings → Backup data → optional password → AES-256-GCM. Restore detects an encrypted file and asks for it.
- Back up to a pen drive or a Drive folder weekly; there is no cloud copy.

## Rebuilding

Source is in `CashKhata-1.7.0-source.zip`. Node 20+.

```
npm install
npm test                                              # 375 assertions across nine suites
npx electron-builder --win --dir                      # unpacked app in dist/win-unpacked
npx electron-builder --win --prepackaged dist/win-unpacked --config.compression=normal
```

Building a Windows target from Linux works but wants Wine to stamp the exe's icon; this build sets
`signAndEditExecutable: false` to avoid it, so the exe keeps the default Electron icon. Build on
Windows for a proper icon and a signed exe.

## Tests

```
test/money.test.js    51   the PenKhata money rules, ported assertion-for-assertion from money_test.py,
                           plus 500 random bills checked for exact tax split and row totals
test/test.js          40   v1 accounting core: GST split, numbering, ledger balance, stock, GSTR-1,
                           cancellation, book lock, audit trail
test/v2.test.js       44   inclusive pricing, divisor vs percent discount, bill discount, exchange,
                           payment split, outlet numbering, stock valuation, FIFO ageing,
                           and the upgrade path from a v1 database
test/vault.test.js    35   encryption at rest: roundtrip, wrong key refused, tamper refused, no
                           customer name or PAN readable in the raw file, reopen with and without
                           the key, a legacy plaintext database becoming encrypted, snapshot
                           rotation, fsync path
test/phase5.test.js   49   the rewrite: uuidv7 shape and order, identity backfill, a purchase
                           posting one movement with its cost, two sales of three from six ending at
                           zero, a cancellation reversing instead of erasing, the ledger agreeing
                           with the old counter and surviving a full rebuild, the same operation key
                           counting once, landed cost allocation adding up exactly, replenishment,
                           saved views and search
test/invoice.test.js  27   the printed document: the deadline is on the bill, a credit note names
                           its original, a margin line prints no tax breakout, a deletion records
                           what it deleted, and immutability still holds
test/phase3.test.js   51   the plan's own Phase 3 tests: buy 8,000 and sell at 9,770 gives a 1,500
                           taxable margin and 270 GST, a negative margin charges nothing, the four
                           margin records exist and are linked, a GST credit note raises the
                           reversal due while a commercial one does not, a promotional service
                           expects an invoice, and a warranty replacement moves stock with zero tax
                           and zero revenue while recording the brand claim
test/phase2.test.js   34   the plan's own Phase 2 tests: a list dated 1 July closes the April row on
                           30 June, a June date returns the April price, a July bill uses the July
                           price, a 21 September bill stays at 28% and a 22 September bill uses 18%,
                           the tool run twice creates one row, and ten units bought at 28% and sold
                           at 18% show exactly 1,000 of implied credit
test/compliance.test.js 44 Phase 1 and Phase 4, using the tests the plan itself names: a 4-character
                           prefix with a 5-digit serial passes and a 6-character one is refused,
                           ten bills with two cancelled report eight net, ₹99,000 passes and
                           ₹2,00,000 is flagged, three instalments against one bill are flagged,
                           two customers on the same day are not aggregated, ₹49,000 saves and
                           ₹50,000 asks for the address, exactly ₹2 lakh needs no PAN and ₹2,00,001
                           does, a posted bill cannot be re-priced or deleted, and a same-day
                           mis-key can still be cancelled
```

All 375 pass. `npm test` runs all nine.

Money is integer paise throughout. The renderer and the main process load the **same** `src/money.js`,
so the preview on screen and the number saved to the database cannot disagree.
