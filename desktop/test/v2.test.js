'use strict';
// v1.1 — the PenKhata port: inclusive pricing, bill discount, exchange, payment split,
// outlet numbering, the upgrade path from a v1 database, and the new reports.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const { Store } = require('../src/db');
const { Reports } = require('../src/reports');

const WASM = path.join(__dirname, '../node_modules/sql.js/dist/sql-wasm.wasm');
let pass = 0, failCount = 0;
function check(name, cond, extra) {
  if (cond) { pass++; }
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' -> ' + JSON.stringify(extra) : '')); }
}
const P = (r) => Math.round(r * 100);

(async () => {
  const TMP = path.join(__dirname, 'v2.db');
  if (fs.existsSync(TMP)) fs.unlinkSync(TMP);

  const store = await new Store(TMP, WASM).init();
  const R = new Reports(store);

  store.saveCompany({
    name: 'Roy Mobile & More', gstin: '19AABCU9603R1ZM', state_code: '19',
    fy_start: '2026-04-01', fy_end: '2027-03-31', inv_prefix: 'RM', round_off: 1,
    price_mode: 'inclusive', discount_mode: 'divisor'
  });
  const c = store.getCompany();
  check('price mode saved', c.price_mode === 'inclusive', c.price_mode);
  check('discount mode saved', c.discount_mode === 'divisor', c.discount_mode);

  const cust = store.saveParty({ name: 'Anita Sharma', kind: 'customer', state_code: '19', gstin: '19AACCS1234K1Z5' });
  const walkin = store.saveParty({ name: 'Walk-in', kind: 'customer', state_code: '19', address: '12 MG Road, Kolkata' });
  const phone = store.saveItem({ name: 'OPPO A6X 5G (4/128)', hsn: '8517', uom: 'PCS', gst_rate: 18,
    sale_paise: P(79999), purchase_paise: P(62000), mrp_paise: P(79999), brand: 'OPPO', category: 'Mobile',
    opening_qty: 5, opening_rate_paise: P(62000) });

  console.log('\n[1] Inclusive pricing — the shelf price is the bill');
  const s1 = store.saveVoucher({
    vtype: 'sales', vdate: '2026-11-10', party_id: cust.id, place_of_supply: '19',
    lines: [{ item_id: phone.id, description: 'OPPO A6X 5G (4/128)', hsn: '8517', qty: 1, rate_paise: P(79999), gst_rate: 18, uom: 'PCS' }]
  });
  check('total is the shelf price', s1.total_paise === P(79999), s1.total_paise);
  check('taxable is gross / 1.18', Math.abs(s1.taxable_paise - Math.round(P(79999) / 1.18)) <= 1, s1.taxable_paise);
  check('cgst is half the tax', Math.abs(s1.cgst_paise - (P(79999) - s1.taxable_paise) / 2) <= 1, s1.cgst_paise);
  check('rows add up to the total', s1.taxable_paise + s1.cgst_paise + s1.sgst_paise + s1.roundoff_paise === s1.total_paise,
    [s1.taxable_paise, s1.cgst_paise, s1.sgst_paise, s1.roundoff_paise, s1.total_paise]);
  check('entry balances', s1.entries.reduce((a, e) => a + e.debit_paise, 0) === s1.entries.reduce((a, e) => a + e.credit_paise, 0));

  console.log('\n[2] Discount as a divisor (79,999 at 4% must be 76,923)');
  const s2 = store.saveVoucher({
    vtype: 'sales', vdate: '2026-11-11', party_id: walkin.id, place_of_supply: '19',
    lines: [{ item_id: phone.id, description: 'OPPO A6X 5G (4/128)', hsn: '8517', qty: 1, rate_paise: P(79999), discount_pct: 4, gst_rate: 18 }]
  });
  check('divisor discount lands on 76,923', s2.total_paise === P(76923), s2.total_paise);

  console.log('\n[3] Discount as a percentage');
  store.saveCompany({ ...store.getCompany(), discount_mode: 'percent' });
  const s3 = store.saveVoucher({
    vtype: 'sales', vdate: '2026-11-12', party_id: walkin.id, place_of_supply: '19',
    lines: [{ item_id: phone.id, description: 'OPPO A6X 5G (4/128)', qty: 1, rate_paise: P(10000), discount_pct: 3, gst_rate: 18 }]
  });
  check('percent discount is 3% off', s3.total_paise === P(9700), s3.total_paise);
  store.saveCompany({ ...store.getCompany(), discount_mode: 'divisor' });

  console.log('\n[4] Bill discount is spread, not dumped');
  const s4 = store.saveVoucher({
    vtype: 'sales', vdate: '2026-11-13', party_id: cust.id, place_of_supply: '19',
    bill_discount_paise: P(5000),
    lines: [{ item_id: phone.id, description: 'OPPO A6X 5G (4/128)', qty: 1, rate_paise: P(79999), gst_rate: 18 }]
  });
  check('bill discount honoured', s4.total_paise === P(74999), s4.total_paise);
  check('bill discount stored', s4.bill_discount_paise === P(5000), s4.bill_discount_paise);
  check('rows still add up after bill discount',
    s4.taxable_paise + s4.cgst_paise + s4.sgst_paise + s4.roundoff_paise === s4.total_paise,
    [s4.taxable_paise, s4.cgst_paise, s4.sgst_paise, s4.roundoff_paise, s4.total_paise]);
  check('entry balances with bill discount',
    s4.entries.reduce((a, e) => a + e.debit_paise, 0) === s4.entries.reduce((a, e) => a + e.credit_paise, 0));

  console.log('\n[5] Exchange — old handset taken in');
  const s5 = store.saveVoucher({
    vtype: 'sales', vdate: '2026-11-14', party_id: cust.id, place_of_supply: '19',
    exchange_paise: P(8000),
    lines: [{ item_id: phone.id, description: 'OPPO A6X 5G (4/128)', qty: 1, rate_paise: P(25000), gst_rate: 18 }]
  });
  check('exchange comes off the total', s5.total_paise === P(17000), s5.total_paise);
  check('exchange does not reduce the tax', Math.abs(s5.taxable_paise - Math.round(P(25000) / 1.18)) <= 1, s5.taxable_paise);
  check('entry still balances with exchange',
    s5.entries.reduce((a, e) => a + e.debit_paise, 0) === s5.entries.reduce((a, e) => a + e.credit_paise, 0));
  const exch = s5.entries.find((e) => e.ledger === 'Purchases');
  check('exchange is debited to Purchases', !!exch && exch.debit_paise === P(8000), exch && exch.debit_paise);

  console.log('\n[6] Payment split and finance');
  const s6 = store.saveVoucher({
    vtype: 'sales', vdate: '2026-11-15', party_id: cust.id, place_of_supply: '19',
    cash_paise: P(6000), upi_paise: P(10000), financed_paise: P(9500),
    lines: [{ item_id: phone.id, description: 'OPPO A6X 5G (4/128)', qty: 1, rate_paise: P(25500), gst_rate: 18 }]
  });
  check('cash stored', s6.cash_paise === P(6000), s6.cash_paise);
  check('upi stored', s6.upi_paise === P(10000), s6.upi_paise);
  check('financed stored', s6.financed_paise === P(9500), s6.financed_paise);
  check('balance is zero when fully funded', s6.balance_paise === 0, s6.balance_paise);

  console.log('\n[7] Outlet numbering');
  const legacy = store.peekNumber('sales', '2026-11-20');
  check('legacy number without an outlet', legacy === 'RM/26-27/0007', legacy);
  const mainOutlet = store.saveOutlet({ code: 'MAIN', name: 'Main shop' });
  const n1 = store.nextNumber('sales', '2026-11-20');
  check('MAIN falls back to the firm prefix', n1 === 'RM/00001', n1);
  store.saveOutlet({ code: 'MUM', name: 'Mumbai branch', series: 'A' });
  store.saveCompany({ ...store.getCompany(), active_outlet: 'MUM' });
  const n2 = store.nextNumber('sales', '2026-11-20');
  check('outlet + series format', n2 === 'MUM/A/00001', n2);
  const n3 = store.nextNumber('sales', '2026-11-20');
  check('serial advances per outlet', n3 === 'MUM/A/00002', n3);
  let tooLong = null;
  try {
    store.saveOutlet({ code: 'LONGCITY', name: 'x', series: 'ABCDEF' });
    store.saveCompany({ ...store.getCompany(), active_outlet: 'LONGCITY' });
    store.nextNumber('sales', '2026-11-20');
  } catch (e) { tooLong = e.message; }
  check('16-character rule still enforced', !!tooLong && /Rule 46|16 characters/.test(tooLong), tooLong);
  store.saveCompany({ ...store.getCompany(), active_outlet: '' });

  console.log('\n[8] Stock valuation and ageing');
  const sv = R.stockValuation('2026-11-20');
  const row = sv.rows.find((r) => r.id === phone.id);
  check('cost value = qty x cost', row.cost_value_paise === Math.round(row.stock_qty * P(62000)), [row.stock_qty, row.cost_value_paise]);
  check('MRP value = qty x MRP', row.mrp_value_paise === Math.round(row.stock_qty * P(79999)), row.mrp_value_paise);
  check('taxable value strips the GST', Math.abs(row.taxable_value_paise - Math.round(row.cost_value_paise / 1.18)) <= 1, row.taxable_value_paise);
  check('ageing buckets present', sv.by_bucket.length >= 4, sv.by_bucket.length);
  check('brand rollup', sv.by_brand.some((b) => b.brand === 'OPPO'), sv.by_brand);

  console.log('\n[9] Receivable ageing (FIFO)');
  const age = R.receivableAgeing('2026-11-20');
  check('customer has open bills', age.rows.length >= 1, age.rows.length);
  const anita = age.rows.find((r) => r.party === 'Anita Sharma');
  check('FIFO leaves the newest bill open', anita && anita.bills.length >= 1, anita && anita.bills.map((b) => b.vno));
  check('buckets sum to the total', age.buckets.reduce((a, b) => a + b.amount_paise, 0) === age.total_paise, age.buckets);

  console.log('\n[10] Sales by brand');
  const sb = R.salesByBrand('2026-04-01', '2026-11-30');
  check('brand rollup has OPPO', sb.brands.some((b) => b.brand === 'OPPO' && b.qty > 0), sb.brands);

  console.log('\n[11] GSTR-1 sections');
  const j = R.gstr1Json('2026-11-01');
  check('cancelled count present', typeof j.cancelled === 'number', j.cancelled);
  check('B2B grouped by GSTIN', j.b2b.length === 1, j.b2b.map((x) => x.ctin));
  check('walk-in sales land in b2cs', j.b2cs.length >= 1, j.b2cs.length);

  console.log('\n[12] Upgrade path from a v1 database');
  const OLD = path.join(__dirname, 'old-v1.db');
  if (fs.existsSync(OLD)) fs.unlinkSync(OLD);
  const SQL = await initSqlJs({ locateFile: () => WASM });
  const raw = new SQL.Database();
  raw.run(`CREATE TABLE company (id INTEGER PRIMARY KEY, name TEXT, gstin TEXT, state_code TEXT,
    address1 TEXT, address2 TEXT, city TEXT, pincode TEXT, phone TEXT, email TEXT, fy_start TEXT,
    fy_end TEXT, inv_prefix TEXT, bank_name TEXT, bank_ac TEXT, bank_ifsc TEXT, upi_id TEXT, terms TEXT,
    round_off INTEGER, composition INTEGER, legal_name TEXT, pan TEXT, created_at TEXT);
    INSERT INTO company (id,name,state_code,fy_start,fy_end,inv_prefix,round_off,composition,created_at)
      VALUES (1,'Old Shop','19','2026-04-01','2027-03-31','OS',1,0,'2026-04-01 10:00:00');
    CREATE TABLE vouchers (id INTEGER PRIMARY KEY AUTOINCREMENT, vtype TEXT NOT NULL, vno TEXT NOT NULL,
      vdate TEXT NOT NULL, party_id INTEGER, place_of_supply TEXT, interstate INTEGER, narration TEXT,
      subtotal_paise INTEGER, discount_paise INTEGER, taxable_paise INTEGER, cgst_paise INTEGER,
      sgst_paise INTEGER, igst_paise INTEGER, cess_paise INTEGER, roundoff_paise INTEGER,
      total_paise INTEGER, ref_voucher_id INTEGER, status TEXT, cancel_reason TEXT, einvoice_irn TEXT,
      einvoice_ack TEXT, einvoice_date TEXT, ewaybill_no TEXT, created_at TEXT, updated_at TEXT);
    INSERT INTO vouchers (vtype,vno,vdate,status,total_paise,taxable_paise,created_at,updated_at)
      VALUES ('sales','OS/26-27/0001','2026-05-01','active',11800,10000,'2026-05-01 10:00:00','2026-05-01 10:00:00');`);
  fs.writeFileSync(OLD, Buffer.from(raw.export()));
  raw.close();

  const upgraded = await new Store(OLD, WASM).init();
  const cols = upgraded.all('PRAGMA table_info(vouchers)').map((x) => x.name);
  check('migration added exchange_paise', cols.includes('exchange_paise'), cols.length);
  check('migration added price_mode', cols.includes('price_mode'));
  const compCols = upgraded.all('PRAGMA table_info(company)').map((x) => x.name);
  check('migration added company.price_mode', compCols.includes('price_mode'));
  const oldV = upgraded.one("SELECT * FROM vouchers WHERE vno = 'OS/26-27/0001'");
  check('old voucher survives the upgrade', !!oldV && oldV.total_paise === 11800, oldV && oldV.total_paise);
  check('old voucher defaults to zero exchange', oldV.exchange_paise === 0, oldV.exchange_paise);
  const upCompany = upgraded.getCompany();
  check('company row survives', upCompany.name === 'Old Shop', upCompany.name);

  console.log(`\n===== ${pass} passed, ${failCount} failed =====`);
  process.exit(failCount ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(2); });
