'use strict';

/* ============================ helpers ============================ */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (x) => Number(x || 0);
const r2 = (p) => Math.round(p) / 100;
const money = (paise) => '₹' + r2(num(paise)).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money0 = (paise) => '₹' + Math.round(num(paise) / 100).toLocaleString('en-IN');
const plain = (paise) => (num(paise) / 100).toFixed(2);
const toPaise = (v) => Math.round((parseFloat(String(v).replace(/[^0-9.\-]/g, '')) || 0) * 100);
const dmy = (iso) => { if (!iso) return ''; const [y, m, d] = String(iso).split('-'); return `${d}/${m}/${y}`; };
const todayISO = () => new Date().toLocaleDateString('en-CA');
const monthStart = () => todayISO().slice(0, 8) + '01';
const qty = (q) => Number(q || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 });

function toast(msg, type = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.textContent = msg;
  $('#toast-root').appendChild(el);
  setTimeout(() => el.remove(), type === 'err' ? 6000 : 3200);
}
const fail = (e) => toast(e && e.message ? e.message : String(e), 'err');

function modal({ title, body, footer, wide }) {
  const root = $('#modal-root');
  root.innerHTML = `<div class="overlay"><div class="modal ${wide ? 'wide' : ''}">
    <div class="modal-head"><h3>${esc(title)}</h3><button class="x" data-close>&times;</button></div>
    <div class="modal-body">${body}</div>
    ${footer ? `<div class="modal-foot">${footer}</div>` : ''}
  </div></div>`;
  const close = () => { root.innerHTML = ''; };
  $$('[data-close]', root).forEach((b) => (b.onclick = close));
  root.querySelector('.overlay').addEventListener('mousedown', (e) => { if (e.target.classList.contains('overlay')) close(); });
  return { root, close };
}

// Display mirror of compliance.creditNoteDeadline: 30 November following the financial year.
function creditNoteDeadlineFor(iso) {
  if (!iso) return null;
  const y = Number(String(iso).slice(0, 4));
  const m = Number(String(iso).slice(5, 7));
  const fyEndYear = m >= 4 ? y + 1 : y;
  return `${fyEndYear}-11-30`;
}

const GST_RATES = [0, 0.25, 3, 5, 12, 18, 28, 40];
const UOMS = ['NOS', 'PCS', 'KG', 'GM', 'LTR', 'ML', 'MTR', 'BOX', 'BAG', 'SET', 'PAIR', 'DOZ', 'SQF', 'HRS'];

const S = {
  view: 'dashboard', meta: null, company: null, parties: [], items: [],
  period: { from: monthStart(), to: todayISO() }, rep: 'daybook', partyId: null, entry: null
};

/* ============================ router ============================ */
const TITLES = {
  dashboard: 'Dashboard', sales: 'Sales invoices', purchases: 'Purchase bills', notes: 'Credit & debit notes',
  receipts: 'Receipts', payments: 'Payments', parties: 'Parties', items: 'Items', reports: 'Reports',
  settings: 'Settings', tradein: 'Trade-in register', schemes: 'Schemes & brand claims'
};

function setActions(html) { $('#topbar-actions').innerHTML = html || ''; }

