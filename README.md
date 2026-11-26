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

Nothing is built yet. The six design bricks (0.1–0.6) are drafted and awaiting correction;
the build starts at brick 1.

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
- `docs/system-design.pdf` - the design with three flowcharts
- `docs/system-design-deck.html` - the design as a slide deck

## Building

There is no local toolchain. Every build is produced by GitHub Actions and
downloaded as an artifact; the APK is tested on one physical phone.

## Constraints

One test phone. No laptop. Free services only. Customer data never enters this
repository.
