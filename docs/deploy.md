# Deploying cashkhata

Two free accounts, no card. Neon holds the data; Render runs the app.

---

## 1 · Neon (the database)

1. Go to **neon.com** and sign up. The free plan needs no credit card and has no time limit.
2. **Create project** → name it `cashkhata` → region **Singapore** (closest to Cuttack).
3. On the project page, copy the **connection string**. It looks like:

   ```
   postgresql://neondb_owner:XXXXXXXX@ep-cool-name-123456.ap-southeast-1.aws.neon.tech/neondb?sslmode=require
   ```

**Two things to check before you leave the page:**

- it ends with `?sslmode=require` — without it the connection is refused
- you copied the **whole** string, password included

Keep it private. It is the key to every bill the shop will ever issue.

---

## 2 · Render (the app)

1. Go to **render.com** and sign up with GitHub.
2. **New → Blueprint** → choose `swamendu/cashkhata` → **Connect**.
3. Render reads `render.yaml` and shows one web service, `cashkhata`, on the **Free** plan.
   Accept it. The first build takes 2–4 minutes.
4. When it finishes you get a URL like `https://cashkhata-xxxx.onrender.com`.

**At this point the app works but forgets everything.** It is running on SQLite on a disk
Render wipes whenever the service restarts. Step 3 fixes that.

---

## 3 · Connect the database

1. In Render, open the **cashkhata** service → **Environment**.
2. **Add Environment Variable**:
   - Key: `DATABASE_URL`
   - Value: the Neon connection string from step 1
3. **Save** — Render redeploys automatically, about a minute.

On first boot it creates its tables and loads the demo day, once. From then on every
bill is kept.

---

## 4 · Check it worked

Open the URL on your phone.

- The login screen should load. Sign in with `9000030001` (outlet manager).
- Tap a queue entry. If it says **Already paid at capture**, the seed loaded and the
  database is live.
- Issue one invoice. Note the number.
- **Close the page, wait 20 minutes, open it again.** The service will have slept. After
  about a minute it wakes — and your invoice must still be there. That is the test that
  proves the data is in Neon, not on a disk that gets wiped.

If the invoice is gone after the sleep, `DATABASE_URL` is wrong or missing, and the app
is back on SQLite. Check the Environment tab.

---

## What is still not safe

- **No password.** Anyone with a phone number can sign in as that person. Fine for
  showing the shop; not fine for a real bill.
- **The seed day.** On an empty database it loads 11 outlets and 31 fake invoices. Delete
  them before the shop uses it for real.
- **One instance only.** The app is built for a single server process. Do not scale it
  up on Render.

---

## Running it locally instead

```bash
cd server
npm install
npm run seed
npm start          # http://localhost:8080
```

Set `DATABASE_URL` to use Postgres locally too; leave it unset for a local SQLite file.