async function navigate(view, opts = {}) {
  S.view = view;
  $$('#nav .nav-item').forEach((a) => a.classList.toggle('active', a.dataset.view === view || (view === 'entry' && a.dataset.view === opts.parent)));
  $('#page-title').textContent = view === 'entry' ? opts.title || 'Entry' : TITLES[view] || view;
  $('#page-sub').textContent = view === 'entry' ? (opts.sub || '') : subtitleFor(view);
  setActions('');
  const fn = VIEWS[view];
  try { await fn(opts); } catch (e) { fail(e); $('#view').innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

function subtitleFor(view) {
  if (['sales', 'purchases', 'notes', 'receipts', 'payments'].includes(view)) return `${dmy(S.period.from)} — ${dmy(S.period.to)}`;
  if (view === 'reports') return `${dmy(S.period.from)} — ${dmy(S.period.to)}`;
  if (view === 'parties' || view === 'items') return 'Masters';
  if (view === 'settings') return 'Company profile, compliance and data';
  return `FY ${S.company ? S.company.fy_start.slice(0, 4) + '-' + S.company.fy_end.slice(2, 4) : ''}`;
}

const VIEWS = {};

/* ============================ dashboard ============================ */
VIEWS.dashboard = async () => {
  const d = await window.ck.report.dashboard();
  const kpi = (label, value, foot, cls) => `<div class="kpi ${cls || ''}">
      <div class="label">${label}</div><div class="value mono">${value}</div><div class="foot">${foot || ''}</div></div>`;

  $('#view').innerHTML = `
    <div class="grid kpis" style="margin-bottom:14px">
      ${kpi('Today\'s sales', money(d.today_sales_paise), `${d.today_bills} bill(s)`)}
      ${kpi('This month', money(d.mtd_sales_paise), 'Month to date', 'green')}
      ${kpi('Receivable', money(d.receivable_paise), 'From customers', 'amber')}
      ${kpi('Payable', money(d.payable_paise), 'To suppliers', 'red')}
      ${kpi('GST payable (FY)', money(d.gst_payable_paise), 'Output − input credit')}
      ${kpi('Sales this FY', money(d.fytd_sales_paise), `Purchases ${money0(d.fytd_purchase_paise)}`)}
    </div>

    <div class="split">
      <div class="card">
        <div class="card-head"><h3>Recent entries</h3><span class="link" id="go-daybook">Daybook →</span></div>
        <div class="tbl-wrap" style="border:none">
          <table class="tbl"><thead><tr><th>Date</th><th>Voucher</th><th>Party</th><th class="r">Amount</th></tr></thead>
          <tbody>${d.recent.length ? d.recent.map((v) => `
            <tr><td class="nowrap">${dmy(v.vdate)}</td>
            <td><span class="badge ${v.vtype === 'sales' ? 'green' : v.vtype === 'purchase' ? 'blue' : ''}">${esc(v.type_label)}</span>
                <span class="mono" style="margin-left:6px">${esc(v.vno)}</span></td>
            <td>${esc(v.party_name)}</td><td class="r mono">${money(v.total_paise)}</td></tr>`).join('')
      : '<tr><td colspan="4" class="empty">No entries yet — start with a sales invoice.</td></tr>'}</tbody></table>
        </div>
      </div>

      <div>
        <div class="card" style="margin-bottom:14px">
          <div class="card-head"><h3>Top receivables</h3><span class="link" id="go-outstanding">All →</span></div>
          <div class="tbl-wrap" style="border:none">
            <table class="tbl"><thead><tr><th>Party</th><th class="r">Balance</th></tr></thead>
            <tbody>${d.top_receivables.length ? d.top_receivables.map((r) => `
              <tr><td>${esc(r.name)}</td><td class="r mono">${money(r.bal_paise)}</td></tr>`).join('')
      : '<tr><td colspan="2" class="empty">Nothing outstanding.</td></tr>'}</tbody></table>
          </div>
        </div>
        <div class="card">
          <div class="card-head"><h3>Low stock</h3><span class="link" id="go-items">Items →</span></div>
          <div class="tbl-wrap" style="border:none">
            <table class="tbl"><thead><tr><th>Item</th><th class="r">In stock</th><th class="r">Reorder at</th></tr></thead>
            <tbody>${d.low_stock.length ? d.low_stock.map((i) => `
              <tr><td>${esc(i.name)}</td><td class="r mono">${qty(i.stock_qty)}</td><td class="r mono">${qty(i.reorder_qty)}</td></tr>`).join('')
      : '<tr><td colspan="3" class="empty">No low-stock items.</td></tr>'}</tbody></table>
          </div>
        </div>
      </div>
    </div>`;

  setActions(`<button class="btn" id="d-purchase">+ Purchase</button>
              <button class="btn primary" id="d-sale">+ New invoice</button>`);
  $('#d-sale').onclick = () => navigate('entry', { vtype: 'sales', parent: 'sales', title: 'New sales invoice' });
  $('#d-purchase').onclick = () => navigate('entry', { vtype: 'purchase', parent: 'purchases', title: 'New purchase bill' });
  $('#go-daybook').onclick = () => { S.rep = 'daybook'; navigate('reports'); };
  $('#go-outstanding').onclick = () => { S.rep = 'outstanding'; navigate('reports'); };
  $('#go-items').onclick = () => navigate('items');
};

/* ============================ voucher lists ============================ */
function periodFilters(extra = '') {
  return `<div class="filters">
    <div class="field"><label>From</label><input type="date" class="in" id="f-from" value="${S.period.from}"></div>
    <div class="field"><label>To</label><input type="date" class="in" id="f-to" value="${S.period.to}"></div>
    ${extra}
    <button class="btn" id="f-apply">Apply</button>
    <button class="btn ghost" id="f-mtd">This month</button>
    <button class="btn ghost" id="f-fy">This FY</button>
  </div>`;
}

function bindPeriod(onApply) {
  const apply = () => {
    S.period.from = $('#f-from').value || S.period.from;
    S.period.to = $('#f-to').value || S.period.to;
    $('#page-sub').textContent = `${dmy(S.period.from)} — ${dmy(S.period.to)}`;
    onApply();
  };
  $('#f-apply').onclick = apply;
  $('#f-mtd').onclick = () => { S.period = { from: monthStart(), to: todayISO() }; onApply(); };
  $('#f-fy').onclick = () => { S.period = { from: S.company.fy_start, to: S.company.fy_end }; onApply(); };
}

VIEWS.sales = async () => {
  await listVouchers('sales', 'New invoice');
};
VIEWS.purchases = async () => {
  await listVouchers('purchase', 'New purchase');
};
VIEWS.receipts = async () => {
  await listVouchers('receipt', 'New receipt');
};
VIEWS.payments = async () => {
  await listVouchers('payment', 'New payment');
};
VIEWS.notes = async () => {
  $('#view').innerHTML = `<div class="filters">
      <button class="btn primary" id="n-cr">+ Credit note (sales return)</button>
      <button class="btn" id="n-db">+ Debit note (purchase return)</button>
    </div><div id="notes-list"></div>`;
  $('#n-cr').onclick = () => navigate('entry', { vtype: 'credit_note', parent: 'notes', title: 'New credit note' });
  $('#n-db').onclick = () => navigate('entry', { vtype: 'debit_note', parent: 'notes', title: 'New debit note' });
  const cr = await window.ck.voucher.list({ vtype: 'credit_note', from: S.period.from, to: S.period.to });
  const db = await window.ck.voucher.list({ vtype: 'debit_note', from: S.period.from, to: S.period.to });
  $('#notes-list').innerHTML = `<div class="sec-title">Credit notes</div>${voucherTable(cr)}
    <div class="sec-title">Debit notes</div>${voucherTable(db)}`;
  bindVoucherTable();
};

function voucherTable(rows) {
  if (!rows.length) return '<div class="card"><div class="empty">Nothing here yet.</div></div>';
  return `<div class="tbl-wrap"><table class="tbl">
    <thead><tr><th>Date</th><th>Voucher no</th><th>Party</th><th class="r">Taxable</th><th class="r">GST</th>
    <th class="r">Total</th><th>Status</th><th></th></tr></thead>
    <tbody>${rows.map((v) => `<tr data-id="${v.id}">
      <td class="nowrap">${dmy(v.vdate)}</td>
      <td class="mono">${esc(v.vno)}</td>
      <td>${esc(v.party_name)}${v.party_gstin ? ` <span class="hint">${esc(v.party_gstin)}</span>` : ''}</td>
      <td class="r mono">${money(v.taxable_paise)}</td>
      <td class="r mono">${money(num(v.cgst_paise) + num(v.sgst_paise) + num(v.igst_paise) + num(v.cess_paise))}</td>
      <td class="r mono"><b>${money(v.total_paise)}</b></td>
      <td>${v.status === 'cancelled' ? '<span class="badge red">Cancelled</span>' : '<span class="badge green">Active</span>'}</td>
      <td class="nowrap">
        <button class="btn sm ghost" data-open="${v.id}">View</button>
        <button class="btn sm ghost" data-print="${v.id}">Print</button>
      </td></tr>`).join('')}</tbody></table></div>`;
}

async function listVouchers(vtype, newLabel) {
  const rows = await window.ck.voucher.list({ vtype, from: S.period.from, to: S.period.to });
  const tot = rows.reduce((a, v) => a + num(v.total_paise), 0);
  $('#view').innerHTML = `${periodFilters(`<div class="field grow"><label>Search</label>
      <input class="in" id="f-q" placeholder="Voucher no or party"></div>`)}
    <div id="vlist">${voucherTable(rows)}</div>
    <div class="hint" style="margin-top:8px">${rows.length} voucher(s) · total ${money(tot)}</div>`;
  bindPeriod(() => listVouchers(vtype, newLabel));
  $('#f-q').oninput = (e) => {
    const q = e.target.value.toLowerCase();
    $$('#vlist tbody tr').forEach((tr) => {
      tr.style.display = tr.textContent.toLowerCase().includes(q) ? '' : 'none';
    });
  };
  setActions(`<button class="btn primary" id="v-new">+ ${newLabel}</button>`);
  $('#v-new').onclick = () => navigate('entry', { vtype, parent: S.view, title: newLabel });
  bindVoucherTable();
}

function bindVoucherTable() {
  $$('[data-open]').forEach((b) => (b.onclick = () => openVoucher(num(b.dataset.open))));
  $$('[data-print]').forEach((b) => (b.onclick = async () => {
    try { await window.ck.invoice.print({ id: num(b.dataset.print) }); } catch (e) { fail(e); }
  }));
}

async function openVoucher(id) {
  const v = await window.ck.voucher.get({ id });
  const lineRows = (v.lines || []).map((l, i) => `<tr>
      <td class="c">${i + 1}</td><td>${esc(l.description || '')}</td><td class="c">${esc(l.hsn || '')}</td>
      <td class="r">${qty(l.qty)}</td><td class="r">${plain(l.rate_paise)}</td>
      <td class="r">${plain(l.taxable_paise)}</td><td class="c">${l.gst_rate}%</td>
      <td class="r">${plain(l.total_paise)}</td></tr>`).join('');
  const entryRows = (v.entries || []).map((e) => `<tr>
      <td>${esc(e.ledger)}</td><td class="hint">${esc(e.grp)}</td>
      <td class="r">${e.debit_paise ? plain(e.debit_paise) : ''}</td>
      <td class="r">${e.credit_paise ? plain(e.credit_paise) : ''}</td></tr>`).join('');

  const m = modal({
    title: `${v.type_label} · ${v.vno}`, wide: true,
    body: `
      <div class="split" style="margin-bottom:12px">
        <div><div class="hint">Date</div><div>${dmy(v.vdate)}</div>
          <div class="hint" style="margin-top:8px">Party</div><div>${esc(v.party ? v.party.name : '—')}</div>
          ${v.party && v.party.gstin ? `<div class="hint">${esc(v.party.gstin)}</div>` : ''}</div>
        <div><div class="hint">Place of supply</div><div>${esc(v.place_of_supply)} ${v.interstate ? '<span class="badge amber">Inter-state</span>' : '<span class="badge">Intra-state</span>'}</div>
          <div class="hint" style="margin-top:8px">Status</div>
          <div>${v.status === 'cancelled' ? `<span class="badge red">Cancelled</span> <span class="hint">${esc(v.cancel_reason || '')}</span>` : '<span class="badge green">Active</span>'}</div></div>
      </div>
      ${(v.lines || []).length ? `<div class="tbl-wrap"><table class="tbl">
        <thead><tr><th class="c">#</th><th>Item</th><th class="c">HSN</th><th class="r">Qty</th><th class="r">Rate</th>
        <th class="r">Taxable</th><th class="c">GST</th><th class="r">Amount</th></tr></thead>
        <tbody>${lineRows}</tbody></table></div>` : ''}
      <div class="totals-box">
        <div class="row"><span>Taxable</span><span class="mono">${money(v.taxable_paise)}</span></div>
        ${num(v.igst_paise) ? `<div class="row"><span>IGST</span><span class="mono">${money(v.igst_paise)}</span></div>` : ''}
        ${num(v.cgst_paise) ? `<div class="row"><span>CGST</span><span class="mono">${money(v.cgst_paise)}</span></div>
          <div class="row"><span>SGST</span><span class="mono">${money(v.sgst_paise)}</span></div>` : ''}
        ${num(v.cess_paise) ? `<div class="row"><span>Cess</span><span class="mono">${money(v.cess_paise)}</span></div>` : ''}
        ${num(v.bill_discount_paise) ? `<div class="row"><span>Bill discount</span><span class="mono">${money(v.bill_discount_paise)}</span></div>` : ''}
        ${num(v.roundoff_paise) ? `<div class="row"><span>Round off</span><span class="mono">${money(v.roundoff_paise)}</span></div>` : ''}
        <div class="row grand"><span>Total</span><span class="mono">${money(v.total_paise)}</span></div>
        ${num(v.exchange_paise) ? `<div class="row"><span>Exchange / trade-in</span><span class="mono">− ${money(v.exchange_paise)}</span></div>` : ''}
        ${num(v.cash_paise) ? `<div class="row"><span>Cash</span><span class="mono">${money(v.cash_paise)}</span></div>` : ''}
        ${num(v.upi_paise) ? `<div class="row"><span>UPI</span><span class="mono">${money(v.upi_paise)}</span></div>` : ''}
        ${num(v.card_paise) ? `<div class="row"><span>Card</span><span class="mono">${money(v.card_paise)}</span></div>` : ''}
        ${num(v.financed_paise) ? `<div class="row"><span>Financed</span><span class="mono">${money(v.financed_paise)}</span></div>` : ''}
        ${num(v.balance_paise) ? `<div class="row"><span><b>Balance due</b></span><span class="mono"><b>${money(v.balance_paise)}</b></span></div>` : ''}
      </div>
      ${(v.entries || []).length ? `<div class="sec-title">Ledger effect (double entry)</div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Ledger</th><th>Group</th><th class="r">Debit</th><th class="r">Credit</th></tr></thead>
        <tbody>${entryRows}</tbody></table></div>` : ''}
      ${v.narration ? `<div class="hint" style="margin-top:10px">Narration: ${esc(v.narration)}</div>` : ''}`,
    footer: `<button class="btn" data-close>Close</button>
      ${v.status === 'active' ? '<button class="btn danger" id="v-cancel">Cancel voucher</button>' : ''}
      <button class="btn" id="v-pdf">Save PDF</button>
      <button class="btn primary" id="v-print">Print</button>`
  });
  $('#v-print', m.root).onclick = async () => { try { await window.ck.invoice.print({ id }); } catch (e) { fail(e); } };
  $('#v-pdf', m.root).onclick = async () => {
    try { const r = await window.ck.invoice.pdf({ id }); if (r.saved) toast('PDF saved: ' + r.path, 'ok'); } catch (e) { fail(e); }
  };
  const cb = $('#v-cancel', m.root);
  if (cb) cb.onclick = () => { m.close(); cancelVoucher(id); };
}

function cancelVoucher(id) {
  const m = modal({
    title: 'Cancel voucher',
    body: `<p class="hint" style="margin-top:0">A cancelled voucher keeps its number (no gaps in the series, as GST requires) but stops affecting stock, ledgers and returns. This action is recorded in the audit trail.</p>
      <div class="field"><label>Reason</label><input class="in" id="c-reason" placeholder="e.g. wrong party, duplicate entry"></div>`,
    footer: `<button class="btn" data-close>Back</button><button class="btn danger" id="c-do">Cancel voucher</button>`
  });
  $('#c-do', m.root).onclick = async () => {
    try {
      await window.ck.voucher.cancel({ id, reason: $('#c-reason', m.root).value });
      m.close(); toast('Voucher cancelled', 'ok'); navigate(S.view);
    } catch (e) { fail(e); }
  };
}

/* ============================ voucher entry ============================ */
function blankLine() {
  return { item_id: null, description: '', hsn: '', qty: 1, uom: 'NOS', rate_paise: 0, discount_pct: 0, gst_rate: 18, cess_rate: 0 };
}

VIEWS.entry = async (opts) => {
  const vtype = opts.vtype;
  const isItem = ['sales', 'purchase', 'credit_note', 'debit_note'].includes(vtype);
  const [parties, items] = await Promise.all([window.ck.party.list({}), window.ck.item.list({})]);
  S.parties = parties; S.items = items;

  // 4.2: a credit note names the invoice it corrects
  let origOpts = '';
  if (vtype === 'credit_note') {
    const recent = await window.ck.voucher.list({ vtype: 'sales', from: '2000-01-01', to: '2099-12-31' });
    origOpts = recent.map((v) => `<option value="${v.id}">${esc(v.vno)} · ${esc(v.party_name)} · ${dmy(v.vdate)} · ${money(v.total_paise)}</option>`).join('');
  }
  const E = {
    vtype, vdate: todayISO(), party_id: null, mode: vtype === 'sales' ? 'credit' : 'credit',
    place_of_supply: S.company.state_code, narration: '',
    lines: isItem ? [blankLine()] : [], amount_paise: 0, journal_lines: []
  };
  S.entry = E;

  const partyOpts = parties
    .filter((p) => vtype === 'journal' ? true : (p.kind === 'both' || p.kind === (VT_KIND[vtype] || 'customer')))
    .map((p) => `<option value="${p.id}">${esc(p.name)}${p.gstin ? ' · ' + esc(p.gstin) : ''}</option>`).join('');

  if (isItem) {
    $('#view').innerHTML = `
      <div class="card card-pad" style="margin-bottom:14px">
        <div class="entry-head">
          <div class="field"><label>Voucher no</label><input class="in" id="e-vno" readonly value="${esc(await window.ck.voucher.peek({ vtype, vdate: E.vdate }))}"></div>
          <div class="field"><label>Date</label><input type="date" class="in" id="e-date" value="${E.vdate}"></div>
          ${vtype === 'credit_note' ? `<div class="field span4"><label>Against invoice *</label>
            <select class="in" id="e-orig"><option value="">— select the invoice this credit note corrects —</option>
              ${origOpts}</select>
            <div id="e-cn-deadline" class="hint"></div></div>` : ''}
          <div class="field span2"><label>Party ${VT_KIND[vtype] === 'supplier' ? '(supplier)' : '(customer)'}</label>
            <div style="display:flex;gap:6px">
              <select class="in" id="e-party"><option value="">— select —</option>${partyOpts}</select>
              <button class="btn" id="e-newparty" title="Add party">+</button>
            </div></div>
          <div class="field"><label>Place of supply</label><select class="in" id="e-pos">
            ${S.meta.states.map(([c, n]) => `<option value="${c}" ${c === S.company.state_code ? 'selected' : ''}>${c} — ${esc(n)}</option>`).join('')}
          </select></div>
          <div class="field"><label>Payment</label><select class="in" id="e-mode">
            <option value="credit">Credit (on account)</option><option value="cash">Cash</option><option value="bank">Bank / UPI</option>
          </select></div>
          <div class="field span2"><label>Narration</label><input class="in" id="e-narr" placeholder="Optional note"></div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>Items</h3>
          <div><button class="btn sm" id="e-additem">+ Add item</button></div></div>
        <div style="padding:10px 14px 14px">
          <table class="line-tbl" id="e-lines">
            <thead><tr>
              <th style="width:30px">#</th><th style="width:210px">Item</th><th>Description</th>
              <th style="width:90px">HSN</th><th style="width:80px">Qty</th><th style="width:80px">Unit</th>
              <th style="width:100px">Rate ₹</th><th style="width:70px">Disc %</th><th style="width:80px">GST %</th>
              <th style="width:110px" class="r">Amount</th><th style="width:34px"></th>
            </tr></thead>
            <tbody></tbody>
          </table>
          <div class="totals-box">
            <div class="row"><span>Sub total (shelf price)</span><span class="mono" id="t-sub">₹0.00</span></div>
            <div class="row" id="t-disc-row" style="display:none"><span>Item discount</span><span class="mono" id="t-disc">₹0.00</span></div>
            <div class="row" id="t-bd-row" style="display:none"><span>Bill discount</span><span class="mono" id="t-bd">₹0.00</span></div>
            <div class="row"><span>Taxable value</span><span class="mono" id="t-taxable">₹0.00</span></div>
            <div class="row"><span id="t-cgst-l">CGST</span><span class="mono" id="t-cgst">₹0.00</span></div>
            <div class="row"><span id="t-sgst-l">SGST</span><span class="mono" id="t-sgst">₹0.00</span></div>
            <div class="row" id="t-cess-row" style="display:none"><span>Cess</span><span class="mono" id="t-cess">₹0.00</span></div>
            <div class="row" id="t-ro-row" style="display:none"><span>Round off</span><span class="mono" id="t-ro">₹0.00</span></div>
            <div class="row grand"><span>Total</span><span class="mono" id="t-total">₹0.00</span></div>
            <div class="row" id="t-exch-row" style="display:none"><span>Exchange / trade-in</span><span class="mono" id="t-exch">− ₹0.00</span></div>
            <div class="row" id="t-bal-row" style="display:none"><span>Balance due</span><span class="mono" id="t-bal">₹0.00</span></div>
          </div>
        </div>
      </div>

      <div class="card" style="margin-top:14px">
        <div class="card-head"><h3>Discounts, exchange &amp; payment</h3>
          <span class="hint">${S.company.price_mode === 'exclusive' ? 'Prices are before GST' : 'Prices include GST'}</span></div>
        <div style="padding:12px 14px 14px">
          <div class="form-grid">
            <div class="field"><label>Bill discount ₹</label><input class="in" id="e-bdisc" placeholder="0.00" inputmode="decimal"></div>
            ${vtype === 'purchase' ? `<div class="field"><label>Freight / landed cost ₹</label>
              <input class="in" id="e-landed" placeholder="0.00" inputmode="decimal"></div>` : ''}
            <div class="field"><label>Exchange / old unit ₹</label><input class="in" id="e-exch" placeholder="0.00" inputmode="decimal" ${vtype === 'sales' ? '' : 'disabled'}></div>
            <div class="field"><label>Cash ₹</label><input class="in" id="e-cash" placeholder="0.00" inputmode="decimal"></div>
            <div class="field"><label>UPI ₹</label><input class="in" id="e-upi" placeholder="0.00" inputmode="decimal"></div>
            <div class="field"><label>Card ₹</label><input class="in" id="e-card" placeholder="0.00" inputmode="decimal"></div>
            <div class="field"><label>Financed (loan) ₹</label><input class="in" id="e-fin" placeholder="0.00" inputmode="decimal"></div>
            <div class="field span2"><label>Balance due after payment</label>
              <input class="in" id="e-balance" readonly value="₹0.00"></div>
          </div>
          <div id="e-cashwarn" class="hint" style="margin-top:10px;display:none;color:var(--red)"></div>
        </div>
      </div>`;

    renderLines(E);
    const origSel = $('#e-orig');
    if (origSel) origSel.onchange = async () => {
      const id = num(origSel.value);
      if (!id) return;
      const v = await window.ck.voucher.get({ id });
      E.ref_voucher_id = id;
      E.party_id = v.party_id;
      $('#e-party').value = String(v.party_id);
      $('#e-pos').value = v.place_of_supply || S.company.state_code;
      E.place_of_supply = v.place_of_supply || S.company.state_code;
      E.lines = (v.lines || []).map((l) => ({
        item_id: l.item_id, description: l.description, hsn: l.hsn, qty: l.qty,
        uom: l.uom, rate_paise: l.rate_paise, discount_pct: l.discount_pct,
        gst_rate: l.gst_rate, cess_rate: l.cess_rate
      }));
      if (!E.lines.length) E.lines = [blankLine()];
      renderLines(E);
      const box = $('#e-cn-deadline');
      if (box) {
        const d = creditNoteDeadlineFor(v.vdate);
        const live = d && todayISO() <= d;
        box.innerHTML = `A credit note for ${esc(v.vno)} (${dmy(v.vdate)}) can be issued up to <b>${dmy(d)}</b> — `
          + (live ? '<span style="color:var(--green)">still open</span>' : '<span style="color:var(--red)">window closed; this is a late correction, check with your CA</span>');
      }
      toast(`Loaded ${v.vno} — ${v.lines.length} line(s)`, 'ok');
    };
    $('#e-additem').onclick = () => { readLines(E); E.lines.push(blankLine()); renderLines(E); };
    $('#e-party').onchange = (e) => {
      E.party_id = num(e.target.value);
      const p = S.parties.find((x) => x.id === E.party_id);
      if (p && p.state_code) { $('#e-pos').value = p.state_code; E.place_of_supply = p.state_code; }
      recalc(E);
    };
    $('#e-pos').onchange = (e) => { E.place_of_supply = e.target.value; recalc(E); };
    ['e-bdisc', 'e-exch', 'e-cash', 'e-upi', 'e-card', 'e-fin', 'e-landed'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.oninput = () => recalc(E);
    });
    $('#e-date').onchange = async (e) => {
      E.vdate = e.target.value;
      $('#e-vno').value = await window.ck.voucher.peek({ vtype, vdate: E.vdate });
    };
    $('#e-newparty').onclick = () => partyForm(null, async (p) => {
      S.parties = await window.ck.party.list({});
      const sel = $('#e-party');
      sel.insertAdjacentHTML('beforeend', `<option value="${p.id}">${esc(p.name)}</option>`);
      sel.value = String(p.id); sel.onchange({ target: sel });
    });
  } else if (vtype === 'journal') {
    const ledgers = await window.ck.ledger.list();
    $('#view').innerHTML = `
      <div class="card card-pad" style="margin-bottom:14px">
        <div class="entry-head">
          <div class="field"><label>Voucher no</label><input class="in" id="e-vno" readonly value="${esc(await window.ck.voucher.peek({ vtype, vdate: E.vdate }))}"></div>
          <div class="field"><label>Date</label><input type="date" class="in" id="e-date" value="${E.vdate}"></div>
          <div class="field span2"><label>Narration</label><input class="in" id="e-narr" placeholder="Why is this entry being passed?"></div>
        </div>
      </div>
      <div class="card"><div class="card-head"><h3>Journal lines</h3><button class="btn sm" id="j-add">+ Add line</button></div>
        <div style="padding:10px 14px 14px"><table class="line-tbl" id="j-lines">
          <thead><tr><th>Ledger</th><th style="width:110px">Dr / Cr</th><th style="width:150px" class="r">Amount ₹</th><th style="width:34px"></th></tr></thead>
          <tbody></tbody></table>
          <div class="totals-box"><div class="row"><span>Debit</span><span class="mono" id="j-dr">₹0.00</span></div>
          <div class="row"><span>Credit</span><span class="mono" id="j-cr">₹0.00</span></div></div></div></div>`;
    E.ledgers = ledgers;
    const jrow = (l = {}) => `<tr>
      <td><select class="in j-led">${ledgers.map((x) => `<option value="${x.id}" ${l.ledger_id === x.id ? 'selected' : ''}>${esc(x.name)} · ${esc(x.grp)}</option>`).join('')}</select></td>
      <td><select class="in j-type"><option value="dr" ${l.type === 'dr' ? 'selected' : ''}>Debit</option><option value="cr" ${l.type === 'cr' ? 'selected' : ''}>Credit</option></select></td>
      <td class="num"><input class="in j-amt" value="${l.amount_paise ? plain(l.amount_paise) : ''}" placeholder="0.00"></td>
      <td><button class="btn sm ghost j-del">✕</button></td></tr>`;
    const tbody = $('#j-lines tbody');
    tbody.innerHTML = jrow() + jrow();
    const jrec = () => {
      let dr = 0, cr = 0;
      $$('#j-lines tbody tr').forEach((tr) => {
        const a = toPaise($('.j-amt', tr).value);
        if ($('.j-type', tr).value === 'dr') dr += a; else cr += a;
      });
      $('#j-dr').textContent = money(dr); $('#j-cr').textContent = money(cr);
      $('#j-cr').style.color = dr === cr ? '' : 'var(--red)';
    };
    $('#j-add').onclick = () => { tbody.insertAdjacentHTML('beforeend', jrow()); jrec(); };
    tbody.oninput = jrec; tbody.onchange = jrec;
    tbody.onclick = (e) => { if (e.target.classList.contains('j-del') && tbody.children.length > 2) { e.target.closest('tr').remove(); jrec(); } };
    $('#e-date').onchange = async (e) => { E.vdate = e.target.value; $('#e-vno').value = await window.ck.voucher.peek({ vtype, vdate: E.vdate }); };
  } else {
    // receipt / payment
    $('#view').innerHTML = `
      <div class="card card-pad" style="max-width:720px">
        <div class="entry-head" style="grid-template-columns:1fr 1fr">
          <div class="field"><label>Voucher no</label><input class="in" id="e-vno" readonly value="${esc(await window.ck.voucher.peek({ vtype, vdate: E.vdate }))}"></div>
          <div class="field"><label>Date</label><input type="date" class="in" id="e-date" value="${E.vdate}"></div>
          <div class="field span2"><label>${vtype === 'receipt' ? 'Received from' : 'Paid to'}</label>
            <select class="in" id="e-party"><option value="">— select —</option>${partyOpts}</select></div>
          <div class="field"><label>Amount ₹</label><input class="in" id="e-amount" placeholder="0.00"></div>
          <div class="field"><label>Mode</label><select class="in" id="e-mode"><option value="cash">Cash</option><option value="bank">Bank / UPI</option></select></div>
          <div class="field span2"><label>Narration</label><input class="in" id="e-narr"></div>
        </div>
      </div>`;
    $('#e-party').onchange = (e) => { E.party_id = num(e.target.value); };
    $('#e-date').onchange = async (e) => { E.vdate = e.target.value; $('#e-vno').value = await window.ck.voucher.peek({ vtype, vdate: E.vdate }); };
  }

  setActions(`<button class="btn" id="e-cancel">Discard</button><button class="btn primary" id="e-save">Save (Ctrl+S)</button>`);
  $('#e-cancel').onclick = () => navigate(opts.parent || 'sales');
  $('#e-save').onclick = () => saveEntry(E, vtype, opts);
};

const VT_KIND = { sales: 'customer', purchase: 'supplier', credit_note: 'customer', debit_note: 'supplier', receipt: 'customer', payment: 'supplier' };

function renderLines(E) {
  const tbody = $('#e-lines tbody');
  if (!tbody) return;
  tbody.innerHTML = E.lines.map((l, i) => {
    const itemOpts = S.items.map((it) => `<option value="${it.id}" ${l.item_id === it.id ? 'selected' : ''}>${esc(it.name)}</option>`).join('');
    return `<tr data-i="${i}">
      <td class="c">${i + 1}</td>
      <td><select class="in l-item"><option value="">— free text —</option>${itemOpts}</select></td>
      <td><input class="in l-desc" value="${esc(l.description)}" placeholder="Description">
        ${l.margin_note ? `<div class="hint" style="margin-top:2px">${esc(l.margin_note)}</div>` : ''}</td>
      <td><input class="in l-hsn" value="${esc(l.hsn)}"></td>
      <td class="num"><input class="in l-qty" value="${l.qty}" inputmode="decimal"></td>
      <td><input class="in l-uom" value="${esc(l.uom)}" list="uoms"></td>
      <td class="num"><input class="in l-rate" value="${plain(l.rate_paise)}" inputmode="decimal"></td>
      <td class="num"><input class="in l-disc" value="${l.discount_pct}" inputmode="decimal"></td>
      <td><select class="in l-gst">${GST_RATES.map((r) => `<option value="${r}" ${num(l.gst_rate) === r ? 'selected' : ''}>${r}%</option>`).join('')}</select></td>
      <td class="num mono" data-amt>0.00</td>
      <td><button class="btn sm ghost l-del">✕</button></td>
    </tr>`;
  }).join('') + `<datalist id="uoms">${UOMS.map((u) => `<option>${u}</option>`).join('')}</datalist>`;

  tbody.onchange = (e) => {
    const tr = e.target.closest('tr');
    const i = num(tr.dataset.i);
    if (e.target.classList.contains('l-item')) {
      const it = S.items.find((x) => x.id === num(e.target.value));
      if (it) {
        E.lines[i].item_id = it.id;
        E.lines[i].description = it.name;
        E.lines[i].hsn = it.hsn || '';
        E.lines[i].uom = it.uom || 'NOS';
        E.lines[i].gst_rate = num(it.gst_rate);
        E.lines[i].cess_rate = num(it.cess_rate);
        E.lines[i].rate_paise = E.vtype === 'purchase' ? num(it.purchase_paise) || num(it.sale_paise) : num(it.sale_paise);
        readLines(E);
        renderLines(E);
        recalc(E);
        // 2.1/2.2: the price and the rate in force on the voucher's date, not the ones on file
        const date = $('#e-date') ? $('#e-date').value : E.vdate;
        Promise.all([
          window.ck.phase2.priceOn({ item_id: it.id, date }),
          window.ck.phase2.rateOn({ hsn: it.hsn || '', date }),
          it.margin_scheme ? window.ck.phase3.lots({ item_id: it.id }) : Promise.resolve([])
        ]).then(([price, rule, lots]) => {
          if (price) {
            E.lines[i].rate_paise = E.vtype === 'purchase'
              ? (num(price.purchase_paise) || num(price.sale_paise))
              : num(price.sale_paise);
          }
          if (rule) { E.lines[i].gst_rate = num(rule.gst_rate); E.lines[i].cess_rate = num(rule.cess_rate); }
          // 3.1: a margin item is sold against the unit taken in, oldest first
          if (lots && lots.length) {
            E.lines[i].margin_lot_id = lots[0].id;
            E.lines[i].margin_note = `margin lot ${lots[0].imei || '#' + lots[0].id} · bought in at ${money(lots[0].buyback_paise)}`;
            toast(`Margin lot attached · bought in at ${money(lots[0].buyback_paise)}`, 'ok');
          } else if (it.margin_scheme) {
            E.lines[i].margin_lot_id = null;
            E.lines[i].margin_note = 'no trade-in lot in stock — this will be taxed on the full price';
          }
          renderLines(E);
          recalc(E);
          if (rule) toast(`HSN ${it.hsn}: ${rule.gst_rate}% applies on ${dmy(date)}`, 'ok');
        }).catch(() => {});
        return;
      }
    }
    readLines(E); recalc(E);
  };
  tbody.oninput = () => { readLines(E); recalc(E); };
  tbody.onclick = (e) => {
    if (e.target.classList.contains('l-del')) {
      readLines(E);
      if (E.lines.length === 1) { E.lines = [blankLine()]; } else E.lines.splice(num(e.target.closest('tr').dataset.i), 1);
      renderLines(E); recalc(E);
    }
  };
  recalc(E);
}

function readLines(E) {
  const rows = $$('#e-lines tbody tr');
  E.lines = rows.map((tr, i) => ({
    ...(E.lines[i] || {}),
    item_id: num($('.l-item', tr).value) || null,
    description: $('.l-desc', tr).value,
    hsn: $('.l-hsn', tr).value,
    qty: parseFloat($('.l-qty', tr).value) || 0,
    uom: $('.l-uom', tr).value,
    rate_paise: toPaise($('.l-rate', tr).value),
    discount_pct: parseFloat($('.l-disc', tr).value) || 0,
    gst_rate: num($('.l-gst', tr).value),
    cess_rate: E.lines[0] ? num(E.lines[0].cess_rate) : 0
  }));
}

function entryMoneyInputs() {
  const val = (id) => (document.getElementById(id) ? toPaise(document.getElementById(id).value) : 0);
  return {
    billDiscountPaise: val('e-bdisc'), exchangePaise: val('e-exch'),
    cashPaise: val('e-cash'), upiPaise: val('e-upi'), cardPaise: val('e-card'), financedPaise: val('e-fin'),
    landedCostPaise: val('e-landed')
  };
}

// Preview only — the main process recomputes with the same module (src/money.js) before saving.
function computeTotals(E) {
  const c = S.company;
  const inclusive = c.price_mode !== 'exclusive';
  const divisor = inclusive ? c.discount_mode !== 'percent' : false;
  const lines = E.lines.map((l) => ({
    qty: num(l.qty),
    ratePaise: inclusive ? num(l.rate_paise) : Math.round(num(l.rate_paise) * (1 + num(l.gst_rate) / 100)),
    discountPct: num(l.discount_pct),
    gstRate: num(l.gst_rate),
    cessRate: num(l.cess_rate)
  }));
  const money = entryMoneyInputs();
  return window.Money.computeBill(lines, {
    ...money,
    sellerState: c.state_code,
    buyerState: E.place_of_supply || c.state_code,
    divisor, roundOff: !!c.round_off
  });
}

function recalc(E) {
  if (!E.lines || !$('#t-taxable')) return;
  const t = computeTotals(E);
  $$('#e-lines tbody tr').forEach((tr, i) => {
    const cell = $('[data-amt]', tr);
    if (cell) cell.textContent = plain(t.lines[i] ? t.lines[i].netPaise : 0);
  });
  $('#t-sub').textContent = money(t.grossPaise);
  $('#t-disc').textContent = money(t.itemDiscountPaise);
  $('#t-disc-row').style.display = t.itemDiscountPaise ? '' : 'none';
  $('#t-bd').textContent = money(t.billDiscountPaise);
  $('#t-bd-row').style.display = t.billDiscountPaise ? '' : 'none';
  $('#t-taxable').textContent = money(t.taxablePaise);
  if (t.interState) {
    $('#t-cgst-l').textContent = 'IGST'; $('#t-cgst').textContent = money(t.igstPaise);
    $('#t-sgst-l').parentElement.style.display = 'none';
  } else {
    $('#t-cgst-l').textContent = 'CGST'; $('#t-cgst').textContent = money(t.cgstPaise);
    $('#t-sgst-l').parentElement.style.display = '';
    $('#t-sgst').textContent = money(t.sgstPaise);
  }
  $('#t-cess-row').style.display = t.cessPaise ? '' : 'none';
  $('#t-cess').textContent = money(t.cessPaise);
  $('#t-ro-row').style.display = t.roundOffPaise ? '' : 'none';
  $('#t-ro').textContent = money(t.roundOffPaise);
  $('#t-total').textContent = money(t.grandPaise);
  $('#t-exch-row').style.display = t.exchangePaise ? '' : 'none';
  $('#t-exch').textContent = '− ' + money(t.exchangePaise);
  $('#t-bal-row').style.display = t.balancePaise ? '' : 'none';
  $('#t-bal').textContent = money(t.balancePaise);
  const bal = $('#e-balance');
  if (bal) {
    bal.value = money(t.balancePaise);
    bal.style.color = t.balancePaise > 0 ? 'var(--red)' : 'var(--green)';
  }
  // 1.4 limb (a), shown live: a warning, never a block
  const warn = $('#e-cashwarn');
  if (warn) {
    const limit = (S.limits && S.limits.cash_paise) || 20000000;
    if (t.cashPaise >= limit) {
      warn.style.display = '';
      warn.innerHTML = `Section 269ST: ${money(t.cashPaise)} in cash on one bill reaches the ₹2,00,000 limit. The penalty is 100% of the amount, and it falls on you.`;
    } else {
      warn.style.display = 'none';
    }
  }
}

async function saveEntry(E, vtype, opts) {
  try {
    const isItem = ['sales', 'purchase', 'credit_note', 'debit_note'].includes(vtype);
    const payload = { vtype, vdate: $('#e-date').value, narration: $('#e-narr') ? $('#e-narr').value : '' };
    if (isItem) {
      readLines(E);
      payload.party_id = num($('#e-party').value);
      payload.place_of_supply = $('#e-pos').value;
      payload.mode = $('#e-mode').value;
      if (E.ref_voucher_id) payload.ref_voucher_id = E.ref_voucher_id;
      Object.assign(payload, entryMoneyInputs());
      if (payload.landedCostPaise) payload.landed_cost_paise = payload.landedCostPaise;
      delete payload.landedCostPaise;
      payload.lines = E.lines.filter((l) => num(l.qty) > 0 && (l.description || l.item_id));
      if (!payload.party_id) throw new Error('Select a party');
      if (!payload.lines.length) throw new Error('Add at least one item line');
    } else if (vtype === 'journal') {
      const jl = [];
      $$('#j-lines tbody tr').forEach((tr) => {
        const amt = toPaise($('.j-amt', tr).value);
        if (amt > 0) jl.push({ ledger_id: num($('.j-led', tr).value), type: $('.j-type', tr).value, amount_paise: amt });
      });
      payload.journal_lines = jl;
    } else {
      payload.party_id = num($('#e-party').value);
      payload.amount_paise = toPaise($('#e-amount').value);
      payload.mode = $('#e-mode').value;
      if (!payload.party_id) throw new Error('Select a party');
      if (!payload.amount_paise) throw new Error('Enter an amount');
    }
    const v = await window.ck.voucher.save(payload);
    toast(`Saved ${v.vno} · ${money(v.total_paise)}`, 'ok');
    const m = modal({
      title: 'Voucher saved',
      body: `<p style="margin-top:0"><b>${esc(v.vno)}</b> for <b>${money(v.total_paise)}</b> saved successfully.</p>
        <p class="hint">The invoice number is consumed and cannot be reused. To undo, cancel the voucher (keeps the number, reverses the effect).</p>
        ${(v.warnings && v.warnings.length) ? `<div class="card card-pad" style="border-color:#f0c9c4;background:#fdf7f6;margin-top:10px">
          <b>Cash guardrail</b>${v.warnings.map((w) => `<div class="hint" style="color:#7a1c14">${esc(w.message)}</div>`).join('')}
          <div class="hint">The bill was saved — this is a warning, not a block.</div></div>` : ''}`,
      footer: `<button class="btn" id="s-list">Back to list</button>
        <button class="btn" id="s-pdf">Save PDF</button>
        <button class="btn primary" id="s-print">Print invoice</button>`
    });
    $('#s-list', m.root).onclick = () => { m.close(); navigate(opts.parent || 'sales'); };
    $('#s-pdf', m.root).onclick = async () => { try { const r = await window.ck.invoice.pdf({ id: v.id }); if (r.saved) toast('PDF saved', 'ok'); } catch (e) { fail(e); } };
    $('#s-print', m.root).onclick = async () => { try { await window.ck.invoice.print({ id: v.id }); } catch (e) { fail(e); } };
  } catch (e) { fail(e); }
}

/* ============================ parties ============================ */
VIEWS.parties = async () => {
  const rows = await window.ck.party.list({});
  $('#view').innerHTML = `
    <div class="filters"><div class="field grow"><label>Search</label><input class="in" id="p-q" placeholder="Name or phone"></div></div>
    <div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>Name</th><th>GSTIN</th><th>Type</th><th>State</th><th>Phone</th><th class="r">Balance</th><th></th></tr></thead>
      <tbody>${rows.length ? rows.map((p) => `<tr>
        <td><b>${esc(p.name)}</b></td>
        <td class="mono">${esc(p.gstin || '—')}</td>
        <td><span class="badge ${p.kind === 'supplier' ? 'blue' : ''}">${esc(p.kind)}</span></td>
        <td>${esc(p.state_code || '')}</td>
        <td>${esc(p.phone || '')}</td>
        <td class="r mono ${p.balance_paise < 0 ? 'diff' : ''}">${money(Math.abs(p.balance_paise))} <span class="hint">${p.balance_paise >= 0 ? 'Dr' : 'Cr'}</span></td>
        <td class="nowrap"><button class="btn sm ghost" data-edit="${p.id}">Edit</button>
          <button class="btn sm ghost" data-stmt="${p.id}">Statement</button></td></tr>`).join('')
      : '<tr><td colspan="7" class="empty">No parties yet. Add your first customer or supplier.</td></tr>'}</tbody></table></div>`;
  setActions('<button class="btn primary" id="p-new">+ New party</button>');
  $('#p-new').onclick = () => partyForm(null, () => navigate('parties'));
  $$('[data-edit]').forEach((b) => (b.onclick = async () => partyForm(num(b.dataset.edit), () => navigate('parties'))));
  $$('[data-stmt]').forEach((b) => (b.onclick = () => { S.partyId = num(b.dataset.stmt); S.rep = 'party'; navigate('reports'); }));
  $('#p-q').oninput = (e) => {
    const q = e.target.value.toLowerCase();
    $$('tbody tr').forEach((tr) => { tr.style.display = tr.textContent.toLowerCase().includes(q) ? '' : 'none'; });
  };
};

async function partyForm(id, done) {
  const p = id ? await window.ck.party.get({ id }) : { kind: 'customer', state_code: S.company.state_code, gst_type: 'unregistered' };
  const m = modal({
    title: id ? 'Edit party' : 'New party', wide: true,
    body: `<div class="form-grid">
      <div class="field span2"><label>Name *</label><input class="in" id="p-name" value="${esc(p.name || '')}"></div>
      <div class="field"><label>Type</label><select class="in" id="p-kind">
        ${['customer', 'supplier', 'both'].map((k) => `<option value="${k}" ${p.kind === k ? 'selected' : ''}>${k}</option>`).join('')}</select></div>
      <div class="field"><label>GSTIN</label><input class="in" id="p-gstin" value="${esc(p.gstin || '')}" placeholder="15 characters" maxlength="15"></div>
      <div class="field"><label>Registration</label><select class="in" id="p-gsttype">
        ${['unregistered', 'registered', 'composition', 'overseas'].map((k) => `<option value="${k}" ${p.gst_type === k ? 'selected' : ''}>${k}</option>`).join('')}</select></div>
      <div class="field"><label>State</label><select class="in" id="p-state">
        ${S.meta.states.map(([c, n]) => `<option value="${c}" ${String(p.state_code) === c ? 'selected' : ''}>${c} — ${esc(n)}</option>`).join('')}</select></div>
      <div class="field"><label>Phone</label><input class="in" id="p-phone" value="${esc(p.phone || '')}"></div>
      <div class="field"><label>Email</label><input class="in" id="p-email" value="${esc(p.email || '')}"></div>
      <div class="field span2"><label>Address</label><input class="in" id="p-address" value="${esc(p.address || '')}"></div>
      <div class="field span2"><label>Delivery address (if different)</label><input class="in" id="p-delivery" value="${esc(p.delivery_address || '')}"></div>
      <div class="field"><label>PAN</label><input class="in" id="p-pan" value="${esc(p.pan || '')}" maxlength="10" placeholder="ABCDE1234F"></div>
      <div class="field"><label>Form 60/61 where no PAN</label><input class="in" id="p-form" value="${esc(p.pan_form || '')}" placeholder="acknowledgement no."></div>
      <div class="field"><label>Opening balance ₹</label><input class="in" id="p-open" value="${p.opening_paise ? plain(p.opening_paise) : ''}" placeholder="0.00"></div>
      <div class="field"><label>Credit days</label><input class="in" id="p-days" value="${p.credit_days || 0}"></div>
    </div>
    <p class="hint" style="margin-bottom:0">Opening balance: positive means the party owes you (debit); use a minus sign if you owe them.</p>`,
    footer: `${id ? '<button class="btn danger" id="p-del">Delete</button>' : ''}
      <button class="btn" data-close>Cancel</button><button class="btn primary" id="p-save">Save party</button>`
  });
  $('#p-gstin', m.root).oninput = (e) => {
    e.target.value = e.target.value.toUpperCase();
    if (e.target.value.length >= 2) $('#p-state', m.root).value = e.target.value.slice(0, 2);
  };
  $('#p-save', m.root).onclick = async () => {
    try {
      const payload = {
        id: id || undefined,
        name: $('#p-name', m.root).value.trim(),
        kind: $('#p-kind', m.root).value,
        gstin: $('#p-gstin', m.root).value.trim(),
        gst_type: $('#p-gsttype', m.root).value,
        state_code: $('#p-state', m.root).value,
        phone: $('#p-phone', m.root).value,
        email: $('#p-email', m.root).value,
        address: $('#p-address', m.root).value,
        opening_paise: toPaise($('#p-open', m.root).value),
        credit_days: num($('#p-days', m.root).value),
        pan: $('#p-pan', m.root).value, pan_form: $('#p-form', m.root).value,
        delivery_address: $('#p-delivery', m.root).value
      };
      if (!payload.name) throw new Error('Name is required');
      const saved = await window.ck.party.save(payload);
      m.close(); toast('Party saved', 'ok');
      if (done) done(saved);
    } catch (e) { fail(e); }
  };
  const del = $('#p-del', m.root);
  if (del) del.onclick = async () => {
    if (!confirm('Delete this party? Only allowed if it has no vouchers.')) return;
    try { await window.ck.party.remove({ id }); m.close(); toast('Party deleted', 'ok'); if (done) done(); } catch (e) { fail(e); }
  };
}

/* ============================ items ============================ */
VIEWS.items = async () => {
  const rows = await window.ck.item.list({});
  $('#view').innerHTML = `
    <div class="filters"><div class="field grow"><label>Search</label><input class="in" id="i-q" placeholder="Item name or HSN"></div></div>
    <div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>Item</th><th>HSN</th><th class="c">GST</th><th>Unit</th><th class="r">Sale rate</th>
      <th class="r">Stock</th><th class="r">Value</th><th></th></tr></thead>
      <tbody>${rows.length ? rows.map((i) => `<tr>
        <td><b>${esc(i.name)}</b></td><td class="mono">${esc(i.hsn || '')}</td>
        <td class="c">${i.gst_rate}%</td><td>${esc(i.uom)}</td>
        <td class="r mono">${plain(i.sale_paise)}</td>
        <td class="r mono ${num(i.stock_qty) <= num(i.reorder_qty) && num(i.reorder_qty) > 0 ? 'diff' : ''}">${qty(i.stock_qty)}</td>
        <td class="r mono">${money(Math.round(num(i.stock_qty) * (num(i.purchase_paise) || num(i.sale_paise))))}</td>
        <td><button class="btn sm ghost" data-edit="${i.id}">Edit</button></td></tr>`).join('')
      : '<tr><td colspan="8" class="empty">No items yet.</td></tr>'}</tbody></table></div>`;
  setActions('<button class="btn" id="i-import">Import prices</button><button class="btn primary" id="i-new">+ New item</button>');
  $('#i-new').onclick = () => itemForm(null, () => navigate('items'));
  $('#i-import').onclick = priceImportForm;
  $$('[data-edit]').forEach((b) => (b.onclick = () => itemForm(num(b.dataset.edit), () => navigate('items'))));
  $('#i-q').oninput = (e) => {
    const q = e.target.value.toLowerCase();
    $$('tbody tr').forEach((tr) => { tr.style.display = tr.textContent.toLowerCase().includes(q) ? '' : 'none'; });
  };
};

async function itemForm(id, done) {
  const it = id ? await window.ck.item.get({ id }) : { gst_rate: 18, uom: 'NOS' };
  const m = modal({
    title: id ? 'Edit item' : 'New item',
    body: `<div class="form-grid">
      <div class="field span2"><label>Item name *</label><input class="in" id="i-name" value="${esc(it.name || '')}"></div>
      <div class="field"><label>HSN / SAC</label><input class="in" id="i-hsn" value="${esc(it.hsn || '')}"></div>
      <div class="field"><label>Unit</label><input class="in" id="i-uom" list="uoms2" value="${esc(it.uom || 'NOS')}">
        <datalist id="uoms2">${UOMS.map((u) => `<option>${u}</option>`).join('')}</datalist></div>
      <div class="field"><label>GST rate %</label><select class="in" id="i-gst">
        ${GST_RATES.map((r) => `<option value="${r}" ${num(it.gst_rate) === r ? 'selected' : ''}>${r}%</option>`).join('')}</select></div>
      <div class="field"><label>Cess %</label><input class="in" id="i-cess" value="${it.cess_rate || 0}"></div>
      <div class="field"><label>Sale rate ₹</label><input class="in" id="i-sale" value="${it.sale_paise ? plain(it.sale_paise) : ''}" placeholder="0.00"></div>
      <div class="field"><label>Purchase rate ₹</label><input class="in" id="i-pur" value="${it.purchase_paise ? plain(it.purchase_paise) : ''}" placeholder="0.00"></div>
      <div class="field"><label>Opening qty</label><input class="in" id="i-oqty" value="${it.opening_qty || 0}"></div>
      <div class="field"><label>Opening rate ₹</label><input class="in" id="i-orate" value="${it.opening_rate_paise ? plain(it.opening_rate_paise) : ''}" placeholder="0.00"></div>
      <div class="field"><label>Reorder level</label><input class="in" id="i-reorder" value="${it.reorder_qty || 0}"></div>
      <div class="field"><label>MRP (shelf price) ₹</label><input class="in" id="i-mrp" value="${it.mrp_paise ? plain(it.mrp_paise) : ''}" placeholder="0.00"></div>
      <div class="field"><label>Brand</label><input class="in" id="i-brand" value="${esc(it.brand || '')}" placeholder="e.g. OPPO"></div>
      <div class="field"><label>Category</label><input class="in" id="i-cat" value="${esc(it.category || '')}" placeholder="e.g. Mobile"></div>
      <div class="field"><label>Prices effective from</label><input type="date" class="in" id="i-from" value="${todayISO()}"></div>
      <div class="field span2" style="justify-content:flex-end"><label class="hint">
        <input type="checkbox" id="i-margin" ${it.margin_scheme ? 'checked' : ''}> Second-hand — resold on the margin scheme (no input credit)</label></div>
      <div class="field span3" style="justify-content:flex-end"><span class="hint">A changed price closes the old row the day before and opens a new one. Nothing is overwritten.</span></div>
    </div>
    <div id="i-hist"></div>`,
    footer: `${id ? '<button class="btn danger" id="i-del">Delete</button>' : ''}
      <button class="btn" data-close>Cancel</button><button class="btn primary" id="i-save">Save item</button>`
  });
  $('#i-save', m.root).onclick = async () => {
    try {
      const payload = {
        id: id || undefined,
        name: $('#i-name', m.root).value.trim(),
        hsn: $('#i-hsn', m.root).value.trim(),
        uom: $('#i-uom', m.root).value,
        gst_rate: num($('#i-gst', m.root).value),
        cess_rate: num($('#i-cess', m.root).value),
        sale_paise: toPaise($('#i-sale', m.root).value),
        purchase_paise: toPaise($('#i-pur', m.root).value),
        opening_qty: parseFloat($('#i-oqty', m.root).value) || 0,
        opening_rate_paise: toPaise($('#i-orate', m.root).value),
        reorder_qty: parseFloat($('#i-reorder', m.root).value) || 0,
        mrp_paise: toPaise($('#i-mrp', m.root).value),
        brand: $('#i-brand', m.root).value,
        category: $('#i-cat', m.root).value,
        effective_from: $('#i-from', m.root).value || todayISO(),
        margin_scheme: $('#i-margin', m.root).checked
      };
      if (!payload.name) throw new Error('Item name is required');
      await window.ck.item.save(payload);
      m.close(); toast('Item saved', 'ok');
      if (done) done();
    } catch (e) { fail(e); }
  };
  // 2.1: the history behind the price, so "what did this cost in October" has an answer
  if (id) {
    try {
      const hist = await window.ck.phase2.priceHistory({ item_id: id });
      const box = $('#i-hist', m.root);
      if (box && hist.length) {
        box.innerHTML = `<div class="sec-title" style="margin-bottom:6px">Price history</div>
          <div class="tbl-wrap"><table class="tbl"><thead><tr><th>In force from</th><th>To</th>
          <th class="r">Sale</th><th class="r">Purchase</th><th class="r">MRP</th><th>Source</th></tr></thead>
          <tbody>${hist.map((h) => `<tr>
            <td>${dmy(h.effective_from)}</td><td>${h.effective_to ? dmy(h.effective_to) : '<span class="badge green">in force</span>'}</td>
            <td class="r mono">${plain(h.sale_paise)}</td><td class="r mono">${plain(h.purchase_paise)}</td>
            <td class="r mono">${plain(h.mrp_paise)}</td><td class="hint">${esc(h.source || '')}</td></tr>`).join('')}
          </tbody></table></div>`;
      }
    } catch (e) { /* the history is a convenience, never a blocker */ }
  }

  const del = $('#i-del', m.root);
  if (del) del.onclick = async () => {
    if (!confirm('Delete this item?')) return;
    try { await window.ck.item.remove({ id }); m.close(); toast('Item deleted', 'ok'); if (done) done(); } catch (e) { fail(e); }
  };
}

// 2.2: one line instead of three hundred edits.
async function renderRateHistory() {
  const box = $('#ratehist');
  if (!box) return;
  const rows = await window.ck.phase2.rateHistory();
  if (!rows.length) {
    box.innerHTML = `<p class="hint" style="margin:0">No rules yet. Until you add one, every bill uses the GST rate stored on the item — exactly as before.</p>`;
    return;
  }
  box.innerHTML = `<div class="tbl-wrap"><table class="tbl">
    <thead><tr><th>HSN</th><th class="r">GST</th><th class="r">Cess</th><th>From</th><th>To</th><th>Note</th></tr></thead>
    <tbody>${rows.map((r) => `<tr><td class="mono">${esc(r.hsn)}</td>
      <td class="r mono">${r.gst_rate}%</td><td class="r mono">${r.cess_rate || 0}%</td>
      <td>${dmy(r.effective_from)}</td>
      <td>${r.effective_to ? dmy(r.effective_to) : '<span class="badge green">in force</span>'}</td>
      <td class="hint">${esc(r.note || '')}</td></tr>`).join('')}</tbody></table></div>`;
}

function rateChangeForm() {
  const m = modal({
    title: 'GST rate change',
    body: `<p class="hint" style="margin-top:0">A rate belongs to an HSN code and a period. A bill dated before the change keeps the old rate; a bill on or after it uses the new one. Running this twice for the same date updates the row instead of adding another.</p>
      <div class="form-grid">
        <div class="field"><label>HSN / SAC</label><input class="in" id="rc-hsn" placeholder="8517" maxlength="8"></div>
        <div class="field"><label>GST rate %</label><input class="in" id="rc-rate" placeholder="18" inputmode="decimal"></div>
        <div class="field"><label>Cess %</label><input class="in" id="rc-cess" value="0" inputmode="decimal"></div>
        <div class="field"><label>Effective from</label><input type="date" class="in" id="rc-from" value="${todayISO()}"></div>
        <div class="field span4"><label>Note</label><input class="in" id="rc-note" placeholder="e.g. GST Council 56th meeting"></div>
      </div>`,
    footer: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="rc-save">Apply rate</button>`
  });
  $('#rc-save', m.root).onclick = async () => {
    try {
      const r = await window.ck.phase2.rateChange({
        hsn: $('#rc-hsn', m.root).value, gstRate: $('#rc-rate', m.root).value,
        cessRate: $('#rc-cess', m.root).value, effectiveFrom: $('#rc-from', m.root).value,
        note: $('#rc-note', m.root).value
      });
      m.close();
      toast(`HSN ${r.hsn}: ${r.gst_rate}% from ${dmy(r.effective_from)} (${r.action})`, 'ok');
      renderReport();
    } catch (e) { fail(e); }
  };
}

// 2.1: a price list is applied as history, not as an overwrite.
function priceImportForm() {
  const m = modal({
    title: 'Import a price list', wide: true,
    body: `<p class="hint" style="margin-top:0">One item per line: <b>name, sale, purchase, mrp</b> (rupees).
      A header line is fine. Each row closes the old price the day before the effective date and opens a new one — nothing is overwritten.</p>
      <div class="field"><label>Effective from</label><input type="date" class="in" id="pi-from" value="${todayISO()}"></div>
      <div class="field" style="margin-top:10px"><label>Price list (CSV)</label>
        <textarea class="in" id="pi-csv" rows="8" placeholder="Detergent Powder 1kg,120.00,90.00,129.00
Toothbrush (soft),30.00,20.00,35.00"></textarea></div>
      <div id="pi-result" class="hint" style="margin-top:10px"></div>`,
    footer: `<button class="btn" data-close>Cancel</button>
      <button class="btn" id="pi-check">Check</button>
      <button class="btn primary" id="pi-apply">Apply</button>`
  });
  const run = async (apply) => {
    try {
      const r = await window.ck.phase2.importPrices({
        csv: $('#pi-csv', m.root).value, effectiveFrom: $('#pi-from', m.root).value, apply
      });
      const box = $('#pi-result', m.root);
      box.innerHTML = `<b>${r.matched.length} matched, ${r.unmatched.length} not found</b>${apply ? ` · ${r.applied} written` : ''}
        <div>Effective from ${dmy(r.effective_from)}</div>
        ${r.unmatched.length ? `<div style="color:var(--red)">Not found: ${r.unmatched.map((u) => esc(u.name)).join(', ')}</div>` : ''}`;
      if (apply) toast(`${r.applied} price(s) recorded`, 'ok');
    } catch (e) { fail(e); }
  };
  $('#pi-check', m.root).onclick = () => run(false);
  $('#pi-apply', m.root).onclick = () => run(true);
}

/* ============================ phase 3 ============================ */
VIEWS.tradein = async () => {
  const rows = await window.ck.phase3.register();
  const items = (await window.ck.item.list({})).filter((i) => i.margin_scheme);
  $('#view').innerHTML = `
    <div class="card card-pad" style="margin-bottom:14px">
      <p class="hint" style="margin:0">A unit taken in on exchange becomes a purchase document, a lot with an IMEI, a stock movement,
      and a link to the bill that sells it — the four things that make a margin claim hold up. The resale is taxed on the
      margin only. ${items.length ? '' : '<b>Mark an item "second-hand / margin scheme" before taking one in.</b>'}</p>
    </div>
    <div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>Bought in</th><th>Item</th><th>IMEI</th><th class="r">Buyback</th><th>Purchase doc</th>
      <th>Status</th><th>Sold on</th></tr></thead>
      <tbody>${rows.length ? rows.map((r) => `<tr>
        <td class="nowrap">${dmy((r.purchase_date || r.created_at || '').slice(0, 10))}</td>
        <td>${esc(r.item_name || '')}<div class="hint">${esc(r.condition || '')}</div></td>
        <td class="mono">${esc(r.imei || '—')}</td>
        <td class="r mono">${money(r.buyback_paise)}</td>
        <td class="mono">${esc(r.purchase_vno || '')}</td>
        <td>${r.status === 'sold' ? '<span class="badge blue">sold</span>'
          : r.status === 'void' ? '<span class="badge red">void</span>' : '<span class="badge green">in stock</span>'}</td>
        <td class="mono">${r.sale_vno ? esc(r.sale_vno) + ' · ' + dmy(r.sale_date) : '—'}</td></tr>`).join('')
      : '<tr><td colspan="7" class="empty">No units taken in yet.</td></tr>'}</tbody></table></div>`;
  setActions('<button class="btn primary" id="t-new">+ New trade-in</button>');
  $('#t-new').onclick = tradeInForm;
};

async function tradeInForm() {
  const items = (await window.ck.item.list({})).filter((i) => i.margin_scheme);
  const parties = await window.ck.party.list({});
  if (!items.length) { toast('Mark an item as second-hand / margin scheme first', 'err'); return; }
  const m = modal({
    title: 'Take a unit in on exchange', wide: true,
    body: `<div class="form-grid">
      <div class="field span2"><label>Item *</label><select class="in" id="t-item">
        ${items.map((i) => `<option value="${i.id}">${esc(i.name)}</option>`).join('')}</select></div>
      <div class="field"><label>IMEI / serial</label><input class="in" id="t-imei" maxlength="20"></div>
      <div class="field"><label>Buyback price ₹ *</label><input class="in" id="t-buy" placeholder="0.00" inputmode="decimal"></div>
      <div class="field span2"><label>Bought in from *</label><select class="in" id="t-party">
        ${parties.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div>
      <div class="field"><label>Date</label><input type="date" class="in" id="t-date" value="${todayISO()}"></div>
      <div class="field"><label>Condition</label><input class="in" id="t-cond" placeholder="e.g. good, battery replaced"></div>
      <div class="field span4"><label>Declaration (signed by the seller)</label>
        <input class="in" id="t-decl" value="Sold for resale. No warranty. I confirm the handset is my own and not stolen."></div>
    </div>
    <p class="hint">This creates a purchase document with no input credit, adds the unit to stock, and marks it margin-eligible.</p>`,
    footer: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="t-save">Record trade-in</button>`
  });
  $('#t-save', m.root).onclick = async () => {
    try {
      await window.ck.phase3.tradeIn({
        item_id: num($('#t-item', m.root).value), imei: $('#t-imei', m.root).value,
        buyback_paise: toPaise($('#t-buy', m.root).value), party_id: num($('#t-party', m.root).value),
        vdate: $('#t-date', m.root).value, condition: $('#t-cond', m.root).value,
        declaration: $('#t-decl', m.root).value, seller_name: $('#t-party', m.root).selectedOptions[0].text
      });
      m.close(); toast('Trade-in recorded — the unit is in stock', 'ok'); navigate('tradein');
    } catch (e) { fail(e); }
  };
}

VIEWS.schemes = async () => {
  const [sum, claims, types, checklist] = await Promise.all([
    window.ck.phase3.schemes(), window.ck.phase3.claims(),
    window.ck.phase3.settlementTypes(), window.ck.phase3.checklist()
  ]);
  const kindLabel = (k) => (types[k] ? types[k].label : k);
  $('#view').innerHTML = `
    <div class="grid kpis" style="margin-bottom:14px">
      <div class="kpi amber"><div class="label">Input credit to reverse</div>
        <div class="value mono">${money(sum.reversal_due_paise)}</div><div class="foot">from GST tax credit notes</div></div>
      <div class="kpi"><div class="label">Invoices to raise</div>
        <div class="value mono">${sum.invoices_to_raise}</div><div class="foot">${money(sum.invoices_value_paise)} of promotional service</div></div>
      <div class="kpi green"><div class="label">Commercial credit notes</div>
        <div class="value mono">${money(sum.commercial_paise)}</div><div class="foot">no GST adjustment</div></div>
      <div class="kpi"><div class="label">Warranty claims due</div>
        <div class="value mono">${claims.filter((c) => c.status === 'due').length}</div><div class="foot">from the brand</div></div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="card-head"><h3>Brand settlements</h3>
        <button class="btn sm" id="s-new">+ Add settlement</button></div>
      <div class="tbl-wrap" style="border:none"><table class="tbl">
        <thead><tr><th>Date</th><th>Brand / party</th><th>Type</th><th class="r">Amount</th>
        <th class="r">Reversal due</th><th>What it needs</th></tr></thead>
        <tbody>${sum.rows.length ? sum.rows.map((r) => `<tr>
          <td class="nowrap">${dmy(r.date)}</td><td>${esc(r.party || '')}</td>
          <td><span class="badge ${r.kind === 'gst_cn' ? 'amber' : r.kind === 'promo_service' ? 'blue' : ''}">${esc(kindLabel(r.kind))}</span></td>
          <td class="r mono">${money(r.amount_paise)}</td>
          <td class="r mono">${r.reversal_due_paise ? money(r.reversal_due_paise) : '—'}</td>
          <td class="hint">${esc(r.explain)}</td></tr>`).join('')
        : '<tr><td colspan="6" class="empty">No settlements recorded.</td></tr>'}</tbody></table></div>
    </div>

    <div class="split">
      <div class="card"><div class="card-head"><h3>Warranty claims — owed by the brand</h3></div>
        ${claims.length ? `<div class="tbl-wrap" style="border:none"><table class="tbl">
          <thead><tr><th>Date</th><th>Item</th><th>Customer</th><th class="c">Qty</th><th>Brand</th><th>Status</th></tr></thead>
          <tbody>${claims.map((c) => `<tr><td class="nowrap">${dmy(c.date)}</td><td>${esc(c.item_name || '')}</td>
            <td>${esc(c.customer || '—')}</td><td class="c">${qty(c.qty)}</td><td>${esc(c.brand || '')}</td>
            <td>${c.status === 'due' ? '<span class="badge amber">due</span>' : '<span class="badge">' + esc(c.status) + '</span>'}</td></tr>`).join('')}
          </tbody></table></div>` : '<div class="empty">No warranty replacements yet.</div>'}
      </div>
      <div class="card"><div class="card-head"><h3>Questions for your CA</h3></div>
        <div class="card-pad">${checklist.map((c) => `<div style="margin-bottom:10px">
          <div><b>${esc(c.question)}</b></div>
          <div class="hint">The app: ${esc(c.what_the_app_does)}</div></div>`).join('')}</div>
      </div>
    </div>`;
  setActions('<button class="btn" id="s-warranty">Warranty replacement</button>');
  $('#s-new').onclick = schemeForm;
  $('#s-warranty').onclick = warrantyForm;
};

async function schemeForm() {
  const parties = await window.ck.party.list({});
  const m = modal({
    title: 'Add a brand settlement',
    body: `<div class="form-grid">
      <div class="field span2"><label>Settlement type *</label><select class="in" id="sc-kind">
        <option value="commercial_cn">Commercial credit note — no GST adjustment</option>
        <option value="gst_cn">GST tax credit note — reverse input credit</option>
        <option value="promo_service">Promotional service — raise a tax invoice</option>
      </select></div>
      <div class="field span2"><label>Brand / party</label><select class="in" id="sc-party">
        <option value="">—</option>${parties.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div>
      <div class="field"><label>Amount ₹ *</label><input class="in" id="sc-amt" placeholder="0.00" inputmode="decimal"></div>
      <div class="field"><label>GST on it ₹</label><input class="in" id="sc-gst" placeholder="0.00" inputmode="decimal"></div>
      <div class="field"><label>Date</label><input type="date" class="in" id="sc-date" value="${todayISO()}"></div>
      <div class="field span4"><label>Note</label><input class="in" id="sc-note"></div>
    </div>
    <p class="hint">A GST tax credit note needs the GST amount — that is what gets reversed in GSTR-3B through IMS.</p>`,
    footer: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="sc-save">Save</button>`
  });
  $('#sc-save', m.root).onclick = async () => {
    try {
      await window.ck.phase3.saveScheme({
        kind: $('#sc-kind', m.root).value, party_id: num($('#sc-party', m.root).value) || null,
        amount_paise: toPaise($('#sc-amt', m.root).value), gst_paise: toPaise($('#sc-gst', m.root).value),
        date: $('#sc-date', m.root).value, note: $('#sc-note', m.root).value
      });
      m.close(); toast('Settlement recorded', 'ok'); navigate('schemes');
    } catch (e) { fail(e); }
  };
}

async function warrantyForm() {
  const items = await window.ck.item.list({});
  const parties = await window.ck.party.list({});
  const m = modal({
    title: 'Warranty replacement',
    body: `<p class="hint" style="margin-top:0">A free replacement carries no GST and no credit reversal. It moves stock out and records
      what the brand owes back — never a sale, and never a deleted stock row.</p>
      <div class="form-grid">
      <div class="field span2"><label>Item *</label><select class="in" id="w-item">
        ${items.map((i) => `<option value="${i.id}">${esc(i.name)} · ${qty(i.stock_qty)} in stock</option>`).join('')}</select></div>
      <div class="field"><label>Qty</label><input class="in" id="w-qty" value="1" inputmode="decimal"></div>
      <div class="field"><label>Date</label><input type="date" class="in" id="w-date" value="${todayISO()}"></div>
      <div class="field span2"><label>Customer (optional)</label><select class="in" id="w-party">
        <option value="">—</option>${parties.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div>
      <div class="field span2"><label>Note</label><input class="in" id="w-note" placeholder="e.g. dead on arrival"></div>
    </div>`,
    footer: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="w-save">Record replacement</button>`
  });
  $('#w-save', m.root).onclick = async () => {
    try {
      await window.ck.phase3.warranty({
        item_id: num($('#w-item', m.root).value), qty: parseFloat($('#w-qty', m.root).value) || 1,
        party_id: num($('#w-party', m.root).value) || null, vdate: $('#w-date', m.root).value,
        note: $('#w-note', m.root).value
      });
      m.close(); toast('Replacement recorded — stock out, claim raised', 'ok'); navigate('schemes');
    } catch (e) { fail(e); }
  };
}

/* ============================ reports ============================ */
const REPORTS = [
  ['daybook', 'Daybook'], ['salesreg', 'Sales register'], ['purreg', 'Purchase register'],
  ['gst', 'GST summary & 3B'], ['ratewise', 'GST rate-wise'], ['hsn', 'HSN summary'],
  ['outstanding', 'Outstanding'], ['party', 'Party statement'],
  ['table13', 'GSTR-1 Table 13'], ['cancelled', 'Cancelled invoices'], ['cash', 'Cash receipts (269ST)'],
  ['trial', 'Trial balance'],
  ['pl', 'Profit & loss'], ['bs', 'Balance sheet'], ['stock', 'Stock summary'],
  ['stockval', 'Stock valuation & ageing'], ['ageing', 'Receivables ageing'], ['brands', 'Sales by brand'],
  ['straddle', 'Rate-change straddle'], ['replenish', 'Replenishment'], ['ledger', 'Stock ledger'],
  ['audit', 'Audit trail']
];

VIEWS.reports = async () => {
  $('#view').innerHTML = `<div class="rep-layout">
    <div class="rep-nav">${REPORTS.map(([k, l]) => `<a data-rep="${k}" class="${S.rep === k ? 'active' : ''}">${l}</a>`).join('')}</div>
    <div class="rep-body" id="rep-body"><div class="filters" id="saved-views" style="margin-bottom:10px"></div></div></div>`;
  $$('[data-rep]').forEach((a) => (a.onclick = () => { S.rep = a.dataset.rep; navigate('reports'); }));
  await renderSavedViews();
  await renderReport();
};

// 5.4: a saved view is a name for the filters you keep coming back to.
async function renderSavedViews() {
  const bar = $('#saved-views');
  if (!bar) return;
  const views = await window.ck.phase5.views({ kind: 'report' });
  bar.innerHTML = `<span class="hint" style="align-self:center">Saved views</span>
    <select class="in" id="sv-pick" style="min-width:170px">
      <option value="">— pick one —</option>
      ${views.map((v) => `<option value="${v.id}">${esc(v.name)}</option>`).join('')}
    </select>
    <button class="btn sm" id="sv-save">Save current</button>
    ${views.length ? '<button class="btn sm ghost" id="sv-del">Delete</button>' : ''}`;
  $('#sv-pick').onchange = (e) => {
    const v = views.find((x) => x.id === num(e.target.value));
    if (!v) return;
    S.rep = v.payload.rep || S.rep;
    if (v.payload.from) S.period.from = v.payload.from;
    if (v.payload.to) S.period.to = v.payload.to;
    navigate('reports');
  };
  $('#sv-save').onclick = () => {
    const m = modal({
      title: 'Save this view',
      body: `<div class="field"><label>Name</label><input class="in" id="sv-name" placeholder="e.g. November GST"></div>
        <p class="hint">Saves the report and the date range, not the data.</p>`,
      footer: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="sv-ok">Save</button>`
    });
    $('#sv-ok', m.root).onclick = async () => {
      try {
        await window.ck.phase5.saveView({ name: $('#sv-name', m.root).value, kind: 'report',
          payload: { rep: S.rep, from: S.period.from, to: S.period.to } });
        m.close(); toast('View saved', 'ok'); renderSavedViews();
      } catch (e) { fail(e); }
    };
  };
  const del = $('#sv-del');
  if (del) del.onclick = async () => {
    const id = num($('#sv-pick').value);
    if (!id) { toast('Pick a view first', 'err'); return; }
    try { await window.ck.phase5.deleteView({ id }); toast('View removed', 'ok'); renderSavedViews(); } catch (e) { fail(e); }
  };
}

async function renderReport() {
  const body = $('#rep-body');
  if (!body) return;
  const { from, to } = S.period;
  body.innerHTML = '<div class="empty">Loading…</div>';
  try {
    if (S.rep === 'daybook') {
      const rows = await window.ck.report.daybook({ from, to });
      body.innerHTML = `${periodFilters()}<div class="rep-title"><h2>Daybook</h2>
        <button class="btn sm" id="exp">Export CSV</button></div>${table(rows, [
        ['Date', (r) => dmy(r.vdate)], ['Voucher', (r) => `${esc(r.vno)}`, 'mono'],
        ['Type', (r) => `<span class="badge">${esc(r.vtype)}</span>`],
        ['Party', (r) => esc(r.party)], ['Narration', (r) => esc(r.narration || '')],
        ['Amount', (r) => money(r.total_paise), 'r mono'],
        ['', (r) => r.status === 'cancelled' ? '<span class="badge red">Cancelled</span>' : '']
      ])}`;
      bindPeriod(renderReport);
      $('#exp').onclick = () => window.ck.exportCsv({ name: 'daybook', rows });
    }

    if (S.rep === 'salesreg' || S.rep === 'purreg') {
      const isSale = S.rep === 'salesreg';
      const r = isSale ? await window.ck.report.sales({ from, to }) : await window.ck.report.purchases({ from, to });
      body.innerHTML = `${periodFilters()}<div class="rep-title"><h2>${isSale ? 'Sales register' : 'Purchase register'}</h2>
        <button class="btn sm" id="exp">Export CSV</button></div>
        ${table(r.rows, [
        ['Date', (x) => dmy(x.vdate)], ['Voucher', (x) => esc(x.vno), 'mono'], ['Party', (x) => esc(x.party)],
        ['GSTIN', (x) => esc(x.gstin || '')],
        ['Taxable', (x) => plain(x.taxable_paise), 'r mono'], ['CGST', (x) => plain(x.cgst_paise), 'r mono'],
        ['SGST', (x) => plain(x.sgst_paise), 'r mono'], ['IGST', (x) => plain(x.igst_paise), 'r mono'],
        ['Total', (x) => plain(x.total_paise), 'r mono']
      ], `<tr><td colspan="4">Total</td><td class="r mono">${plain(r.tot.taxable)}</td>
          <td class="r mono">${plain(r.tot.cgst)}</td><td class="r mono">${plain(r.tot.sgst)}</td>
          <td class="r mono">${plain(r.tot.igst)}</td><td class="r mono">${plain(r.tot.total)}</td></tr>`)}`;
      bindPeriod(renderReport);
      $('#exp').onclick = () => window.ck.exportCsv({ name: isSale ? 'sales-register' : 'purchase-register', rows: r.rows });
    }

    if (S.rep === 'gst') {
      const g = await window.ck.report.gst({ from, to });
      const c = S.company;
      body.innerHTML = `${periodFilters()}
        <div class="rep-title"><h2>GST summary · ${dmy(from)} to ${dmy(to)}</h2>
          <div><button class="btn sm" id="ratechg">Rate change</button>
            <button class="btn sm" id="gstr1">Export GSTR-1 JSON</button></div></div>
        ${c.gstin ? '' : '<div class="card card-pad" style="border-color:#f0c9c4;background:#fdf7f6;margin-bottom:12px">Add your GSTIN in Settings to export GSTR-1.</div>'}
        <div class="split">
          <div class="card"><div class="card-head"><h3>Outward supplies (GSTR-1)</h3></div>
            <div class="card-pad">${kv([
              ['Taxable value', money(g.outward.taxable_paise)], ['IGST', money(g.outward.igst_paise)],
              ['CGST', money(g.outward.cgst_paise)], ['SGST', money(g.outward.sgst_paise)],
              ['Cess', money(g.outward.cess_paise)],
              ['Total tax', money(num(g.outward.igst_paise) + num(g.outward.cgst_paise) + num(g.outward.sgst_paise) + num(g.outward.cess_paise))]
            ])}</div></div>
          <div class="card"><div class="card-head"><h3>Input tax credit (from purchases)</h3></div>
            <div class="card-pad">${kv([
              ['IGST', money(g.itc.igst_paise)], ['CGST', money(g.itc.cgst_paise)],
              ['SGST', money(g.itc.sgst_paise)], ['Cess', money(g.itc.cess_paise)]
            ])}</div></div>
        </div>
        <div class="card" style="margin-top:14px"><div class="card-head"><h3>GSTR-3B estimate · table 3.1 &amp; 4</h3></div>
          <div class="card-pad">
            <table class="tbl"><thead><tr><th>Head</th><th class="r">Output tax</th><th class="r">ITC</th><th class="r">Net payable</th></tr></thead>
            <tbody>
              <tr><td>IGST</td><td class="r mono">${money(g.outward.igst_paise)}</td><td class="r mono">${money(g.itc.igst_paise)}</td><td class="r mono"><b>${money(Math.max(0, g.net_igst_paise))}</b></td></tr>
              <tr><td>CGST</td><td class="r mono">${money(g.outward.cgst_paise)}</td><td class="r mono">${money(g.itc.cgst_paise)}</td><td class="r mono"><b>${money(Math.max(0, g.net_cgst_paise))}</b></td></tr>
              <tr><td>SGST</td><td class="r mono">${money(g.outward.sgst_paise)}</td><td class="r mono">${money(g.itc.sgst_paise)}</td><td class="r mono"><b>${money(Math.max(0, g.net_sgst_paise))}</b></td></tr>
              <tr><td>Cess</td><td class="r mono">${money(g.outward.cess_paise)}</td><td class="r mono">${money(g.itc.cess_paise)}</td><td class="r mono"><b>${money(Math.max(0, g.net_cess_paise))}</b></td></tr>
            </tbody>
            <tfoot><tr><td>Total</td><td class="r mono"></td><td class="r mono"></td><td class="r mono">${money(Math.max(0, g.net_payable_paise))}</td></tr></tfoot></table>
            <p class="hint" style="margin-bottom:0">This is a working estimate for reconciliation. File GSTR-1 and GSTR-3B on the GST portal; the JSON export below is in the GSTN offline-tool format.</p>
          </div></div>
        <div class="card" style="margin-top:14px"><div class="card-head"><h3>HSN rate history</h3>
          <span class="hint">The rate the bill actually used comes from here, by HSN and date</span></div>
          <div class="card-pad" id="ratehist"><span class="hint">Loading…</span></div></div>`;
      bindPeriod(renderReport);
      $('#gstr1').onclick = async () => {
        try { const r = await window.ck.exportGstr1({ from }); if (r.saved) toast(`GSTR-1 saved · ${r.b2b} B2B, ${r.b2cs} B2C rows`, 'ok'); } catch (e) { fail(e); }
      };
      $('#ratechg').onclick = rateChangeForm;
      renderRateHistory();
    }

    if (S.rep === 'ratewise') {
      const rows = await window.ck.report.ratewise({ from, to });
      body.innerHTML = `${periodFilters()}<div class="rep-title"><h2>GST rate-wise summary (outward)</h2>
        <button class="btn sm" id="exp">Export CSV</button></div>${table(rows, [
        ['Rate', (r) => r.rate + '%', 'c'], ['Taxable', (r) => plain(r.taxable), 'r mono'],
        ['CGST', (r) => plain(r.cgst), 'r mono'], ['SGST', (r) => plain(r.sgst), 'r mono'],
        ['IGST', (r) => plain(r.igst), 'r mono'], ['Cess', (r) => plain(r.cess), 'r mono']
      ])}`;
      bindPeriod(renderReport);
      $('#exp').onclick = () => window.ck.exportCsv({ name: 'gst-ratewise', rows });
    }

    if (S.rep === 'hsn') {
      const rows = await window.ck.report.hsn({ from, to });
      body.innerHTML = `${periodFilters()}<div class="rep-title"><h2>HSN / SAC summary</h2>
        <button class="btn sm" id="exp">Export CSV</button></div>${table(rows, [
        ['HSN/SAC', (r) => esc(r.hsn), 'mono'], ['UQC', (r) => esc(r.uom), 'c'],
        ['Qty', (r) => qty(r.qty), 'r mono'], ['Taxable', (r) => plain(r.taxable), 'r mono'],
        ['CGST', (r) => plain(r.cgst), 'r mono'], ['SGST', (r) => plain(r.sgst), 'r mono'],
        ['IGST', (r) => plain(r.igst), 'r mono'], ['Cess', (r) => plain(r.cess), 'r mono']
      ])}`;
      bindPeriod(renderReport);
      $('#exp').onclick = () => window.ck.exportCsv({ name: 'hsn-summary', rows });
    }

    if (S.rep === 'outstanding') {
      const o = await window.ck.report.outstanding({ as_of: to });
      body.innerHTML = `${periodFilters()}<div class="rep-title"><h2>Outstanding as on ${dmy(to)}</h2></div>
        <div class="split">
          <div class="card"><div class="card-head"><h3>Receivables · ${money(o.total_receivable_paise)}</h3></div>
            ${table(o.receivables, [['Party', (r) => esc(r.name)], ['Last sale', (r) => dmy(r.last_sale)],
        ['Credit days', (r) => r.credit_days || '', 'c'], ['Balance', (r) => money(r.bal), 'r mono']])}</div>
          <div class="card"><div class="card-head"><h3>Payables · ${money(o.total_payable_paise)}</h3></div>
            ${table(o.payables, [['Party', (r) => esc(r.name)], ['Balance', (r) => money(r.bal), 'r mono']])}</div>
        </div>`;
    }

    if (S.rep === 'party') {
      const parties = await window.ck.party.list({});
      if (!S.partyId && parties.length) S.partyId = parties[0].id;
      const st = S.partyId ? await window.ck.report.party({ party_id: S.partyId, from, to }) : null;
      body.innerHTML = `${periodFilters(`<div class="field"><label>Party</label>
        <select class="in" id="rp-party">${parties.map((p) => `<option value="${p.id}" ${p.id === S.partyId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>`)}
        ${st ? `<div class="rep-title"><h2>${esc(st.party.name)}</h2>
          <button class="btn sm" id="exp">Export CSV</button></div>
        <div class="hint" style="margin-bottom:8px">${esc(st.party.gstin || 'Unregistered')} · ${esc(st.party.phone || '')}</div>
        ${table([{ __o: true, bal: st.opening_paise, vdate: from, vno: 'Opening', vtype: '', narration: 'Balance brought forward', dr: 0, cr: 0 }]
          .concat(st.rows).concat([{ __c: true, bal: st.closing_paise }]), [
          ['Date', (r) => r.__o || r.__c ? '' : dmy(r.vdate)],
          ['Voucher', (r) => r.__o ? '<i>Opening balance</i>' : r.__c ? '<b>Closing balance</b>' : esc(r.vno), 'mono'],
          ['Type', (r) => esc(r.vtype || '')],
          ['Debit', (r) => r.dr ? plain(r.dr) : '', 'r mono'],
          ['Credit', (r) => r.cr ? plain(r.cr) : '', 'r mono'],
          ['Balance', (r) => money(Math.abs(r.bal)) + ' ' + (r.bal >= 0 ? 'Dr' : 'Cr'), 'r mono']
        ])}` : '<div class="empty">Add a party first.</div>'}`;
      bindPeriod(renderReport);
      const sel = $('#rp-party');
      if (sel) sel.onchange = (e) => { S.partyId = num(e.target.value); renderReport(); };
      const ex = $('#exp');
      if (ex) ex.onclick = () => window.ck.exportCsv({ name: 'party-statement', rows: st.rows });
    }

    if (S.rep === 'trial') {
      const t = await window.ck.report.trial({ from, to });
      body.innerHTML = `${periodFilters()}<div class="rep-title"><h2>Trial balance</h2>
        <button class="btn sm" id="exp">Export CSV</button></div>
        ${table(t.rows, [['Ledger', (r) => esc(r.name)], ['Group', (r) => esc(r.grp)],
        ['Debit', (r) => r.dr ? plain(r.dr) : '', 'r mono'], ['Credit', (r) => r.cr ? plain(r.cr) : '', 'r mono']],
        `<tr><td colspan="2">Total</td><td class="r mono">${plain(t.tot.dr)}</td><td class="r mono">${plain(t.tot.cr)}</td></tr>`)}
        <div class="hint" style="margin-top:8px">${t.tot.dr === t.tot.cr ? '✓ Debits equal credits.' : '<span class="diff">Debits and credits do not match — check the audit trail.</span>'}</div>`;
      bindPeriod(renderReport);
      $('#exp').onclick = () => window.ck.exportCsv({ name: 'trial-balance', rows: t.rows });
    }

    if (S.rep === 'pl') {
      const p = await window.ck.report.pl({ from, to });
      body.innerHTML = `${periodFilters()}<div class="rep-title"><h2>Profit &amp; loss · ${dmy(from)} to ${dmy(to)}</h2></div>
        <div class="split">
          <div class="card"><div class="card-head"><h3>Expenses</h3></div><div class="card-pad">
            ${kv(p.expense.map((e) => [e.grp, money(e.amount_paise)]).concat([['<b>Total expenses</b>', '<b>' + money(p.total_expense_paise) + '</b>']]))}
          </div></div>
          <div class="card"><div class="card-head"><h3>Income</h3></div><div class="card-pad">
            ${kv(p.income.map((e) => [e.grp, money(e.amount_paise)]).concat([
        ['<b>Total income</b>', '<b>' + money(p.total_income_paise) + '</b>'],
        ['Closing stock', money(p.closing_stock_paise)]]))}
          </div></div>
        </div>
        <div class="card card-pad" style="margin-top:14px;display:flex;justify-content:space-between;align-items:center">
          <b>Net profit</b><span class="mono" style="font-size:20px;font-weight:700;color:${p.net_profit_paise >= 0 ? 'var(--green)' : 'var(--red)'}">${money(p.net_profit_paise)}</span>
        </div>
        <p class="hint">Closing stock is valued at purchase rate (fallback: sale rate). Opening stock from the item master is carried in Stock-in-Hand.</p>`;
      bindPeriod(renderReport);
    }

    if (S.rep === 'bs') {
      const b = await window.ck.report.bs({ as_of: to });
      const rowsOf = (o) => Object.entries(o).filter(([, v]) => Math.round(v) !== 0);
      body.innerHTML = `${periodFilters()}<div class="rep-title"><h2>Balance sheet as on ${dmy(to)}</h2></div>
        <div class="split">
          <div class="card"><div class="card-head"><h3>Assets</h3></div><div class="card-pad">
            ${kv(rowsOf(b.assets).map(([k, v]) => [k, money(v)]).concat([
        ['Closing stock', money(b.closing_stock_paise)],
        ['<b>Total assets</b>', '<b>' + money(b.total_assets_paise) + '</b>']]))}</div></div>
          <div class="card"><div class="card-head"><h3>Liabilities &amp; capital</h3></div><div class="card-pad">
            ${kv(rowsOf(b.liabilities).filter(([k]) => k !== 'Capital Account').map(([k, v]) => [k, money(v)]).concat([
        ['Capital + reserves', money(b.capital_paise)],
        ['<b>Total</b>', '<b>' + money(b.total_liabilities_paise) + '</b>']]))}</div></div>
        </div>
        <div class="hint" style="margin-top:8px">${Math.round(b.difference_paise) === 0
          ? '✓ Both sides match.'
          : `<span class="diff">Difference ${money(b.difference_paise)}</span> — usually a party or item opening balance entered without the matching side.`}</div>`;
      bindPeriod(renderReport);
    }

    if (S.rep === 'table13') {
      const t = await window.ck.report.table13({ from, to });
      body.innerHTML = `${periodFilters()}<div class="rep-title"><h2>GSTR-1 Table 13 · documents issued</h2>
        <button class="btn sm" id="exp">Export CSV</button></div>
        <p class="hint">Series-wise: the first and last number, how many were issued, how many cancelled, and the net issued. This is the statement that makes a series explainable.</p>
        ${table(t.rows, [['Doc', (r) => ({ 1: 'Invoice', 2: 'Inward', 3: 'Credit note', 4: 'Debit note' }[r.doc_num] || r.doc_num)],
        ['Series', (r) => esc(r.series), 'mono'], ['From', (r) => esc(r.from), 'mono'], ['To', (r) => esc(r.to), 'mono'],
        ['Issued', (r) => r.total, 'r mono'], ['Cancelled', (r) => r.cancelled, 'r mono'],
        ['Net issued', (r) => `<b>${r.net_issued}</b>`, 'r mono']],
        `<tr><td colspan="4">Total</td><td class="r mono">${t.totals.total}</td>
         <td class="r mono">${t.totals.cancelled}</td><td class="r mono">${t.totals.net_issued}</td></tr>`)}`;
      bindPeriod(renderReport);
      $('#exp').onclick = () => window.ck.exportCsv({ name: 'gstr1-table13', rows: t.rows });
    }

    if (S.rep === 'cancelled') {
      const c = await window.ck.report.cancelled({ from, to });
      body.innerHTML = `${periodFilters()}<div class="rep-title"><h2>Cancelled invoices</h2>
        <button class="btn sm" id="exp">Export CSV</button></div>
        <p class="hint">A cancelled number is never reused, so the series stays explainable. ${money(c.total_paise)} of ${c.rows.length} voucher(s).</p>
        ${table(c.rows, [['Date', (r) => dmy(r.vdate)], ['Number', (r) => esc(r.vno), 'mono'],
        ['Type', (r) => esc(r.vtype)], ['Party', (r) => esc(r.party)],
        ['Amount', (r) => money(r.total_paise), 'r mono'], ['Reason', (r) => esc(r.cancel_reason || '')]])}`;
      bindPeriod(renderReport);
      $('#exp').onclick = () => window.ck.exportCsv({ name: 'cancelled-invoices', rows: c.rows });
    }

    if (S.rep === 'cash') {
      const c = await window.ck.report.cash({ from, to });
      body.innerHTML = `${periodFilters()}<div class="rep-title"><h2>Cash receipts &amp; Section 269ST</h2>
        <button class="btn sm" id="exp">Export CSV</button></div>
        <p class="hint">Receiving ₹2,00,000 or more in cash from one person in a day, in one transaction, or in one event is barred. The penalty is 100% of the amount, on you. Total cash this period: <b>${money(c.total_cash_paise)}</b>.</p>
        ${c.flagged_days.length ? `<div class="card card-pad" style="border-color:#f0c9c4;background:#fdf7f6;margin-bottom:12px">
          <b>${c.flagged_days.length} day(s) over the limit</b>
          ${c.flagged_days.map((d) => `<div class="hint">${esc(d.party)} · ${dmy(d.vdate)} · ${money(d.cash_paise)}</div>`).join('')}</div>` : ''}
        <div class="sec-title">By party and day</div>
        ${table(c.days, [['Party', (r) => esc(r.party)], ['Date', (r) => dmy(r.vdate)],
        ['Bills', (r) => r.bills, 'r'], ['Cash', (r) => money(r.cash_paise), 'r mono'],
        ['', (r) => r.flagged ? '<span class="badge red">269ST</span>' : '']])}
        <div class="sec-title">Every cash line</div>
        ${table(c.rows, [['Date', (r) => dmy(r.vdate)], ['Number', (r) => esc(r.vno), 'mono'],
        ['Type', (r) => esc(r.vtype)], ['Party', (r) => esc(r.party)],
        ['Cash', (r) => money(r.cash_paise), 'r mono'], ['Bill total', (r) => money(r.total_paise), 'r mono']])}`;
      bindPeriod(renderReport);
      $('#exp').onclick = () => window.ck.exportCsv({ name: 'cash-register', rows: c.rows });
    }

    if (S.rep === 'stockval') {
      const v = await window.ck.report.stockval({ as_of: to });
      body.innerHTML = `${periodFilters()}<div class="rep-title"><h2>Stock valuation &amp; ageing</h2>
        <button class="btn sm" id="exp">Export CSV</button></div>
        <div class="grid kpis" style="margin-bottom:14px">
          <div class="kpi"><div class="label">Units in hand</div><div class="value mono">${qty(v.totals.units)}</div></div>
          <div class="kpi"><div class="label">Cost value</div><div class="value mono">${money(v.totals.cost)}</div><div class="foot">what you paid</div></div>
          <div class="kpi"><div class="label">Taxable value</div><div class="value mono">${money(v.totals.taxable)}</div><div class="foot">ex-GST</div></div>
          <div class="kpi"><div class="label">MRP value</div><div class="value mono">${money(v.totals.mrp)}</div><div class="foot">shelf price</div></div>
        </div>
        <div class="split">
          <div class="card"><div class="card-head"><h3>Brand-wise</h3></div>
            ${table(v.by_brand, [['Brand', (r) => esc(r.brand)], ['Units', (r) => qty(r.units), 'r mono'],
        ['Cost value', (r) => money(r.cost_paise), 'r mono']])}</div>
          <div class="card"><div class="card-head"><h3>Ageing — days since received</h3></div>
            ${table(v.by_bucket, [['Days in shop', (r) => esc(r.label)], ['Units', (r) => qty(r.units), 'r mono'],
        ['Cost value', (r) => money(r.cost_paise), 'r mono']])}
            <div class="card-pad hint">How long the money has sat on the shelf — not the distributor's credit period.</div></div>
        </div>
        <div class="sec-title">Item-wise</div>
        ${table(v.rows, [['Item', (r) => esc(r.name)], ['Brand', (r) => esc(r.brand || '—')],
        ['Qty', (r) => qty(r.stock_qty), 'r mono'], ['Cost', (r) => plain(r.cost_paise), 'r mono'],
        ['Cost value', (r) => money(r.cost_value_paise), 'r mono'],
        ['MRP value', (r) => money(r.mrp_value_paise), 'r mono'],
        ['Age', (r) => r.days_in_shop === null ? '—' : r.days_in_shop + 'd', 'c']])}`;
      bindPeriod(renderReport);
      $('#exp').onclick = () => window.ck.exportCsv({ name: 'stock-valuation', rows: v.rows });
    }

    if (S.rep === 'ageing') {
      const a = await window.ck.report.ageing({ as_of: to });
      body.innerHTML = `${periodFilters()}<div class="rep-title"><h2>Receivables ageing as on ${dmy(to)}</h2></div>
        <p class="hint">Money received is matched to the oldest bill first, so the buckets show what is actually unpaid.</p>
        <div class="grid kpis" style="margin-bottom:14px">
          ${a.buckets.map((b) => `<div class="kpi ${b.label === '90+' ? 'red' : ''}">
            <div class="label">${esc(b.label)} days</div>
            <div class="value mono">${money(b.amount_paise)}</div>
            <div class="foot">${b.bills} bill(s)</div></div>`).join('')}
        </div>
        ${a.rows.length ? a.rows.map((p) => `<div class="card" style="margin-bottom:10px">
          <div class="card-head"><h3>${esc(p.party)}</h3><span class="mono">${money(p.balance_paise)}</span></div>
          ${table(p.bills, [['Invoice', (b) => esc(b.vno), 'mono'], ['Date', (b) => dmy(b.vdate)],
          ['Due', (b) => money(b.due_paise), 'r mono'],
          ['Days', (b) => b.days, 'c'], ['Bucket', (b) => `<span class="badge ${b.bucket === '90+' ? 'red' : b.bucket === '61-90' ? 'amber' : ''}">${esc(b.bucket)}</span>`]])}
        </div>`).join('') : '<div class="card"><div class="empty">Nothing outstanding.</div></div>'}`;
      bindPeriod(renderReport);
    }

    if (S.rep === 'replenish') {
      const rows = await window.ck.phase5.replenishment();
      body.innerHTML = `<div class="rep-title"><h2>Replenishment</h2>
        <button class="btn sm" id="exp">Export CSV</button></div>
        <p class="hint">Everything at or below its reorder level, with what is on hand, a suggested quantity and who supplied it last.</p>
        ${table(rows, [['Item', (r) => esc(r.name)], ['HSN', (r) => esc(r.hsn || ''), 'mono'],
        ['On hand', (r) => qty(r.stock_qty), 'r mono'], ['Reorder at', (r) => qty(r.reorder_qty), 'r mono'],
        ['Suggested', (r) => `<b>${qty(r.suggest_qty)}</b>`, 'r mono'],
        ['Last supplier', (r) => esc(r.last_supplier)], ['Last bought', (r) => r.last_purchase ? dmy(r.last_purchase) : '—']])}`;
      $('#exp').onclick = () => window.ck.exportCsv({ name: 'replenishment', rows });
    }

    if (S.rep === 'ledger') {
      const [check, moves] = await Promise.all([window.ck.phase5.verify(), window.ck.phase5.ledger({})]);
      body.innerHTML = `<div class="rep-title"><h2>Stock ledger</h2>
        <button class="btn sm" id="exp">Export CSV</button></div>
        <div class="card card-pad" style="margin-bottom:14px;${check.ok ? 'border-color:#bfe0cd;background:#f4fbf7' : 'border-color:#f0c9c4;background:#fdf7f6'}">
          ${check.ok
            ? `<b>✓ The ledger agrees with the old counter on all ${check.items} item(s).</b>
               <div class="hint">${check.movements} movements. Every stock figure in the app now comes from this list, which adds up rather than overwrites.</div>`
            : `<b>${check.mismatches.length} item(s) disagree</b>
               <div class="hint">${check.mismatches.map((m) => `${esc(m.name)}: ledger ${qty(m.ledger)} vs counter ${qty(m.legacy)}`).join(' · ')}</div>`}
        </div>
        <p class="hint">Movements add up. A cancelled bill does not erase its movement — it posts the mirror image, so the ledger still tells the whole story.</p>
        ${table(moves, [['Date', (r) => dmy(r.movement_date)], ['Item', (r) => esc(r.item_name || '')],
        ['Kind', (r) => `<span class="badge ${r.kind === 'reverse' ? 'red' : r.kind === 'purchase' ? 'blue' : ''}">${esc(r.kind)}</span>`],
        ['Qty', (r) => (r.qty_delta > 0 ? '+' : '') + qty(r.qty_delta), 'r mono'],
        ['Unit cost', (r) => r.unit_cost_paise ? money(r.unit_cost_paise) : '—', 'r mono'],
        ['Note', (r) => esc(r.note || '')]])}`;
      $('#exp').onclick = () => window.ck.exportCsv({ name: 'stock-ledger', rows: moves });
    }

    if (S.rep === 'straddle') {
      const st = await window.ck.phase2.straddle({ from, to });
      body.innerHTML = `${periodFilters()}<div class="rep-title"><h2>Rate-change straddle</h2>
        <button class="btn sm" id="exp">Export CSV</button></div>
        <p class="hint">Stock received at one GST rate and sold at another leaves an input-credit difference. This is a report for your CA — the app posts nothing.</p>
        <div class="grid kpis" style="margin-bottom:14px">
          <div class="kpi amber"><div class="label">Implied credit difference</div>
            <div class="value mono">${money(st.total_implied_paise)}</div>
            <div class="foot">${st.rows.length} matched line(s)</div></div>
        </div>
        ${table(st.rows, [['Item', (r) => esc(r.item)], ['HSN', (r) => esc(r.hsn), 'mono'],
        ['Bought', (r) => `${esc(r.purchase_vno)} · ${dmy(r.purchase_date)}`],
        ['At', (r) => r.purchase_rate + '%', 'r'], ['Sold', (r) => `${esc(r.sale_vno)} · ${dmy(r.sale_date)}`],
        ['At', (r) => r.sale_rate + '%', 'r'], ['Qty', (r) => qty(r.qty), 'r mono'],
        ['Taxable', (r) => money(r.taxable_paise), 'r mono'],
        ['Implied credit', (r) => money(r.implied_credit_paise), 'r mono']],
        st.rows.length ? `<tr><td colspan="8">Total implied credit</td><td class="r mono">${money(st.total_implied_paise)}</td></tr>` : '')}
        <p class="hint">${esc(st.note)}</p>`;
      bindPeriod(renderReport);
      $('#exp').onclick = () => window.ck.exportCsv({ name: 'rate-straddle', rows: st.rows });
    }

    if (S.rep === 'brands') {
      const b = await window.ck.report.brands({ from, to });
      body.innerHTML = `${periodFilters()}<div class="rep-title"><h2>Sales by brand</h2>
        <button class="btn sm" id="exp">Export CSV</button></div>
        <div class="split">
          <div class="card"><div class="card-head"><h3>Brand totals</h3></div>
            ${table(b.brands, [['Brand', (r) => esc(r.brand)], ['Lines', (r) => r.lines, 'r'],
        ['Qty', (r) => qty(r.qty), 'r mono'], ['Taxable', (r) => money(r.taxable), 'r mono'],
        ['Total', (r) => money(r.total), 'r mono']])}</div>
          <div class="card"><div class="card-head"><h3>Item-wise</h3></div>
            ${table(b.rows, [['Item', (r) => esc(r.item)], ['Brand', (r) => esc(r.brand)],
        ['Qty', (r) => qty(r.qty), 'r mono'], ['Taxable', (r) => money(r.taxable), 'r mono']])}</div>
        </div>`;
      bindPeriod(renderReport);
      $('#exp').onclick = () => window.ck.exportCsv({ name: 'sales-by-brand', rows: b.rows });
    }

    if (S.rep === 'stock') {
      const rows = await window.ck.report.stock();
      body.innerHTML = `<div class="rep-title"><h2>Stock summary</h2>
        <button class="btn sm" id="exp">Export CSV</button></div>
        ${table(rows, [['Item', (r) => esc(r.name)], ['HSN', (r) => esc(r.hsn || ''), 'mono'],
        ['Unit', (r) => esc(r.uom), 'c'], ['Qty', (r) => qty(r.stock_qty), 'r mono'],
        ['Rate', (r) => plain(num(r.purchase_paise) || num(r.sale_paise)), 'r mono'],
        ['Value', (r) => money(r.value_paise), 'r mono']],
        `<tr><td colspan="5">Total stock value</td><td class="r mono">${money(rows.reduce((a, r) => a + r.value_paise, 0))}</td></tr>`)}`;
      $('#exp').onclick = () => window.ck.exportCsv({ name: 'stock-summary', rows });
    }

    if (S.rep === 'audit') {
      const rows = await window.ck.audit.list();
      body.innerHTML = `<div class="rep-title"><h2>Audit trail</h2></div>
        <p class="hint">Every create, edit and cancellation is logged with a timestamp and cannot be deleted from the app.</p>
        ${table(rows, [['When', (r) => esc(r.ts)], ['Action', (r) => `<span class="badge">${esc(r.action)}</span>`],
        ['Entity', (r) => esc(r.entity)], ['Detail', (r) => esc(r.detail || '')],
        ['Changed', (r) => changeSummary(r)]])}`;
    }
  } catch (e) { body.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

// 4.1: what the row was before and what it became
function changeSummary(r) {
  if (!r.before_json && !r.after_json) return '';
  try {
    const b = r.before_json ? JSON.parse(r.before_json) : null;
    const a = r.after_json ? JSON.parse(r.after_json) : null;
    if (!b || !a) return b ? '<span class="hint">deleted</span>' : '<span class="hint">created</span>';
    const skip = new Set(['updated_at', 'created_at', 'id']);
    const keys = new Set([...Object.keys(b), ...Object.keys(a)]);
    const changed = [];
    for (const k of keys) {
      if (skip.has(k)) continue;
      const bv = JSON.stringify(b[k] === undefined ? null : b[k]);
      const av = JSON.stringify(a[k] === undefined ? null : a[k]);
      if (bv !== av) changed.push(k);
    }
    return changed.length ? `<span class="hint">${esc(changed.slice(0, 6).join(', '))}${changed.length > 6 ? ' +' + (changed.length - 6) : ''}</span>` : '';
  } catch (e) { return ''; }
}

function table(rows, cols, footer) {
  if (!rows || !rows.length) return '<div class="card"><div class="empty">No records for this period.</div></div>';
  return `<div class="tbl-wrap"><table class="tbl">
    <thead><tr>${cols.map((c) => `<th class="${c[2] || ''}">${c[0]}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r) => `<tr>${cols.map((c) => `<td class="${c[2] || ''}">${c[1](r)}</td>`).join('')}</tr>`).join('')}</tbody>
    ${footer ? `<tfoot>${footer}</tfoot>` : ''}</table></div>`;
}

function kv(pairs) {
  return `<table class="tbl" style="font-size:13px">${pairs.map(([k, v]) => `<tr><td>${k}</td><td class="r mono">${v}</td></tr>`).join('')}</table>`;
}

/* ============================ settings ============================ */
VIEWS.settings = async () => {
  const c = S.company;
  const st = await window.ck.settings.get();
  $('#view').innerHTML = `
    <div class="card" style="margin-bottom:14px">
      <div class="card-head"><h3>Company profile</h3><span class="hint">Appears on every invoice</span></div>
      <div class="card-pad">
        <div class="form-grid">
          <div class="field span2"><label>Trading name *</label><input class="in" id="c-name" value="${esc(c.name)}"></div>
          <div class="field span2"><label>Legal name</label><input class="in" id="c-legal" value="${esc(c.legal_name || '')}"></div>
          <div class="field"><label>GSTIN</label><input class="in" id="c-gstin" value="${esc(c.gstin || '')}" maxlength="15"></div>
          <div class="field"><label>PAN</label><input class="in" id="c-pan" value="${esc(c.pan || '')}" maxlength="10"></div>
          <div class="field"><label>State (place of supply)</label><select class="in" id="c-state">
            ${S.meta.states.map(([code, n]) => `<option value="${code}" ${c.state_code === code ? 'selected' : ''}>${code} — ${esc(n)}</option>`).join('')}</select></div>
          <div class="field"><label>Invoice prefix</label><input class="in" id="c-prefix" value="${esc(c.inv_prefix || 'CK')}" maxlength="6"></div>
          <div class="field span2"><label>Address line 1</label><input class="in" id="c-a1" value="${esc(c.address1 || '')}"></div>
          <div class="field span2"><label>Address line 2</label><input class="in" id="c-a2" value="${esc(c.address2 || '')}"></div>
          <div class="field"><label>City</label><input class="in" id="c-city" value="${esc(c.city || '')}"></div>
          <div class="field"><label>PIN</label><input class="in" id="c-pin" value="${esc(c.pincode || '')}"></div>
          <div class="field"><label>Phone</label><input class="in" id="c-phone" value="${esc(c.phone || '')}"></div>
          <div class="field"><label>Email</label><input class="in" id="c-email" value="${esc(c.email || '')}"></div>
          <div class="field"><label>FY start</label><input type="date" class="in" id="c-fys" value="${c.fy_start}"></div>
          <div class="field"><label>FY end</label><input type="date" class="in" id="c-fye" value="${c.fy_end}"></div>
          <div class="field span2"><label>UPI ID (printed on invoice)</label><input class="in" id="c-upi" value="${esc(c.upi_id || '')}"></div>
          <div class="field"><label>Bank name</label><input class="in" id="c-bank" value="${esc(c.bank_name || '')}"></div>
          <div class="field"><label>A/c number</label><input class="in" id="c-ac" value="${esc(c.bank_ac || '')}"></div>
          <div class="field"><label>IFSC</label><input class="in" id="c-ifsc" value="${esc(c.bank_ifsc || '')}"></div>
          <div class="field span3"><label>Invoice terms / footer</label><input class="in" id="c-terms" value="${esc(c.terms || '')}"></div>
        </div>
        <div style="display:flex;gap:18px;margin-top:14px;align-items:center">
          <label class="hint"><input type="checkbox" id="c-round" ${c.round_off ? 'checked' : ''}> Round off invoice totals to the nearest rupee</label>
          <label class="hint"><input type="checkbox" id="c-comp" ${c.composition ? 'checked' : ''}> Composition scheme dealer</label>
        </div>
      </div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="card-head"><h3>Compliance controls</h3></div>
      <div class="card-pad">
        <div class="form-grid">
          <div class="field span2"><label>Books locked up to (no entries on or before this date)</label>
            <input type="date" class="in" id="s-lock" value="${esc(st.books_locked_upto || '')}"></div>
        </div>
        <div class="form-grid" style="margin-top:12px">
          <div class="field span2"><label>Returns filed up to (a bill on or before this date can only be corrected by a credit note)</label>
            <input type="date" class="in" id="s-filed" value="${esc(c.gst_filed_upto || '')}"></div>
          <div class="field span2" style="justify-content:flex-end">
            <label class="hint"><input type="checkbox" id="s-reset" ${c.series_reset_yearly ? 'checked' : ''}>
              Restart the invoice serial each financial year</label>
          </div>
        </div>
        <p class="hint">Locking is how you protect a filed period. Cancelling a voucher keeps its number — GST requires an unbroken invoice series. Once a period is reported, the correction is a credit note, not a cancellation.</p>
      </div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="card-head"><h3>Pricing model</h3><span class="hint">Ported from PenKhata</span></div>
      <div class="card-pad">
        <div class="form-grid">
          <div class="field span2"><label>Prices on the invoice are</label>
            <select class="in" id="c-pricemode">
              <option value="inclusive" ${c.price_mode !== 'exclusive' ? 'selected' : ''}>GST-inclusive — the shelf price is what the customer pays</option>
              <option value="exclusive" ${c.price_mode === 'exclusive' ? 'selected' : ''}>GST-exclusive — tax is added on top</option>
            </select></div>
          <div class="field span2"><label>A discount percentage means</label>
            <select class="in" id="c-discmode">
              <option value="divisor" ${c.discount_mode !== 'percent' ? 'selected' : ''}>Divide by (1 + d%) — 25,000 at 3% gives 24,272</option>
              <option value="percent" ${c.discount_mode === 'percent' ? 'selected' : ''}>Percentage off — 25,000 at 3% gives 24,250</option>
            </select></div>
        </div>
        <p class="hint" style="margin-bottom:0">The divisor model is how a shop quotes a discount on an MRP: the price is 103% of the discounted value, so you divide. Either way the discounted price rounds <b>up</b> to the rupee, never down.</p>
      </div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="card-head"><h3>Outlets &amp; invoice series</h3>
        <button class="btn sm" id="o-new">+ Add outlet</button></div>
      <div class="card-pad" id="outlets"><span class="hint">Loading…</span></div>
    </div>

    <div class="card">
      <div class="card-head"><h3>Data</h3></div>
      <div class="card-pad" style="display:flex;gap:10px;flex-wrap:wrap">
        <button class="btn" id="d-backup">Backup data</button>
        <button class="btn" id="d-restore">Restore backup</button>
        <button class="btn" id="d-snapshot">Save a dated snapshot</button>
        <button class="btn" id="d-folder">Open data folder</button>
      </div>
      <div class="card-pad" style="padding-top:0">
        ${(() => {
          const e = S.meta.encryption || {};
          const label = !e.at_rest ? '<span style="color:var(--red)"><b>Not encrypted</b> — anyone with the file can read it</span>'
            : e.key_source === 'keychain' ? '<span style="color:var(--green)"><b>Encrypted</b> — key held in the Windows keychain</span>'
            : '<span style="color:#a86610"><b>Encrypted</b> — but the key sits in a file beside the database</span>';
          return `<div class="hint" style="margin-bottom:4px">Data at rest: ${label}</div>
            <div class="hint">Integrity check on open: <b>${esc(e.integrity || 'not run')}</b></div>`;
        })()}
      </div>
      <div class="card-pad hint" style="padding-top:0">Database: ${esc(S.meta.db_path)} · CashKhata ${esc(S.meta.version)}</div>
    </div>`;

  setActions('<button class="btn primary" id="c-save">Save settings</button>');
  $('#c-gstin').oninput = (e) => {
    e.target.value = e.target.value.toUpperCase();
    if (e.target.value.length >= 2) $('#c-state').value = e.target.value.slice(0, 2);
  };
  $('#c-save').onclick = async () => {
    try {
      const payload = {
        name: $('#c-name').value.trim(), legal_name: $('#c-legal').value, gstin: $('#c-gstin').value.trim(),
        pan: $('#c-pan').value, state_code: $('#c-state').value, inv_prefix: $('#c-prefix').value.toUpperCase(),
        address1: $('#c-a1').value, address2: $('#c-a2').value, city: $('#c-city').value, pincode: $('#c-pin').value,
        phone: $('#c-phone').value, email: $('#c-email').value, fy_start: $('#c-fys').value, fy_end: $('#c-fye').value,
        upi_id: $('#c-upi').value, bank_name: $('#c-bank').value, bank_ac: $('#c-ac').value,
        bank_ifsc: $('#c-ifsc').value, terms: $('#c-terms').value,
        round_off: $('#c-round').checked, composition: $('#c-comp').checked,
        price_mode: $('#c-pricemode').value, discount_mode: $('#c-discmode').value,
        series_reset_yearly: $('#s-reset').checked, gst_filed_upto: $('#s-filed').value || ''
      };
      if (!payload.name) throw new Error('Company name is required');
      S.company = await window.ck.company.save(payload);
      await window.ck.settings.save({ books_locked_upto: $('#s-lock').value || '' });
      toast('Settings saved', 'ok');
      renderSidebar();
    } catch (e) { fail(e); }
  };
  await renderOutlets();
  $('#o-new').onclick = () => outletForm(null);

  $('#d-backup').onclick = backupDialog;
  $('#d-restore').onclick = () => restoreDialog(null);
  $('#d-snapshot').onclick = async () => {
    try { const r = await window.ck.snapshot(); toast(`Snapshot saved: ${r.path.split(/[\\/]/).pop()} (${r.kept} kept)`, 'ok'); }
    catch (e) { fail(e); }
  };
  $('#d-folder').onclick = () => window.ck.openFolder();
};

async function renderOutlets() {
  const box = $('#outlets');
  if (!box) return;
  const outlets = await window.ck.outlet.list();
  const active = S.company.active_outlet || '';
  if (!outlets.length) {
    box.innerHTML = `<p class="hint" style="margin:0">No outlets yet — invoices are numbered <b>${esc(S.company.inv_prefix || 'CK')}/FY/0001</b>.
      Add an outlet to number invoices per shop and series, e.g. <b>MUM/A/00001</b>.</p>`;
    return;
  }
  box.innerHTML = `<div class="tbl-wrap"><table class="tbl">
    <thead><tr><th>Use</th><th>Code</th><th>Name</th><th>Series</th><th>Next number</th><th></th></tr></thead>
    <tbody>${outlets.map((o) => `<tr>
      <td><input type="radio" name="active-outlet" value="${esc(o.code)}" ${active === o.code ? 'checked' : ''}></td>
      <td class="mono"><b>${esc(o.code)}</b></td>
      <td>${esc(o.name || '')}</td>
      <td class="mono">${esc(o.series || '—')}</td>
      <td class="mono">${esc(o.code)}${o.series ? '/' + esc(o.series) : ''}/${String(o.next_serial).padStart(5, '0')}</td>
      <td class="nowrap"><button class="btn sm ghost" data-oedit="${o.id}">Edit</button>
        <button class="btn sm ghost" data-odel="${o.id}">Remove</button></td></tr>`).join('')}</tbody></table></div>`;
  $$('input[name=active-outlet]').forEach((r) => (r.onchange = async () => {
    S.company = await window.ck.company.save({ ...S.company, active_outlet: r.value });
    toast('Invoice numbering now uses ' + r.value, 'ok');
    renderOutlets();
  }));
  $$('[data-oedit]').forEach((b) => (b.onclick = () => outletForm(outlets.find((o) => o.id === num(b.dataset.oedit)))));
  $$('[data-odel]').forEach((b) => (b.onclick = async () => {
    if (!confirm('Remove this outlet?')) return;
    try { await window.ck.outlet.remove({ id: num(b.dataset.odel) }); toast('Outlet removed', 'ok'); renderOutlets(); } catch (e) { fail(e); }
  }));
}

function outletForm(o) {
  const m = modal({
    title: o ? 'Edit outlet' : 'New outlet',
    body: `<div class="form-grid">
      <div class="field"><label>Code *</label><input class="in" id="o-code" value="${esc(o ? o.code : '')}" placeholder="MUM" maxlength="8"></div>
      <div class="field"><label>Series (optional)</label><input class="in" id="o-series" value="${esc(o ? o.series || '' : '')}" placeholder="A" maxlength="6"></div>
      <div class="field span2"><label>Name</label><input class="in" id="o-name" value="${esc(o ? o.name || '' : '')}"></div>
    </div>
    <p class="hint">Invoices are numbered <b>CODE/SERIES/00001</b>. Code and series together must keep the number within 16 characters, as GST Rule 46 requires.</p>`,
    footer: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="o-save">Save</button>`
  });
  $('#o-code', m.root).oninput = (e) => { e.target.value = e.target.value.toUpperCase(); };
  $('#o-series', m.root).oninput = (e) => { e.target.value = e.target.value.toUpperCase(); };
  $('#o-save', m.root).onclick = async () => {
    try {
      await window.ck.outlet.save({
        id: o ? o.id : undefined,
        code: $('#o-code', m.root).value, series: $('#o-series', m.root).value,
        name: $('#o-name', m.root).value
      });
      m.close(); toast('Outlet saved', 'ok'); renderOutlets();
    } catch (e) { fail(e); }
  };
}

function backupDialog() {
  const m = modal({
    title: 'Backup data',
    body: `<p class="hint" style="margin-top:0">Leave the password empty for a plain copy of the database.
      With a password the file is sealed with AES-256-GCM (PBKDF2, 120,000 rounds) — the same format PenKhata uses.</p>
      <div class="field"><label>Password (optional)</label><input class="in" type="password" id="b-pw" placeholder="at least 6 characters"></div>`,
    footer: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="b-go">Back up</button>`
  });
  $('#b-go', m.root).onclick = async () => {
    const pw = $('#b-pw', m.root).value;
    if (pw && pw.length < 6) { toast('Use at least 6 characters, or leave it empty', 'err'); return; }
    try {
      const r = await window.ck.backup({ password: pw });
      m.close();
      if (r.saved) toast(`Backup written${r.encrypted ? ' (encrypted)' : ''} to ${r.path}`, 'ok');
    } catch (e) { fail(e); }
  };
}

function restoreDialog(password, filePath) {
  const m = modal({
    title: 'Restore backup',
    body: `<p class="hint" style="margin-top:0">Restoring replaces all current data. A safety copy of the current
      database is kept next to it.</p>
      ${password === null ? '' : `<div class="field"><label>Password for this backup</label>
        <input class="in" type="password" id="r-pw" placeholder="password"></div>`}`,
    footer: `<button class="btn" data-close>Cancel</button><button class="btn danger" id="r-go">Restore</button>`
  });
  $('#r-go', m.root).onclick = async () => {
    try {
      const r = await window.ck.restore({ password: password === null ? '' : $('#r-pw', m.root).value, path: filePath });
      if (r.needs_password) { m.close(); restoreDialog('', r.path); return; }
      m.close();
      if (r.restored) {
        S.company = await window.ck.company.get();
        toast('Backup restored', 'ok'); renderSidebar(); navigate('dashboard');
      }
    } catch (e) { fail(e); }
  };
}

// 5.4: one search box for parties, items and vouchers
function wireGlobalSearch() {
  const input = $('#global-search');
  const box = $('#search-results');
  if (!input || !box) return;
  let timer = null;

  const close = () => { box.classList.remove('open'); box.innerHTML = ''; };
  const open = (html) => { box.innerHTML = html; box.classList.add('open'); };

  input.oninput = () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) { close(); return; }
    timer = setTimeout(async () => {
      try {
        const r = await window.ck.phase5.search({ q });
        const parts = [];
        if (r.parties.length) {
          parts.push('<div class="grp">Parties</div>');
          r.parties.forEach((p, i) => parts.push(
            `<div class="hit" data-kind="party" data-id="${p.id}"><span>${esc(p.name)}</span>
             <span class="meta">${esc(p.phone || p.gstin || '')}</span></div>`));
        }
        if (r.items.length) {
          parts.push('<div class="grp">Items</div>');
          r.items.forEach((it) => parts.push(
            `<div class="hit" data-kind="item" data-id="${it.id}"><span>${esc(it.name)}</span>
             <span class="meta">${esc(it.hsn || '')} · ${it.gst_rate}%</span></div>`));
        }
        if (r.vouchers.length) {
          parts.push('<div class="grp">Vouchers</div>');
          r.vouchers.forEach((v) => parts.push(
            `<div class="hit" data-kind="voucher" data-id="${v.id}"><span class="mono">${esc(v.vno)}</span>
             <span class="meta">${dmy(v.vdate)} · ${esc(v.party)} · ${money(v.total_paise)}</span></div>`));
        }
        open(parts.length ? parts.join('') : '<div class="none">Nothing found.</div>');
      } catch (e) { close(); }
    }, 180);
  };

  box.onclick = (e) => {
    const hit = e.target.closest('.hit');
    if (!hit) return;
    const id = num(hit.dataset.id);
    close();
    input.value = '';
    if (hit.dataset.kind === 'voucher') openVoucher(id);
    else if (hit.dataset.kind === 'party') navigate('parties');
    else navigate('items');
  };
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.searchbox')) close();
  });
  input.onkeydown = (e) => { if (e.key === 'Escape') { close(); input.blur(); } };
}

/* ============================ boot ============================ */
function renderSidebar() {
  $('#side-company').textContent = S.company && S.company.name ? S.company.name : 'Set up company';
  $('#side-fy').textContent = S.company ? `FY ${dmy(S.company.fy_start)} – ${dmy(S.company.fy_end)}` : '';
}

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    const btn = $('#e-save');
    if (btn) btn.click();
  }
  if (e.key === 'Escape') { const root = $('#modal-root'); if (root && root.innerHTML) root.innerHTML = ''; }
});

(async function boot() {
  try {
    const info = await window.ck.info();
    S.meta = info; S.company = info.company;
    try { S.limits = await window.ck.compliance.limits(); } catch (e) { S.limits = null; }
    S.period = { from: info.company.fy_start, to: todayISO() };
    renderSidebar();
    $$('#nav .nav-item').forEach((a) => (a.onclick = () => navigate(a.dataset.view)));
    wireGlobalSearch();
    window.ck.onNav((v) => {
      if (v === 'new-sale') navigate('entry', { vtype: 'sales', parent: 'sales', title: 'New sales invoice' });
      else if (v === 'backup') $('#d-backup') && $('#d-backup').click();
      else if (v === 'restore') $('#d-restore') && $('#d-restore').click();
      else if (v === 'about') modal({ title: 'About CashKhata', body: `<p><b>CashKhata</b> ${esc(info.version)} — offline GST billing and accounting for Indian small business.</p>
        <p class="hint">Data lives only on this computer: ${esc(info.db_path)}</p>
        <p class="hint">GST invoices, credit/debit notes, double-entry books, GSTR-1 JSON export. e-invoice (IRN) and e-way bill need a GSP account and are not part of this build.</p>`,
        footer: '<button class="btn" data-close>Close</button>' });
    });
    await navigate('dashboard');
    if (!S.company.name) {
      toast('Welcome — set up your company profile first', 'ok');
      navigate('settings');
    }
  } catch (e) { fail(e); }
})();
