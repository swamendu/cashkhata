-- cashkhata 001: the core. Money is integer paise, never a float.
-- Full design: docs/entity-schema.md. This migration covers what brick 1 needs.

CREATE TABLE IF NOT EXISTS gst_registrations (
  id            TEXT PRIMARY KEY,
  gstin         TEXT NOT NULL UNIQUE,
  legal_name    TEXT NOT NULL,
  state_code    TEXT NOT NULL,
  note          TEXT
);

CREATE TABLE IF NOT EXISTS outlets (
  id                  TEXT PRIMARY KEY,
  name                TEXT NOT NULL,
  gst_registration_id TEXT NOT NULL REFERENCES gst_registrations(id),
  district            TEXT,
  pincode             TEXT,
  is_active           INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS users (
  id        TEXT PRIMARY KEY,
  name      TEXT NOT NULL,
  phone     TEXT NOT NULL UNIQUE,
  role      TEXT NOT NULL CHECK (role IN
            ('owner','manager','outlet_manager','duty_manager','stock_auditor','data_entry','brand_rep')),
  brand_id  TEXT,
  status    TEXT NOT NULL DEFAULT 'active'
);

CREATE TABLE IF NOT EXISTS number_series (
  outlet_id    TEXT NOT NULL REFERENCES outlets(id),
  doc_type     TEXT NOT NULL CHECK (doc_type IN ('invoice','challan','order','transfer_invoice')),
  fiscal_year  TEXT NOT NULL,
  prefix       TEXT NOT NULL,
  next_value   INTEGER NOT NULL DEFAULT 1,
  padding      INTEGER NOT NULL DEFAULT 5,
  PRIMARY KEY (outlet_id, doc_type, fiscal_year)
);

CREATE TABLE IF NOT EXISTS skus (
  id             TEXT PRIMARY KEY,
  brand_id       TEXT NOT NULL,
  description    TEXT NOT NULL,
  hsn            TEXT NOT NULL,
  mrp_paise      INTEGER NOT NULL CHECK (mrp_paise >= 0),
  price_paise    INTEGER NOT NULL CHECK (price_paise >= 0),
  cost_paise     INTEGER NOT NULL CHECK (cost_paise >= 0),
  gst_bp         INTEGER NOT NULL CHECK (gst_bp >= 0),
  uom            TEXT NOT NULL DEFAULT 'PCS'
);

CREATE TABLE IF NOT EXISTS stock_units (
  serial      TEXT PRIMARY KEY,
  sku_id      TEXT NOT NULL REFERENCES skus(id),
  outlet_id   TEXT NOT NULL REFERENCES outlets(id),
  state       TEXT NOT NULL CHECK (state IN
              ('in_stock','reserved','sold','defective','with_brand_rtv',
               'out_for_service','written_off','in_transit','missing')),
  cost_paise  INTEGER NOT NULL,
  invoice_no  TEXT
);

CREATE TABLE IF NOT EXISTS customers (
  id                 TEXT PRIMARY KEY,
  name               TEXT NOT NULL,
  phone              TEXT NOT NULL,
  state_code         TEXT,
  credit_allowed     INTEGER NOT NULL DEFAULT 0,
  credit_limit_paise INTEGER NOT NULL DEFAULT 0,
  credit_terms_days  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);

CREATE TABLE IF NOT EXISTS sale_requests (
  id            TEXT PRIMARY KEY,
  ref           TEXT NOT NULL UNIQUE,
  outlet_id     TEXT NOT NULL REFERENCES outlets(id),
  rep_user_id   TEXT NOT NULL REFERENCES users(id),
  rep_brand_id  TEXT NOT NULL,
  customer_id   TEXT REFERENCES customers(id),
  sku_id        TEXT NOT NULL REFERENCES skus(id),
  price_quoted_paise INTEGER NOT NULL,
  payment_intent TEXT,
  status        TEXT NOT NULL CHECK (status IN ('pending','billed','cancelled')),
  created_at    TEXT NOT NULL,
  invoice_no    TEXT
);

CREATE TABLE IF NOT EXISTS invoices (
  id             TEXT PRIMARY KEY,
  invoice_no     TEXT NOT NULL UNIQUE,
  outlet_id      TEXT NOT NULL REFERENCES outlets(id),
  customer_id    TEXT REFERENCES customers(id),
  sale_request_id TEXT REFERENCES sale_requests(id),
  invoice_date   TEXT NOT NULL,
  delivery_date  TEXT,
  place_of_supply_state_code TEXT NOT NULL,
  taxable_paise  INTEGER NOT NULL,
  cgst_paise     INTEGER NOT NULL,
  sgst_paise     INTEGER NOT NULL,
  igst_paise     INTEGER NOT NULL DEFAULT 0,
  round_off_paise INTEGER NOT NULL DEFAULT 0,
  total_paise    INTEGER NOT NULL,
  status         TEXT NOT NULL CHECK (status IN ('issued','cancelled')),
  cancel_reason  TEXT,
  -- invariant 5: the invoice must add up, enforced by the database, not the form
  CHECK (taxable_paise + cgst_paise + sgst_paise + igst_paise + round_off_paise = total_paise)
);

CREATE TABLE IF NOT EXISTS invoice_lines (
  id             TEXT PRIMARY KEY,
  invoice_no     TEXT NOT NULL REFERENCES invoices(invoice_no),
  sl_no          INTEGER NOT NULL,
  sku_id         TEXT NOT NULL REFERENCES skus(id),
  description    TEXT NOT NULL,
  hsn            TEXT NOT NULL,
  qty            INTEGER NOT NULL CHECK (qty > 0),
  uom            TEXT NOT NULL,
  list_price_paise INTEGER NOT NULL,
  discount_paise INTEGER NOT NULL DEFAULT 0,
  discount_bp    INTEGER NOT NULL DEFAULT 0,
  scheme_id      TEXT,
  rate_incl_tax_paise INTEGER NOT NULL,
  taxable_paise  INTEGER NOT NULL,
  gst_bp         INTEGER NOT NULL,
  cgst_paise     INTEGER NOT NULL,
  sgst_paise     INTEGER NOT NULL,
  amount_paise   INTEGER NOT NULL,
  serial         TEXT,
  -- invariant 6: the line must add up
  CHECK (taxable_paise + cgst_paise + sgst_paise = amount_paise)
);

CREATE TABLE IF NOT EXISTS payments (
  id             TEXT PRIMARY KEY,
  invoice_no     TEXT,
  sale_request_id TEXT,
  mode           TEXT NOT NULL CHECK (mode IN
                 ('cash','card','upi','cheque','finance','credit_note','adjustment','credit')),
  amount_paise   INTEGER NOT NULL CHECK (amount_paise > 0),
  utr            TEXT,
  collected_by   TEXT REFERENCES users(id),
  received_at    TEXT,
  note           TEXT,
  -- invariant 15: a payment hangs off a queue entry or an invoice, never neither
  CHECK (invoice_no IS NOT NULL OR sale_request_id IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS schemes (
  id             TEXT PRIMARY KEY,
  brand_id       TEXT NOT NULL,
  code           TEXT NOT NULL,
  name           TEXT NOT NULL,
  type           TEXT NOT NULL,
  valid_from     TEXT NOT NULL,
  valid_to       TEXT NOT NULL,
  claim_deadline TEXT,
  status         TEXT NOT NULL CHECK (status IN ('draft','approved','expired','withdrawn'))
);

CREATE TABLE IF NOT EXISTS scheme_slabs (
  id            TEXT PRIMARY KEY,
  scheme_id     TEXT NOT NULL REFERENCES schemes(id),
  payment_mode  TEXT NOT NULL,
  total_discount_paise INTEGER NOT NULL,
  company_share_paise  INTEGER NOT NULL,
  dealer_share_paise   INTEGER NOT NULL,
  -- invariant 7: the slab carries the amounts and they must split cleanly
  CHECK (company_share_paise + dealer_share_paise = total_discount_paise)
);

CREATE TABLE IF NOT EXISTS scheme_applications (
  id             TEXT PRIMARY KEY,
  invoice_no     TEXT NOT NULL REFERENCES invoices(invoice_no),
  sl_no          INTEGER NOT NULL,
  scheme_id      TEXT NOT NULL REFERENCES schemes(id),
  slab_mode      TEXT NOT NULL,
  total_discount_paise INTEGER NOT NULL,
  company_share_paise  INTEGER NOT NULL,
  dealer_share_paise   INTEGER NOT NULL,
  entered_by     TEXT,
  approved_by    TEXT,
  CHECK (company_share_paise + dealer_share_paise = total_discount_paise)
);

CREATE TABLE IF NOT EXISTS cash_handovers (
  id             TEXT PRIMARY KEY,
  outlet_id      TEXT NOT NULL REFERENCES outlets(id),
  rep_user_id    TEXT NOT NULL REFERENCES users(id),
  sale_request_id TEXT,
  business_date  TEXT NOT NULL,
  handover_date  TEXT,
  declared_paise INTEGER NOT NULL,
  state          TEXT NOT NULL CHECK (state IN
                 ('collected','handover_declared','received','deposited','holding')),
  received_by    TEXT,
  received_paise INTEGER NOT NULL DEFAULT 0,
  variance_paise INTEGER NOT NULL DEFAULT 0,
  note           TEXT
);

CREATE TABLE IF NOT EXISTS cash_expenses (
  id            TEXT PRIMARY KEY,
  outlet_id     TEXT NOT NULL REFERENCES outlets(id),
  business_date TEXT NOT NULL,
  head          TEXT NOT NULL,
  amount_paise  INTEGER NOT NULL CHECK (amount_paise > 0),
  paid_to       TEXT,
  recorded_by   TEXT REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS day_close (
  outlet_id      TEXT NOT NULL REFERENCES outlets(id),
  business_date  TEXT NOT NULL,
  invoice_count  INTEGER NOT NULL DEFAULT 0,
  gross_paise    INTEGER NOT NULL DEFAULT 0,
  cash_collected_paise INTEGER NOT NULL DEFAULT 0,
  cash_expenses_paise  INTEGER NOT NULL DEFAULT 0,
  cash_deposited_paise INTEGER NOT NULL DEFAULT 0,
  cash_expected_paise  INTEGER NOT NULL DEFAULT 0,
  cash_counted_paise   INTEGER NOT NULL DEFAULT 0,
  cash_variance_paise  INTEGER NOT NULL DEFAULT 0,
  status         TEXT NOT NULL DEFAULT 'open',
  PRIMARY KEY (outlet_id, business_date)
);

-- the sync spine: append-only, never updated, never deleted
CREATE TABLE IF NOT EXISTS events (
  id             TEXT PRIMARY KEY,
  type           TEXT NOT NULL,
  version        INTEGER NOT NULL DEFAULT 1,
  occurred_at    TEXT,
  recorded_at    TEXT NOT NULL,
  actor_user_id  TEXT,
  outlet_id      TEXT,
  device_id      TEXT,
  duty_grant_id  TEXT,
  entity_type    TEXT,
  entity_id      TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  payload        TEXT
);
