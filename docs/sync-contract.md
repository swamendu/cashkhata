# cashkhata — sync contract

**Brick 0.5.** Draft v0.1, for correction. How the console and the phone talk to the server
when there is no offline mode. It is short because of one decision: **online only.**

---

## 1 · The shape of it

There is no offline queue, no local database of record, and no replay of work done while
disconnected. A device that cannot reach the server cannot write anything.

That leaves four jobs, and only four:

1. **Retry safely** — the network fails after the server already acted.
2. **Recover the unknown** — a write whose outcome nobody knows.
3. **Resolve the race** — two people, same unit, same second.
4. **Read consistently** — a screen that must not show what it had a moment ago.

Everything else that a sync layer normally carries has been designed out.

---

## 2 · Every write has a name

Every write request carries a `request_id`: a ULID generated on the device **before** the
request is sent.

| Situation | Server behaviour |
|---|---|
| First time it sees `request_id` | Applies the change, stores the result, returns it |
| Sees it again | Returns the **stored result**, applies nothing |
| Sees it again with a different body | Rejects with `409 request_id_reused` |

This is the whole of idempotency, and it is what makes a retry safe. A bill sent twice is one
bill. A payment recorded twice is one payment.

**The request id is generated on the device, not the server** — otherwise the device could not
retry, because it would not know what to retry as.

---

## 3 · The write path

One round trip, one transaction:

1. Device sends `request_id`, the command, and the auth token.
2. Server opens a transaction, checks the permission matrix (0.4), applies the change, draws
   a number if the change needs one, and writes the events (0.2).
3. Server commits.
4. Server returns: the result, the events written, the numbers drawn, and the rendered
   document payload.

**If step 3 fails, nothing happened.** If step 4 fails, everything happened and the device
does not know — which is section 6, and it is the only genuinely hard case in this document.

### Latency budget

The gate for brick 4 is *a captured sale billed in under a minute*. The network's share of
that:

| Action | Budget | Why |
|---|---|---|
| Search queue by phone | 300 ms | The customer is standing there |
| Commit a bill | 1,500 ms | One transaction, one number, one response |
| Render the invoice payload | 500 ms | Included in the commit response, not a second call |
| Print | local | No network in the print path at all |

If the commit exceeds 1,500 ms the console must show that it is working, not appear frozen —
a bill that looks stuck invites the operator to press the button again.

---

## 4 · What a device may cache

Caches are **read-only and disposable**. Deleting the cache must never lose a fact.

| Cached | TTL | Why |
|---|---|---|
| SKUs, prices, MRP, HSN | 1 hour | The counter must price a walk-in instantly |
| Stock units for the outlet | 5 minutes | Shown as "as of HH:MM", never as truth |
| Discount limits per brand | 1 hour | A stale limit must not authorise a discount |
| Approved schemes and slabs | 1 hour | Same reason |
| Own captures (phone) | until billed or cancelled | The rep's own work, and his only copy of the customer's number |

### Never cached

- **The customer list.** No bulk download of names and numbers to any device, ever. The
  counter searches the server by phone, and gets one result.
- **Another brand's stock or schemes.** The rep's device holds his brand only.
- **Invoice numbers.** Not drawn until the transaction commits, and never pre-fetched.
- **Money.** No cached balance is ever shown as a figure. Balances come from the server.

**A stale cache may not authorise anything.** If a discount limit is older than its TTL, the
console must refresh before applying it, or refuse. An hour-old limit is a limit somebody may
have lowered.

---

## 5 · Failure taxonomy

Each failure has exactly one correct response, and the screen must match it.

| Failure | Meaning | Screen must |
|---|---|---|
| Timeout / no response | **Unknown.** The server may have acted | Not offer "try again" as a plain retry. Show the check screen (section 6) |
| `409 conflict` | Someone else got there first | Explain what was taken and by whom. Never silently re-pick |
| `409 request_id_reused` | A bug on the device | Log it, refuse, raise a notification |
| `401` | Token expired | Re-authenticate, then **re-send the same `request_id`** |
| `422 validation` | The request is wrong | Show the field. Nothing was saved |
| `5xx` | Server failed, nothing committed | Retry with the same `request_id`, with backoff |

