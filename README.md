# cashkhata

Multi-outlet retail system for consumer electronics: an Android capture app for
brand sales reps, a web console for the counter, and one server holding the truth.

**The rule the whole design rests on:** a brand sales rep captures a sale. The
outlet manager bills it. Only the counter issues invoice numbers, so numbering
can never collide.

Not PenKhata (`swamendu/penkhata`), which is a single-shop Android till that stays
in service separately. cashkhata borrows some of its logic by porting it, not by
inheriting it.

## Parts

| Part | Who uses it | What it is |
|---|---|---|
| Console | Owner, manager, outlet manager, duty manager, stock auditor | Responsive web app (PWA) |
| Capture app | Brand sales reps | Android |
| Server | Nobody directly | Identity, roles, outlets, events, numbering, sync, audit |

## Status

The six design bricks (0.1–0.6) are drafted. Brick 1 is underway: the server skeleton runs,
loads the seed day, and its money maths and reconciliation gates pass in CI.

- [x] 0.1 Entity schema - draft, awaiting correction
- [x] 0.2 Event catalogue - draft, awaiting correction
- [x] 0.3 Metric definitions - draft, awaiting correction
- [x] 0.4 Permission matrix - draft, awaiting correction
- [x] 0.5 Sync contract - draft, awaiting correction
- [x] 0.6 Screen inventory - draft, awaiting correction
- [ ] 0.3 Metric definitions
- [ ] 0.4 Permission matrix
- [ ] 0.5 Sync contract
- [ ] 0.6 Screen inventory

## Documents

- `docs/handover.md` - the brief a fresh session can start from
- `docs/system-design.md` - every decision taken, and what remains open
- `docs/entity-schema.md` - brick 0.1, the entities and the invariants they must hold
- `docs/event-catalogue.md` - brick 0.2, every event, its payload, and who may emit it
- `docs/metrics.md` - brick 0.3, every number the console shows, defined once
- `docs/permission-matrix.md` - brick 0.4, every capability and who may use it
- `docs/sync-contract.md` - brick 0.5, retries, idempotency and the in-flight bill
- `docs/screens.md` - brick 0.6, every screen and what it must show
- `docs/deploy.md` - Neon + Render, step by step, and how to prove the data persists
- `docs/apps-script.md` - the zero-account route: run it from a Google account, data in a Sheet
- `apps-script/` - that build; `Code.gs` is generated from the tested money module
- `server/` - brick 1, the server skeleton: schema, money maths, API
- `seed/day1.json` - the synthetic day, in paise
- `docs/system-design.pdf` - the design with three flowcharts
- `docs/system-design-deck.html` - the design as a slide deck

## Running the server

```bash
cd server
npm install
npm run seed     # loads seed/day1.json into a fresh SQLite file
npm start        # http://localhost:8080
npm test         # money maths, reconciliation gates, API, login and role routing
```

Then open `http://localhost:8080` and sign in with a demo phone number — `9000000001`
for the owner, `9000030001` for the outlet manager. **There is no password in this
build**; the PIN arrives with real authentication. Each role lands on a different home.

The counter's path is live: tap a queue entry, see what the customer must confirm, take
the money, and issue the invoice. Money the rep already took at capture is adopted onto
the bill rather than collected twice.

SQLite via sql.js (WebAssembly), so there is no native build and nothing to compile.
One file is the whole database.

Every invoice, line and scheme application is stored in **integer paise**, and the
database itself refuses a bill that does not add up.

## Deploying to Render

The repo carries `render.yaml`, so Render builds the service from the file:

1. render.com → **New → Blueprint** → pick `swamendu/cashkhata`.
2. It reads `render.yaml` and creates one free web service, `cashkhata`.
3. Open the URL it gives you and sign in with a demo phone number.

**Read this before putting anything real in it.** On the free plan Render gives the
service an ephemeral filesystem and does **not** allow a persistent disk, so the SQLite
file is wiped whenever the service restarts, redeploys, or spins down after 15 minutes
idle. The app seeds itself on an empty database, so every cold start comes back with the
demo day — and nothing entered is kept. First request after a sleep takes about a minute.

To keep real data, either:

- upgrade the service to **Starter ($7/month)** and attach a disk (about $0.25/GB/month)
  mounted at `/var/data`, setting `CASHKHATA_DB=/var/data/cashkhata.db` — the commented
  block in `render.yaml` is ready for it; or
- move to a managed Postgres, which is a change to the data layer, not a config change.

## Building

There is no local toolchain. Every build is produced by GitHub Actions and
downloaded as an artifact; the APK is tested on one physical phone.

## Constraints

One test phone. No laptop. Free services only. Customer data never enters this
repository.
