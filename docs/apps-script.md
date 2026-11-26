# cashkhata on Google Apps Script

For a shop that cannot open a Render or Neon account. **No new account, no card.** It
uses the Google account you already have, and the data lives in a spreadsheet in your
own Drive.

---

## What you get, and what you give up

| | |
|---|---|
| **No signup** | Uses your existing Google account |
| **No card** | Nothing is billed, ever |
| **Never sleeps** | Opens instantly, unlike a free Render service |
| **Data persists** | In a Google Sheet you own and can open |
| **One URL** | From Apps Script, works on any phone |

The costs, stated plainly:

- **It is a port, not the same program.** The console, the queue and billing work; the
  cash, credit, schemes and audit screens are not in it yet.
- **A spreadsheet is not a database.** Every write takes a lock and rewrites rows. Fine for
  one counter and a few hundred bills a day; not fine for eleven outlets at once.
- **Quotas.** Apps Script limits how long a request may run and how much it may do per day.
  You are nowhere near them at a single counter.

The full server in `server/` is still the real system, and it is what you move to when an
account becomes possible.

---

## Deploy it — five steps, all on the phone

**1 · Open the code**
Go to **script.google.com** → **New project**. It opens with a stub `myFunction`.

**2 · Paste the server code**
Open `apps-script/Code.gs` in this repo (tap the file, then the raw view), select all,
copy. Back in Apps Script, select everything in `Code.gs` and paste over it.

**3 · Add the page**
In Apps Script: **+** next to *Files* → **HTML** → name it exactly **`index`** →
create. Delete the stub inside it, then paste all of `apps-script/index.html`.

The name matters: `index`, no `.html`. The server code looks for that exact name.

**4 · Deploy**
**Deploy** → **New deployment** → gear icon → **Web app**. Then:

- Description: `cashkhata`
- **Execute as: Me**
- **Who has access: Anyone** (or *Anyone with the link*)

Click **Deploy**. Google asks for permission — it wants to create a spreadsheet in your
Drive and read it. Approve it. That is the whole of what it asks for.

**5 · Open it**
Copy the **Web app URL** and open it on your phone. Sign in with `9000030001`.

On first load it creates a spreadsheet called **cashkhata** in your Drive, with three
outlets, five products and three queue entries, one of them already paid at capture.

---

## Check it worked

1. Tap the first queue entry. It should say **Already paid at capture ₹19,499.00** and
   **Due ₹0.00**.
2. Tap **Issue invoice**. Note the number, e.g. `S01/SA2627/05633`.
3. Open your Google Drive and find the **cashkhata** spreadsheet. The `invoices` tab must
   have that row in it.

Step 3 is the one that matters: if the row is in the Sheet, the bill is real.

---

## Rebuilding after a change

`Code.gs` is generated — do not edit it by hand. The money functions are copied from
`server/src/money.js` by `apps-script/build.mjs`, and `server/test/apps-script.test.js`
runs the documented vectors against the generated file, so the maths deployed to Google
cannot drift from the maths the tests prove.

```bash
node apps-script/build.mjs     # regenerate Code.gs
cd server && npm test          # 49 tests, including the Apps Script ones
```
