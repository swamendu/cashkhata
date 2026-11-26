/**
 * cashkhata — Google Apps Script build.
 * Deploy: Extensions > Apps Script > paste this file > Deploy > Web app.
 * No account, no card, no server. Data lives in a spreadsheet in your own Drive.
 *
 * The money functions below are copied verbatim from server/src/money.js by
 * apps-script/build.mjs. Do not edit them here — edit the module and rebuild,
 * or the tested maths and the deployed maths will drift apart.
 */

// ===== MONEY (generated from server/src/money.js) =====
// All money is integer paise. All rates are basis points: 1800 = 18%.
// The order of operations is fixed by docs/entity-schema.md and must not be "tidied".

/** Integer division, half-up. Exact: no floating point anywhere. */
function divRound(num, den) {
  if (den <= 0) throw new Error("divRound: denominator must be positive");
  return Math.floor((2 * num + den) / (2 * den));
}

/**
 * One invoice line.
 *   gross = qty x rate, exact
 *   scheme discount is a rupee amount per unit, taken off the gross first
 *   otherwise a percentage discount divides the basic price by (1 + d) - never multiplies by (1 - d)
 *   tax = amount - taxable, so the three always add up
 */
function lineTotals({
  qty,
  rateInclTaxPaise,
  gstBp,
  discountBp = 0,
  schemeDiscountPaise = 0,
}) {
  if (!Number.isInteger(qty) || qty <= 0) throw new Error("qty must be a positive integer");
  if (!Number.isInteger(rateInclTaxPaise) || rateInclTaxPaise < 0) throw new Error("rate must be integer paise");
  if (!Number.isInteger(gstBp) || gstBp < 0) throw new Error("gstBp must be integer basis points");

  const gross = qty * rateInclTaxPaise;
  let taxable;
  let amount;
  let discountPaise = 0;

  if (schemeDiscountPaise > 0) {
    const schemeTotal = schemeDiscountPaise * qty;
    amount = gross - schemeTotal;
    taxable = divRound(amount * 10000, 10000 + gstBp);
    discountPaise = schemeTotal;
  } else if (discountBp > 0) {
    const basic = divRound(gross * 10000, 10000 + gstBp);
    const discounted = divRound(basic * 10000, 10000 + discountBp);
    amount = divRound(discounted * (10000 + gstBp), 10000);
    taxable = discounted;
    discountPaise = gross - amount;
  } else {
    taxable = divRound(gross * 10000, 10000 + gstBp);
    amount = gross;
  }

  const tax = amount - taxable;
  const cgst = divRound(tax, 2);
  const sgst = tax - cgst; // the odd paise stays in CGST

  return { grossPaise: gross, taxablePaise: taxable, cgstPaise: cgst, sgstPaise: sgst, amountPaise: amount, discountPaise };
}

/** Invoice totals from computed lines. roundOffPaise is whatever the counter chose to round by. */
function invoiceTotals(lines, roundOffPaise = 0) {
  const sum = (k) => lines.reduce((a, l) => a + l[k], 0);
  const taxable = sum("taxablePaise");
  const cgst = sum("cgstPaise");
  const sgst = sum("sgstPaise");
  const amount = sum("amountPaise");
  return {
    taxablePaise: taxable,
    cgstPaise: cgst,
    sgstPaise: sgst,
    igstPaise: 0,
    roundOffPaise,
    totalPaise: taxable + cgst + sgst + roundOffPaise,
    linesAmountPaise: amount,
  };
}

/** Rupees for display only. Never compute with the result. */
function rupees(paise) {
  return (paise / 100).toFixed(2);
}
// ===== end money =====

const APP_VERSION = '0.4.0';
const BUILD = '2026-11-26T15:40Z';
const SHEETS = ['outlets', 'skus', 'customers', 'stock_units', 'sale_requests',
  'invoices', 'invoice_lines', 'payments', 'number_series', 'sessions', 'events'];