Backoff: 1s, 2s, 4s, 8s, then stop and show the operator. Never retry a `4xx` except `401`.

---

## 6 · The unknown: a bill in flight

This is the case that costs money, and the reason the idempotency key exists.

The network drops after the server committed the bill and before the console heard about it.
The operator sees a spinner and then nothing. **He must not simply bill again** — that is how
one phone gets two invoices.

The console must offer, in this order:

1. **Wait** — retry the same `request_id` a few times. Most of these resolve in seconds.
2. **Look** — search the queue by the customer's phone and the last few minutes. If a bill
   exists, show it, and let the operator print it.
3. **Confirm** — only if both fail, ask the operator to state that he has checked, and bill
   again with a **new** `request_id`.

The confirmation in step 3 is recorded on the bill: *raised after an unresolved in-flight
attempt*. If a duplicate ever appears, that is the field that explains it.

**A number drawn for a bill that never completed is never reused.** The invoice sits as a
cancelled draft with a reason, so `number_series` stays unbroken and R5 in the metrics file
still reconciles.

---

## 7 · Concurrent reservations

Online does not mean sequential. Two reps can press "reserve" on the same IMEI in the same
second.

- The server accepts the **first** `stock.reserved` it records, by `recorded_at`.
- The second gets `409` and a `stock.reservation_conflict` event.
- The loser's phone must show it plainly: *this unit was taken by X at 14:32*. Not a generic
  error, not a silent re-pick.

This is the only race that survives the online-only decision, and it is worth testing on
purpose with two devices.

---

## 8 · Clocks

- Device clocks are **not trusted for ordering**. `occurred_at` is stored and displayed.
- `recorded_at` is the server's, and is the only ordering fact.
- Any "age" shown — queue age, claim ageing, stock ageing — is computed on the **server**.
- A phone set to next year must not make a queue entry look ancient, or hide one that is.

---

## 9 · Auth mid-bill

A token expiring during a bill must not lose the bill.

- Access tokens are short-lived; refresh happens before expiry, not after failure.
- If a `401` arrives on a write, the device refreshes and **re-sends the same `request_id`**.
  The server either had it or did not; either way the answer is correct.
- If refresh itself fails, the operator is told the bill was not saved — clearly, and before
  he hands anything to the customer.

---

## 10 · Reads after writes

After a bill commits, the console must not re-read a cached queue and show the entry still
pending. The commit response carries the new state, and the screen uses it. A refresh is
optional; a stale screen is not.

---

## 11 · The notepad handoff

The notepad is device-local and has no server record. When the line returns:

- the rep opens the note and **creates a new capture** — a fresh `request_id`, a fresh stock
  check, a fresh reservation;
- the price and the unit are re-confirmed with the customer, because the world may have moved;
- the note is deleted **only after** the server confirms the capture.

The notepad is never uploaded, never merged, and never treated as a pending write.

---

## 12 · What is never sent to a device

- The customer list, in bulk, for any reason.
- Another outlet's data.
- Another brand's stock, prices or schemes.
- Any invoice number that has not been drawn.

---

## Open questions

| # | Question | Assumed |
|---|---|---|
| S1 | What is the token lifetime, and does a rep stay logged in across a shift? | Short access token with refresh; the device stays logged in for the shift, and re-pairs after 12 hours. |
| S2 | Does the console poll for queue changes, or hold a live connection? | Poll every 5 seconds while the queue screen is open; live connection is a later optimisation. |
| S3 | How long does the "in-flight check" screen stay available? | 24 hours, then the record is only findable in the audit. |
| S4 | Is there a maximum bill size (lines) that the commit response must carry? | 20 lines. Beyond that, the payload is fetched in a second call. |
