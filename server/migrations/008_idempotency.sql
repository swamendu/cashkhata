-- 008: idempotency for every write (sync contract §2), and the sale-order series.
--
-- Before this, only a bill carried a request_id. The contract says every write does,
-- and that the same key with a different body is a 409, not a silent replay.

CREATE TABLE IF NOT EXISTS request_log (
  request_id   TEXT PRIMARY KEY,
  user_id      TEXT,
  route        TEXT NOT NULL,
  body_sha256  TEXT NOT NULL,
  status       INTEGER NOT NULL,
  response     TEXT NOT NULL,
  created_at   TEXT NOT NULL
);

-- a capture is a write like any other: the key it was made under is part of the row,
-- so a lost request log cannot produce a second queue entry
ALTER TABLE sale_requests ADD COLUMN request_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_sale_requests_request ON sale_requests(request_id);

-- §7: two reps, one IMEI. The holder is recorded with the hold, so the loser can be
-- told who has it and the winner can be proven without a clock comparison.
ALTER TABLE stock_units ADD COLUMN reserved_by TEXT;