const HEADERS = {
  outlets: ['id', 'name', 'district', 'gstin', 'registration'],
  skus: ['id', 'brand', 'description', 'hsn', 'mrp_paise', 'price_paise', 'cost_paise', 'gst_bp'],
  customers: ['id', 'name', 'phone', 'credit_allowed', 'credit_limit_paise'],
  stock_units: ['serial', 'sku_id', 'outlet_id', 'state', 'cost_paise', 'invoice_no'],
  sale_requests: ['id', 'outlet_id', 'rep', 'customer_id', 'sku_id', 'price_quoted_paise',
    'status', 'created_at', 'invoice_no'],
  invoices: ['id', 'invoice_no', 'outlet_id', 'customer_id', 'invoice_date', 'taxable_paise',
    'cgst_paise', 'sgst_paise', 'igst_paise', 'round_off_paise', 'total_paise', 'status', 'billed_by'],
  invoice_lines: ['id', 'invoice_no', 'sl_no', 'sku_id', 'description', 'hsn', 'qty',
    'rate_incl_tax_paise', 'discount_paise', 'taxable_paise', 'gst_bp', 'cgst_paise',
    'sgst_paise', 'amount_paise', 'serial'],
  payments: ['id', 'invoice_no', 'sale_request_id', 'mode', 'amount_paise', 'utr', 'collected_by', 'received_at'],
  number_series: ['outlet_id', 'doc_type', 'prefix', 'next_value', 'padding'],
  sessions: ['token', 'user_id', 'created_at', 'expires_at'],
  events: ['id', 'type', 'recorded_at', 'actor', 'entity_id', 'payload'],
};

const USERS = [
  { id: 'U-001', name: 'Owner', phone: '9000000001', role: 'owner', home: 'owner' },
  { id: 'U-301', name: 'Counter Manager', phone: '9000030001', role: 'outlet_manager', home: 'counter' },
  { id: 'U-501', name: 'Stock Auditor', phone: '9000000005', role: 'stock_auditor', home: 'audit' },
  { id: 'U-102', name: 'Rep S. Mishra', phone: '9000000102', role: 'brand_rep', home: 'capture' },
];

// ---------------------------------------------------------------- the sheet store
let _book = null;
let _cache = {};

function book() {
  if (_book) return _book;
  const props = PropertiesService.getScriptProperties();
  let id = props.getProperty('SPREADSHEET_ID');
  if (!id) {
    const ss = SpreadsheetApp.create('cashkhata');
    id = ss.getId();
    props.setProperty('SPREADSHEET_ID', id);
  }
  _book = SpreadsheetApp.openById(id);
  for (const name of SHEETS) {
    let sh = _book.getSheetByName(name);
    if (!sh) {
      sh = _book.insertSheet(name);
      sh.appendRow(HEADERS[name]);
      sh.setFrozenRows(1);
    }
  }
  const first = _book.getSheetByName('Sheet1');
  if (first && _book.getSheets().length > 1) _book.deleteSheet(first);
  return _book;
}

function sheet(name) {
  const sh = book().getSheetByName(name);
  return sh;
}

function read(name) {
  if (_cache[name]) return _cache[name];
  const sh = sheet(name);
  const values = sh.getDataRange().getValues();
  if (values.length < 2) { _cache[name] = []; return []; }
  const head = values[0];
  const rows = values.slice(1).map(function (r) {
    const o = {};
    head.forEach(function (h, i) { o[h] = r[i]; });
    return o;
  }).filter(function (o) { return String(o[head[0]]).length > 0; });
  _cache[name] = rows;
  return rows;
}

function append(name, obj) {
  const head = HEADERS[name];
  const row = head.map(function (h) { return obj[h] === undefined ? '' : obj[h]; });
  sheet(name).appendRow(row);
  _cache[name] = null;
  return obj;
}

