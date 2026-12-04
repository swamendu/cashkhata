'use strict';

// CashKhata — database schema. All money is stored as INTEGER paise.

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS company (
  id            INTEGER PRIMARY KEY CHECK (id = 1),
  name          TEXT NOT NULL,
  legal_name    TEXT,
  gstin         TEXT,
  pan           TEXT,
  state_code    TEXT NOT NULL DEFAULT '19',
  address1      TEXT,
  address2      TEXT,
  city          TEXT,
  pincode       TEXT,
  phone         TEXT,
  email         TEXT,
  fy_start      TEXT NOT NULL,
  fy_end        TEXT NOT NULL,
  inv_prefix    TEXT DEFAULT 'CK',
  bank_name     TEXT,
  bank_ac       TEXT,
  bank_ifsc     TEXT,
  upi_id        TEXT,
  terms         TEXT,
  round_off     INTEGER NOT NULL DEFAULT 1,
  composition   INTEGER NOT NULL DEFAULT 0,
  price_mode    TEXT NOT NULL DEFAULT 'inclusive',   -- inclusive (MRP, PenKhata) | exclusive
  discount_mode TEXT NOT NULL DEFAULT 'divisor',     -- divisor: /(1+d%) | percent: x(1-d%)
  active_outlet TEXT NOT NULL DEFAULT '',
  series_reset_yearly INTEGER NOT NULL DEFAULT 1,    -- 1.1: serial restarts each financial year
  gst_filed_upto TEXT NOT NULL DEFAULT '',           -- 4.3: returns filed up to this date
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS parties (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  uid           TEXT,
  name          TEXT NOT NULL,
  kind          TEXT NOT NULL DEFAULT 'customer',   -- customer | supplier | both
  gstin         TEXT,
  state_code    TEXT,
  address       TEXT,
  phone         TEXT,
  email         TEXT,
  gst_type      TEXT NOT NULL DEFAULT 'unregistered', -- registered | unregistered | composition | overseas
  pan           TEXT,                                 -- 1.5: Rule 159
  pan_form      TEXT,                                 -- 1.5: Form 60/61 acknowledgement where no PAN
  delivery_address TEXT,                              -- 1.5: Rule 46(e)
  opening_paise INTEGER NOT NULL DEFAULT 0,           -- +ve = they owe us (Dr)
  credit_days   INTEGER NOT NULL DEFAULT 0,
  notes         TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_parties_name ON parties(name);

CREATE TABLE IF NOT EXISTS items (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  uid           TEXT,
  name          TEXT NOT NULL,
  hsn           TEXT,
  uom           TEXT NOT NULL DEFAULT 'NOS',
  gst_rate      REAL NOT NULL DEFAULT 18,
  cess_rate     REAL NOT NULL DEFAULT 0,
  sale_paise    INTEGER NOT NULL DEFAULT 0,
  purchase_paise INTEGER NOT NULL DEFAULT 0,
  opening_qty   REAL NOT NULL DEFAULT 0,
  opening_rate_paise INTEGER NOT NULL DEFAULT 0,
  reorder_qty   REAL NOT NULL DEFAULT 0,
  mrp_paise     INTEGER NOT NULL DEFAULT 0,
  margin_scheme INTEGER NOT NULL DEFAULT 0,   -- 3.1: second-hand, resold on the margin
  brand         TEXT,
  category      TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_items_name ON items(name);

-- 3.1: a unit taken in on exchange, with the four things that make a margin claim hold up.
CREATE TABLE IF NOT EXISTS trade_ins (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  uid           TEXT,
  item_id       INTEGER NOT NULL REFERENCES items(id),
  voucher_id    INTEGER REFERENCES vouchers(id),      -- the purchase document
  imei          TEXT,
  buyback_paise INTEGER NOT NULL DEFAULT 0,
  condition     TEXT,
  declaration   TEXT,
  seller_name   TEXT,
  seller_phone  TEXT,
  status        TEXT NOT NULL DEFAULT 'in_stock',     -- in_stock | sold | void
  sold_voucher_id INTEGER REFERENCES vouchers(id),
  sold_date     TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ti_item ON trade_ins(item_id, status);

-- 3.3: what the brand owes back for a warranty replacement.
CREATE TABLE IF NOT EXISTS brand_claims (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  uid           TEXT,
  kind          TEXT NOT NULL DEFAULT 'warranty',
  item_id       INTEGER REFERENCES items(id),
  qty           REAL NOT NULL DEFAULT 0,
  brand         TEXT,
  party_id      INTEGER REFERENCES parties(id),
  voucher_id    INTEGER REFERENCES vouchers(id),
  date          TEXT,
  status        TEXT NOT NULL DEFAULT 'due',          -- due | settled
  note          TEXT,
  created_at    TEXT NOT NULL
);

-- 3.2: a brand settlement, classified by what it actually is.
CREATE TABLE IF NOT EXISTS schemes (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  uid           TEXT,
  party_id      INTEGER REFERENCES parties(id),
  brand         TEXT,
  name          TEXT,
  kind          TEXT NOT NULL,                        -- commercial_cn | gst_cn | promo_service
  amount_paise  INTEGER NOT NULL DEFAULT 0,
  gst_paise     INTEGER NOT NULL DEFAULT 0,
  date          TEXT,
  status        TEXT NOT NULL DEFAULT 'open',
  note          TEXT,
  created_at    TEXT NOT NULL
);

-- 2.1: an item's price is a row with a validity window, never an overwritten column.
CREATE TABLE IF NOT EXISTS item_price_history (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id       INTEGER NOT NULL REFERENCES items(id),
  effective_from TEXT NOT NULL,
  effective_to  TEXT,                       -- NULL = in force
  sale_paise    INTEGER NOT NULL DEFAULT 0,
  purchase_paise INTEGER NOT NULL DEFAULT 0,
  mrp_paise     INTEGER NOT NULL DEFAULT 0,
  source        TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_iph_item ON item_price_history(item_id, effective_from);

-- 2.2: a GST rate belongs to an HSN code and a period, not to a product.
CREATE TABLE IF NOT EXISTS hsn_tax_rates (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  hsn           TEXT NOT NULL,
  gst_rate      REAL NOT NULL DEFAULT 0,
  cess_rate     REAL NOT NULL DEFAULT 0,
  effective_from TEXT NOT NULL,
  effective_to  TEXT,                       -- NULL = in force
  note          TEXT,
  created_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_htr_hsn_from ON hsn_tax_rates(hsn, effective_from);

CREATE TABLE IF NOT EXISTS ledgers (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL UNIQUE,
  grp           TEXT NOT NULL,
  party_id      INTEGER REFERENCES parties(id),
  is_system     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS outlets (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  uid           TEXT,
  code          TEXT NOT NULL UNIQUE,
  name          TEXT,
  series        TEXT,
  next_serial   INTEGER NOT NULL DEFAULT 1,
  serial_fy     TEXT,
  address       TEXT,
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS series (
  vtype         TEXT NOT NULL,
  fy            TEXT NOT NULL,
  prefix        TEXT NOT NULL,
  next_no       INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (vtype, fy)
);

CREATE TABLE IF NOT EXISTS vouchers (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  uid           TEXT,
  vtype         TEXT NOT NULL,          -- sales|purchase|receipt|payment|journal|credit_note|debit_note
  vno           TEXT NOT NULL,
  vdate         TEXT NOT NULL,
  party_id      INTEGER REFERENCES parties(id),
  place_of_supply TEXT,
  interstate    INTEGER NOT NULL DEFAULT 0,
  narration     TEXT,
  subtotal_paise   INTEGER NOT NULL DEFAULT 0,
  discount_paise   INTEGER NOT NULL DEFAULT 0,
  taxable_paise    INTEGER NOT NULL DEFAULT 0,
  cgst_paise       INTEGER NOT NULL DEFAULT 0,
  sgst_paise       INTEGER NOT NULL DEFAULT 0,
  igst_paise       INTEGER NOT NULL DEFAULT 0,
  cess_paise       INTEGER NOT NULL DEFAULT 0,
  roundoff_paise   INTEGER NOT NULL DEFAULT 0,
  total_paise      INTEGER NOT NULL DEFAULT 0,
  bill_discount_paise INTEGER NOT NULL DEFAULT 0,
  landed_cost_paise INTEGER NOT NULL DEFAULT 0,
  exchange_paise   INTEGER NOT NULL DEFAULT 0,
  financed_paise   INTEGER NOT NULL DEFAULT 0,
  cash_paise       INTEGER NOT NULL DEFAULT 0,
  upi_paise        INTEGER NOT NULL DEFAULT 0,
  card_paise       INTEGER NOT NULL DEFAULT 0,
  balance_paise    INTEGER NOT NULL DEFAULT 0,
  price_mode       TEXT,
  discount_mode    TEXT,
  outlet_code      TEXT,
  ref_voucher_id   INTEGER REFERENCES vouchers(id),
  status        TEXT NOT NULL DEFAULT 'active',   -- active | cancelled
  cancel_reason TEXT,
  einvoice_irn  TEXT,
  einvoice_ack  TEXT,
  einvoice_date TEXT,
  ewaybill_no   TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_vno ON vouchers(vtype, vno);
CREATE INDEX IF NOT EXISTS idx_vdate ON vouchers(vdate);
CREATE INDEX IF NOT EXISTS idx_vparty ON vouchers(party_id);

CREATE TABLE IF NOT EXISTS voucher_lines (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  uid           TEXT,
  voucher_id    INTEGER NOT NULL REFERENCES vouchers(id) ON DELETE CASCADE,
  item_id       INTEGER REFERENCES items(id),
  description   TEXT,
  hsn           TEXT,
  qty           REAL NOT NULL DEFAULT 0,
  rate_paise    INTEGER NOT NULL DEFAULT 0,
  discount_pct  REAL NOT NULL DEFAULT 0,
  taxable_paise INTEGER NOT NULL DEFAULT 0,
  gst_rate      REAL NOT NULL DEFAULT 0,
  cess_rate     REAL NOT NULL DEFAULT 0,
  cgst_paise    INTEGER NOT NULL DEFAULT 0,
  sgst_paise    INTEGER NOT NULL DEFAULT 0,
  igst_paise    INTEGER NOT NULL DEFAULT 0,
  cess_paise    INTEGER NOT NULL DEFAULT 0,
  total_paise   INTEGER NOT NULL DEFAULT 0,
  uom           TEXT,
  landed_extra_paise INTEGER NOT NULL DEFAULT 0, -- 5.4: share of freight on a purchase line
  margin_paise  INTEGER NOT NULL DEFAULT 0,   -- 3.1: sale price minus buyback, inclusive of tax
  cost_released_paise INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_lines_v ON voucher_lines(voucher_id);
CREATE INDEX IF NOT EXISTS idx_lines_item ON voucher_lines(item_id);

CREATE TABLE IF NOT EXISTS ledger_entries (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  uid           TEXT,
  voucher_id    INTEGER NOT NULL REFERENCES vouchers(id) ON DELETE CASCADE,
  ledger_id     INTEGER NOT NULL REFERENCES ledgers(id),
  vdate         TEXT NOT NULL,
  debit_paise   INTEGER NOT NULL DEFAULT 0,
  credit_paise  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_le_v ON ledger_entries(voucher_id);
CREATE INDEX IF NOT EXISTS idx_le_l ON ledger_entries(ledger_id);
CREATE INDEX IF NOT EXISTS idx_le_date ON ledger_entries(vdate);

CREATE TABLE IF NOT EXISTS audit_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  ts            TEXT NOT NULL,
  action        TEXT NOT NULL,
  entity        TEXT NOT NULL,
  entity_id     INTEGER,
  detail        TEXT,
  user          TEXT,
  before_json   TEXT,
  after_json    TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_log(ts);

-- 4.3: a posted voucher is evidence. It can be cancelled (status only) but never deleted or
-- re-priced, and the opening-balance journal is rebuilt on every master edit, so it is exempt.
CREATE TRIGGER IF NOT EXISTS trg_voucher_no_delete
BEFORE DELETE ON vouchers
WHEN OLD.vno NOT LIKE 'OPN/%'
BEGIN
  SELECT RAISE(ABORT, 'A posted voucher cannot be deleted. Cancel it, or raise a credit note against it.');
END;

CREATE TRIGGER IF NOT EXISTS trg_voucher_no_edit
BEFORE UPDATE ON vouchers
WHEN OLD.vno NOT LIKE 'OPN/%' AND (
     NEW.total_paise    <> OLD.total_paise
  OR NEW.taxable_paise  <> OLD.taxable_paise
  OR NEW.cgst_paise     <> OLD.cgst_paise
  OR NEW.sgst_paise     <> OLD.sgst_paise
  OR NEW.igst_paise     <> OLD.igst_paise
  OR NEW.vno            <> OLD.vno
  OR NEW.vdate          <> OLD.vdate
  OR NEW.party_id       IS NOT OLD.party_id)
BEGIN
  SELECT RAISE(ABORT, 'A posted voucher cannot be edited. Cancel it, or raise a credit note against it.');
END;

CREATE TRIGGER IF NOT EXISTS trg_audit_no_change
BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'The audit trail cannot be edited.');
END;

CREATE TRIGGER IF NOT EXISTS trg_audit_no_delete
BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'The audit trail cannot be deleted.');
END;

-- 5.2: stock is a ledger of movements. Movements add up; counters overwrite.
CREATE TABLE IF NOT EXISTS stock_movements (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  uid           TEXT,
  item_id       INTEGER NOT NULL REFERENCES items(id),
  voucher_id    INTEGER REFERENCES vouchers(id),
  line_id       INTEGER,
  movement_date TEXT NOT NULL,
  qty_delta     REAL NOT NULL DEFAULT 0,
  unit_cost_paise INTEGER NOT NULL DEFAULT 0,
  kind          TEXT NOT NULL,            -- purchase | sale | trade_in | warranty_out | reverse
  note          TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sm_item ON stock_movements(item_id, movement_date);
CREATE INDEX IF NOT EXISTS idx_sm_voucher ON stock_movements(voucher_id);

-- 5.3: an operation carries a key, so a retry returns the first answer instead of doing the work twice.
CREATE TABLE IF NOT EXISTS operations (
  key           TEXT PRIMARY KEY,
  kind          TEXT,
  result_json   TEXT,
  created_at    TEXT NOT NULL
);

-- 5.4: saved report views.
CREATE TABLE IF NOT EXISTS saved_views (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  kind          TEXT NOT NULL DEFAULT 'report',
  payload_json  TEXT,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
`;

// GST state / UT codes (place of supply)
const STATES = [
  ['01', 'Jammu & Kashmir'], ['02', 'Himachal Pradesh'], ['03', 'Punjab'],
  ['04', 'Chandigarh'], ['05', 'Uttarakhand'], ['06', 'Haryana'],
  ['07', 'Delhi'], ['08', 'Rajasthan'], ['09', 'Uttar Pradesh'],
  ['10', 'Bihar'], ['11', 'Sikkim'], ['12', 'Arunachal Pradesh'],
  ['13', 'Nagaland'], ['14', 'Manipur'], ['15', 'Mizoram'],
  ['16', 'Tripura'], ['17', 'Meghalaya'], ['18', 'Assam'],
  ['19', 'West Bengal'], ['20', 'Jharkhand'], ['21', 'Odisha'],
  ['22', 'Chhattisgarh'], ['23', 'Madhya Pradesh'], ['24', 'Gujarat'],
  ['26', 'Dadra & Nagar Haveli and Daman & Diu'], ['27', 'Maharashtra'],
  ['29', 'Karnataka'], ['30', 'Goa'], ['31', 'Lakshadweep'],
  ['32', 'Kerala'], ['33', 'Tamil Nadu'], ['34', 'Puducherry'],
  ['35', 'Andaman & Nicobar Islands'], ['36', 'Telangana'],
  ['37', 'Andhra Pradesh'], ['38', 'Ladakh'],
  ['97', 'Other Territory']
];

// Ledger groups — Tally-style, used to build P&L and balance sheet
const GROUPS = {
  'Capital Account': 'liability',
  'Loans (Liability)': 'liability',
  'Current Liabilities': 'liability',
  'Sundry Creditors': 'liability',
  'Duties & Taxes': 'liability',
  'Fixed Assets': 'asset',
  'Investments': 'asset',
  'Current Assets': 'asset',
  'Sundry Debtors': 'asset',
  'Cash-in-Hand': 'asset',
  'Bank Accounts': 'asset',
  'Stock-in-Hand': 'asset',
  'Sales Accounts': 'income',
  'Direct Income': 'income',
  'Indirect Income': 'income',
  'Purchase Accounts': 'expense',
  'Direct Expenses': 'expense',
  'Indirect Expenses': 'expense'
};

const SYSTEM_LEDGERS = [
  ['Cash', 'Cash-in-Hand'],
  ['Bank', 'Bank Accounts'],
  ['Sales', 'Sales Accounts'],
  ['Sales Returns', 'Sales Accounts'],
  ['Purchases', 'Purchase Accounts'],
  ['Purchase Returns', 'Purchase Accounts'],
  ['Output CGST', 'Duties & Taxes'],
  ['Output SGST', 'Duties & Taxes'],
  ['Output IGST', 'Duties & Taxes'],
  ['Output Cess', 'Duties & Taxes'],
  ['Input CGST', 'Duties & Taxes'],
  ['Input SGST', 'Duties & Taxes'],
  ['Input IGST', 'Duties & Taxes'],
  ['Input Cess', 'Duties & Taxes'],
  ['Round Off', 'Indirect Expenses'],
  ['Discount Allowed', 'Indirect Expenses'],
  ['Discount Received', 'Indirect Income'],
  ['Capital', 'Capital Account'],
  ['Opening Balance Adjustment', 'Capital Account']
];

const VTYPES = {
  sales:       { label: 'Sales Invoice',  code: 'INV', affectsStock: -1, partyKind: 'customer' },
  purchase:    { label: 'Purchase Bill',  code: 'PUR', affectsStock: 1,  partyKind: 'supplier' },
  credit_note: { label: 'Credit Note',    code: 'CRN', affectsStock: 1,  partyKind: 'customer' },
  debit_note:  { label: 'Debit Note',     code: 'DBN', affectsStock: -1, partyKind: 'supplier' },
  receipt:     { label: 'Receipt',        code: 'RCP', affectsStock: 0,  partyKind: 'customer' },
  payment:     { label: 'Payment',        code: 'PAY', affectsStock: 0,  partyKind: 'supplier' },
  journal:     { label: 'Journal',        code: 'JRN', affectsStock: 0,  partyKind: null },
  trade_in:    { label: 'Trade-in purchase', code: 'TIN', affectsStock: 1, partyKind: 'customer' },
  warranty_out:{ label: 'Warranty replacement', code: 'WRT', affectsStock: -1, partyKind: null }
};

module.exports = { SCHEMA, STATES, GROUPS, SYSTEM_LEDGERS, VTYPES };