function updateRow(name, keyField, keyValue, changes) {
  const sh = sheet(name);
  const values = sh.getDataRange().getValues();
  const head = values[0];
  const keyCol = head.indexOf(keyField);
  for (let r = 1; r < values.length; r++) {
    if (String(values[r][keyCol]) === String(keyValue)) {
      Object.keys(changes).forEach(function (k) {
        const c = head.indexOf(k);
        if (c >= 0) sh.getRange(r + 1, c + 1).setValue(changes[k]);
      });
      _cache[name] = null;
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------- seed (once)
function ensureSeeded() {
  if (read('outlets').length > 0) return false;
  const outlets = [
    { id: 'S01', name: 'Cuttack - College Square', district: 'Cuttack', gstin: '21AAACM1234A1Z5', registration: 'REG-01' },
    { id: 'S02', name: 'Bhubaneswar - Patia', district: 'Khordha', gstin: '21AAACM1234A1Z5', registration: 'REG-01' },
    { id: 'S09', name: 'Exclusive Store - Bhubaneswar', district: 'Khordha', gstin: '21AAACM1234A2Z4', registration: 'REG-02' },
  ];
  const skus = [
    { id: 'SKU-F56', brand: 'SAMSUNG', description: 'SAMSUNG Galaxy F56 8/128', hsn: '85171300', mrp_paise: 2499900, price_paise: 2249900, cost_paise: 1965000, gst_bp: 1800 },
    { id: 'SKU-M35', brand: 'SAMSUNG', description: 'SAMSUNG Galaxy M35 6/128', hsn: '85171300', mrp_paise: 1999900, price_paise: 1749900, cost_paise: 1520000, gst_bp: 1800 },
    { id: 'SKU-A79', brand: 'OPPO', description: 'OPPO A79 8/128', hsn: '85171300', mrp_paise: 1999900, price_paise: 1799900, cost_paise: 1560000, gst_bp: 1800 },
    { id: 'SKU-T3X', brand: 'VIVO', description: 'VIVO T3x 6/128', hsn: '85171300', mrp_paise: 1699900, price_paise: 1549900, cost_paise: 1340000, gst_bp: 1800 },
    { id: 'SKU-HAB', brand: 'HAPIPOLA', description: 'HAPIPOLA Avante Bar Soundbar', hsn: '85182910', mrp_paise: 129900, price_paise: 90000, cost_paise: 61000, gst_bp: 1800 },
  ];
  const customers = [
    { id: 'C-01', name: 'A. Patnaik', phone: '9800000001', credit_allowed: 0, credit_limit_paise: 0 },
    { id: 'C-02', name: 'B. Sahoo', phone: '9800000002', credit_allowed: 0, credit_limit_paise: 0 },
    { id: 'C-07', name: 'M. Jena', phone: '9800000007', credit_allowed: 1, credit_limit_paise: 3000000 },
  ];
  outlets.forEach(function (o) { append('outlets', o); });
  skus.forEach(function (s) { append('skus', s); });
  customers.forEach(function (c) { append('customers', c); });
  outlets.forEach(function (o) {
    append('number_series', { outlet_id: o.id, doc_type: 'invoice', prefix: o.id + '/SA2627/', next_value: 5633, padding: 5 });
  });
  ['SKU-F56', 'SKU-M35', 'SKU-A79', 'SKU-T3X'].forEach(function (s, i) {
    append('stock_units', { serial: '3567890000001' + i, sku_id: s, outlet_id: 'S01', state: 'in_stock', cost_paise: 1000000, invoice_no: '' });
  });
  // three queue entries, one of them already paid at capture
  append('sale_requests', { id: 'S01/SO2627/04581', outlet_id: 'S01', rep: 'Rep S. Mishra', customer_id: 'C-02',
    sku_id: 'SKU-F56', price_quoted_paise: 1949900, status: 'pending', created_at: today(), invoice_no: '' });
  append('payments', { id: 'PAY-SR04581', invoice_no: '', sale_request_id: 'S01/SO2627/04581',
    mode: 'cash', amount_paise: 1949900, utr: '', collected_by: 'U-102', received_at: today() });
  append('sale_requests', { id: 'S01/SO2627/04582', outlet_id: 'S01', rep: 'Rep S. Mishra', customer_id: 'C-01',
    sku_id: 'SKU-M35', price_quoted_paise: 1749900, status: 'pending', created_at: today(), invoice_no: '' });
  append('sale_requests', { id: 'S01/SO2627/04583', outlet_id: 'S01', rep: 'Rep S. Mishra', customer_id: 'C-07',
    sku_id: 'SKU-T3X', price_quoted_paise: 1549900, status: 'pending', created_at: today(), invoice_no: '' });
  return true;
}

function today() {
  return Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd');
}

// ---------------------------------------------------------------- auth
function login(phone) {
  const u = USERS.filter(function (x) { return x.phone === String(phone).trim(); })[0];
  if (!u) return { error: 'no such user' };
  const token = Utilities.getUuid();
  const expires = new Date(Date.now() + 12 * 3600 * 1000).toISOString();
  append('sessions', { token: token, user_id: u.id, created_at: new Date().toISOString(), expires_at: expires });
  return { token: token, user: u, home: u.home };
}

function sessionUser(token) {
  if (!token) return null;
  const s = read('sessions').filter(function (x) { return x.token === token; })[0];
  if (!s) return null;
  if (new Date(s.expires_at) < new Date()) return null;
  return USERS.filter(function (u) { return u.id === s.user_id; })[0] || null;
}

// ---------------------------------------------------------------- billing
function drawNumber(outletId) {
  const rows = read('number_series').filter(function (s) {
    return s.outlet_id === outletId && s.doc_type === 'invoice';
  });
  if (!rows.length) throw new Error('no invoice series for ' + outletId);
  const s = rows[0];
  const n = Number(s.next_value);
  updateRow('number_series', 'outlet_id', outletId, { next_value: n + 1 });
  return s.prefix + ('00000' + n).slice(-Number(s.padding || 5));
}

function bill(reqId, payments, user, requestId) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { error: 'the counter is busy, try again' };
  try {
    ensureSeeded();
    const existing = read('invoices').filter(function (i) { return i.id === requestId; })[0];
    if (existing) return { invoice_no: existing.invoice_no, replay: true };

    const req = read('sale_requests').filter(function (q) { return q.id === reqId; })[0];
    if (!req) return { error: 'no such queue entry' };
    if (req.status === 'billed') return { error: 'this entry is already billed' };

    const sku = read('skus').filter(function (s) { return s.id === req.sku_id; })[0];
    const line = lineTotals({ qty: 1, rateInclTaxPaise: Number(req.price_quoted_paise), gstBp: Number(sku.gst_bp) });
    const totals = invoiceTotals([line], 0);

    const prepaid = read('payments').filter(function (p) {
      return p.sale_request_id === req.id && String(p.sale_request_id).length > 0;
    });
    const prepaidTotal = prepaid.reduce(function (a, p) { return a + Number(p.amount_paise); }, 0);
    const fresh = (payments || []).reduce(function (a, p) { return a + Number(p.amount_paise); }, 0);

    if (prepaidTotal + fresh !== totals.totalPaise) {
      return { error: 'payments total ' + (prepaidTotal + fresh) + ' but the bill is ' + totals.totalPaise };
    }

    const credit = (payments || []).filter(function (p) { return p.mode === 'credit'; })
      .reduce(function (a, p) { return a + Number(p.amount_paise); }, 0);
    if (credit > 0) {
      const cust = read('customers').filter(function (c) { return c.id === req.customer_id; })[0];
      if (!cust || !Number(cust.credit_allowed)) return { error: 'this customer has no credit line' };
      if (credit > Number(cust.credit_limit_paise)) return { error: 'credit exceeds the customer limit' };
    }

    const invoiceNo = drawNumber(req.outlet_id);
    const date = today();
    append('invoices', {
      id: requestId, invoice_no: invoiceNo, outlet_id: req.outlet_id, customer_id: req.customer_id,
      invoice_date: date, taxable_paise: totals.taxablePaise, cgst_paise: totals.cgstPaise,
      sgst_paise: totals.sgstPaise, igst_paise: 0, round_off_paise: totals.roundOffPaise,
      total_paise: totals.totalPaise, status: 'issued', billed_by: user.id,
    });
    append('invoice_lines', {
      id: invoiceNo + '-1', invoice_no: invoiceNo, sl_no: 1, sku_id: sku.id, description: sku.description,
      hsn: sku.hsn, qty: 1, rate_incl_tax_paise: req.price_quoted_paise, discount_paise: line.discountPaise,
      taxable_paise: line.taxablePaise, gst_bp: sku.gst_bp, cgst_paise: line.cgstPaise,
      sgst_paise: line.sgstPaise, amount_paise: line.amountPaise, serial: '',
    });
    prepaid.forEach(function (p) {
      updateRow('payments', 'id', p.id, { invoice_no: invoiceNo, sale_request_id: '' });
    });
    (payments || []).forEach(function (p, i) {
      append('payments', {
        id: invoiceNo + '-P' + (i + 1), invoice_no: invoiceNo, sale_request_id: '', mode: p.mode,
        amount_paise: p.amount_paise, utr: p.utr || '', collected_by: user.id, received_at: new Date().toISOString(),
      });
    });
    updateRow('sale_requests', 'id', req.id, { status: 'billed', invoice_no: invoiceNo });
    append('events', {
      id: 'ev-' + invoiceNo, type: 'invoice.issued', recorded_at: new Date().toISOString(),
      actor: user.id, entity_id: invoiceNo, payload: JSON.stringify({ total_paise: totals.totalPaise }),
    });
    return { invoice_no: invoiceNo, totals: totals };
  } finally {
    lock.releaseLock();
  }
}

// ---------------------------------------------------------------- the API the page calls
function api(kind, payload, token) {
  _cache = {};
  const user = sessionUser(token);
  try {
    if (kind === 'login') return login(payload.phone);
    ensureSeeded();
    if (kind === 'me') {
      if (!user) return { error: 'not signed in' };
      return user;
    }
    if (!user) return { error: 'not signed in' };

    if (kind === 'queue') {
      const rows = read('sale_requests').filter(function (q) { return q.status === 'pending'; });
      const custs = read('customers');
      const skus = read('skus');
      return rows.map(function (q) {
        const c = custs.filter(function (x) { return x.id === q.customer_id; })[0] || {};
        const s = skus.filter(function (x) { return x.id === q.sku_id; })[0] || {};
        const paid = read('payments').filter(function (p) { return p.sale_request_id === q.id; })
          .reduce(function (a, p) { return a + Number(p.amount_paise); }, 0);
        return {
          ref: q.id, outlet: q.outlet_id, rep: q.rep, customer: c.name || '', phone: c.phone || '',
          product: s.description || '', price_quoted: rupees(Number(q.price_quoted_paise)),
          paid: rupees(paid),
        };
      });
    }

    if (kind === 'dashboard') {
      const inv = read('invoices').filter(function (i) { return i.status === 'issued'; });
      const gross = inv.reduce(function (a, i) { return a + Number(i.total_paise); }, 0);
      const taxable = inv.reduce(function (a, i) { return a + Number(i.taxable_paise); }, 0);
      const held = read('payments').filter(function (p) { return String(p.sale_request_id).length > 0; })
        .reduce(function (a, p) { return a + Number(p.amount_paise); }, 0);
      const pending = read('sale_requests').filter(function (q) { return q.status === 'pending'; }).length;
      return { invoices: inv.length, gross: rupees(gross), taxable: rupees(taxable),
        cash_holding: rupees(held), queue_pending: pending, delivered_unbilled: 0 };
    }

    if (kind === 'bill') return bill(payload.sale_request_id, payload.payments, user, payload.request_id);

    if (kind === 'invoice') {
      const inv = read('invoices').filter(function (i) { return i.invoice_no === payload.invoice_no; })[0];
      if (!inv) return { error: 'no such invoice' };
      const lines = read('invoice_lines').filter(function (l) { return l.invoice_no === inv.invoice_no; });
      return {
        invoice_no: inv.invoice_no, date: inv.invoice_date, status: inv.status,
        totals: { taxable: rupees(Number(inv.taxable_paise)), cgst: rupees(Number(inv.cgst_paise)),
          sgst: rupees(Number(inv.sgst_paise)), round_off: rupees(Number(inv.round_off_paise)),
          total: rupees(Number(inv.total_paise)) },
        lines: lines.map(function (l) {
          return { description: l.description, qty: l.qty, amount: rupees(Number(l.amount_paise)), serial: l.serial };
        }),
      };
    }

    return { error: 'no such call: ' + kind };
  } catch (err) {
    return { error: String(err && err.message ? err.message : err) };
  }
}

// ---------------------------------------------------------------- web app entry
function doGet() {
  ensureSeeded();
  const t = HtmlService.createTemplateFromFile('index');
  t.version = APP_VERSION + ' · ' + BUILD;
  return t.evaluate()
    .setTitle('cashkhata')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/** Called from the page. Returns JSON so the page has one shape to handle. */
function call(kind, payload, token) {
  return JSON.stringify(api(kind, payload || {}, token || ''));
}
