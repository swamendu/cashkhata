'use strict';
// The printed document, kept out of the Electron main process so a test can render it and read it.
const { STATES } = require('./schema');
const compliance = require('./compliance');

// ---------- money in words (Indian system) ----------
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven',
  'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function two(n) { return n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ' ' + ONES[n % 10] : ''}`; }
function three(n) { return `${n > 99 ? ONES[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' : '') : ''}${n % 100 ? two(n % 100) : ''}`; }

function amountInWords(paise) {
  const rupees = Math.floor(Math.abs(paise) / 100);
  const p = Math.abs(paise) % 100;
  let n = rupees;
  if (n === 0) return 'Rupees Zero Only';
  const crore = Math.floor(n / 10000000); n %= 10000000;
  const lakh = Math.floor(n / 100000); n %= 100000;
  const thousand = Math.floor(n / 1000); n %= 1000;
  const hundred = n;
  const parts = [];
  if (crore) parts.push(`${three(crore)} Crore`);
  if (lakh) parts.push(`${three(lakh)} Lakh`);
  if (thousand) parts.push(`${three(thousand)} Thousand`);
  if (hundred) parts.push(three(hundred));
  let s = `Rupees ${parts.join(' ')}`;
  if (p) s += ` and ${two(p)} Paise`;
  return s + ' Only';
}

// ---------- invoice HTML ----------
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const rs = (paise) => (Number(paise || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function invoiceHtml(store, v) {
  const c = store.getCompany();
  // 4.2: the correction window, printed on the document itself
  const original = v.ref_voucher_id
    ? store.one('SELECT vno, vdate FROM vouchers WHERE id = ?', [v.ref_voucher_id]) : null;
  const cnDeadline = compliance.creditNoteDeadline(c.fy_end);
  const isSale = ['sales', 'credit_note'].includes(v.vtype);
  const title = v.vtype === 'credit_note' ? 'CREDIT NOTE' : v.vtype === 'debit_note' ? 'DEBIT NOTE'
    : v.vtype === 'purchase' ? 'PURCHASE VOUCHER' : 'TAX INVOICE';
  const p = v.party || {};
  const interstate = !!v.interstate;
  const lines = v.lines || [];

  // 3.1: a margin-scheme line is printed without a tax breakout — the tax is on the margin, not
  // on the price, and the working stays on screen rather than on the customer's copy.
  const hasMargin = lines.some((l) => Number(l.margin_paise) > 0 || Number(l.cost_released_paise) > 0);
  const rows = lines.map((l, i) => {
    const isMargin = Number(l.margin_paise) > 0 || Number(l.cost_released_paise) > 0;
    return `
    <tr>
      <td class="c">${i + 1}</td>
      <td>${esc(l.description || 'Item')}${isMargin ? '<div class="muted" style="font-size:9px">second-hand goods — tax on margin</div>' : ''}</td>
      <td class="c">${esc(l.hsn || '')}</td>
      <td class="c">${l.qty}</td>
      <td class="c">${esc(l.uom || '')}</td>
      <td class="r">${rs(l.rate_paise)}</td>
      <td class="r">${isMargin ? '—' : rs(l.taxable_paise)}</td>
      <td class="c">${l.gst_rate}%</td>
      ${interstate
        ? `<td class="r">${isMargin ? '—' : rs(l.igst_paise)}</td>`
        : `<td class="r">${isMargin ? '—' : rs(l.cgst_paise)}</td><td class="r">${isMargin ? '—' : rs(l.sgst_paise)}</td>`}
      <td class="r">${rs(l.total_paise)}</td>
    </tr>`;
  }).join('');

  const colCount = interstate ? 10 : 11;

  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(v.vno)}</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 11px; color: #111; margin: 0; padding: 14mm 12mm; }
  .head { display: flex; justify-content: space-between; border-bottom: 2px solid #0b5d3b; padding-bottom: 8px; }
  .co { font-size: 20px; font-weight: 700; color: #0b5d3b; letter-spacing: .3px; }
  .muted { color: #555; }
  .badge { border: 1px solid #0b5d3b; color: #0b5d3b; padding: 2px 8px; border-radius: 3px; font-weight: 700; font-size: 11px; }
  h2 { text-align: center; font-size: 13px; letter-spacing: 2px; margin: 10px 0 6px; }
  .grid { display: flex; gap: 10px; margin: 8px 0; }
  .box { flex: 1; border: 1px solid #ccc; padding: 7px 9px; border-radius: 4px; }
  .box h4 { margin: 0 0 4px; font-size: 9px; letter-spacing: 1px; color: #666; text-transform: uppercase; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { border: 1px solid #bbb; padding: 4px 5px; vertical-align: top; }
  th { background: #eef5f1; font-size: 9.5px; text-transform: uppercase; letter-spacing: .5px; }
  .r { text-align: right; } .c { text-align: center; }
  .totals { margin-left: auto; width: 46%; margin-top: 6px; }
  .totals td { border: none; padding: 2px 4px; }
  .totals tr.grand td { border-top: 1.5px solid #0b5d3b; border-bottom: 1.5px solid #0b5d3b; font-weight: 700; font-size: 12px; }
  .words { margin-top: 8px; font-size: 10px; border: 1px solid #ccc; padding: 6px 8px; border-radius: 4px; }
  .foot { display: flex; justify-content: space-between; margin-top: 22px; font-size: 9.5px; }
  .sign { border-top: 1px solid #333; padding-top: 4px; width: 170px; text-align: center; }
  .cancel { position: fixed; top: 40%; left: 0; right: 0; text-align: center; font-size: 60px; color: rgba(200,0,0,.18); font-weight: 800; transform: rotate(-18deg); }
  @media print { body { padding: 8mm; } }
</style></head><body>
${v.status === 'cancelled' ? '<div class="cancel">CANCELLED</div>' : ''}
<div class="head">
  <div>
    <div class="co">${esc(c.name || 'Your Company')}</div>
    <div class="muted">${esc([c.address1, c.address2, c.city, c.pincode].filter(Boolean).join(', '))}</div>
    <div class="muted">${c.phone ? 'Ph: ' + esc(c.phone) : ''} ${c.email ? ' · ' + esc(c.email) : ''}</div>
    ${c.gstin ? `<div><b>GSTIN:</b> ${esc(c.gstin)} &nbsp; <b>State:</b> ${esc(c.state_name || '')} (${esc(c.state_code)})</div>` : ''}
  </div>
  <div style="text-align:right">
    <div class="badge">${esc(title)}</div>
    <div style="margin-top:6px"><b>No:</b> ${esc(v.vno)}</div>
    <div><b>Date:</b> ${esc(dmy(v.vdate))}</div>
    ${v.einvoice_irn ? `<div style="font-size:9px;max-width:230px;word-break:break-all"><b>IRN:</b> ${esc(v.einvoice_irn)}</div>` : ''}
  </div>
</div>
<h2>${esc(title)}</h2>
<div class="grid">
  <div class="box">
    <h4>${isSale ? 'Billed To' : 'Supplier'}</h4>
    <div><b>${esc(p.name || 'Cash / Walk-in customer')}</b></div>
    <div class="muted">${esc(p.address || '')}</div>
    ${p.gstin ? `<div><b>GSTIN:</b> ${esc(p.gstin)}</div>` : '<div class="muted">Unregistered / B2C</div>'}
    <div class="muted">Place of supply: ${esc((STATES.find((s) => s[0] === String(v.place_of_supply)) || [, v.place_of_supply || ''])[1])}</div>
    ${p.phone ? `<div class="muted">Ph: ${esc(p.phone)}</div>` : ''}
  </div>
  <div class="box">
    <h4>Details</h4>
    <div><b>Payment:</b> ${esc(v.mode === 'bank' ? 'Bank / UPI' : 'Credit')}</div>
    ${c.bank_name ? `<div><b>Bank:</b> ${esc(c.bank_name)}</div>` : ''}
    ${c.bank_ac ? `<div><b>A/c:</b> ${esc(c.bank_ac)} &nbsp; <b>IFSC:</b> ${esc(c.bank_ifsc || '')}</div>` : ''}
    ${c.upi_id ? `<div><b>UPI:</b> ${esc(c.upi_id)}</div>` : ''}
    <div><b>Reverse charge:</b> No</div>
  </div>
</div>
<table>
  <thead><tr>
    <th style="width:26px">#</th><th>Description</th><th style="width:64px">HSN/SAC</th>
    <th style="width:46px">Qty</th><th style="width:38px">Unit</th><th style="width:70px">Rate</th>
    <th style="width:78px">Taxable</th><th style="width:42px">GST</th>
    ${interstate ? '<th style="width:70px">IGST</th>' : '<th style="width:64px">CGST</th><th style="width:64px">SGST</th>'}
    <th style="width:80px">Amount</th>
  </tr></thead>
  <tbody>${rows || `<tr><td colspan="${colCount}" class="c muted">No line items</td></tr>`}</tbody>
</table>
<table class="totals">
  ${Number(v.bill_discount_paise) ? `<tr><td>Bill discount</td><td class="r">− ₹ ${rs(v.bill_discount_paise)}</td></tr>` : ''}
  ${hasMargin ? '' : `<tr><td>Taxable value</td><td class="r">₹ ${rs(v.taxable_paise)}</td></tr>`}
  ${hasMargin ? '' : (interstate
    ? `<tr><td>IGST</td><td class="r">₹ ${rs(v.igst_paise)}</td></tr>`
    : `<tr><td>CGST</td><td class="r">₹ ${rs(v.cgst_paise)}</td></tr><tr><td>SGST</td><td class="r">₹ ${rs(v.sgst_paise)}</td></tr>`)}
  ${!hasMargin && Number(v.cess_paise) ? `<tr><td>Cess</td><td class="r">₹ ${rs(v.cess_paise)}</td></tr>` : ''}
  ${Number(v.roundoff_paise) ? `<tr><td>Round off</td><td class="r">₹ ${rs(v.roundoff_paise)}</td></tr>` : ''}
  <tr class="grand"><td>Total</td><td class="r">₹ ${rs(v.total_paise)}</td></tr>
  ${Number(v.exchange_paise) ? `<tr><td>Exchange / old unit</td><td class="r">− ₹ ${rs(v.exchange_paise)}</td></tr>` : ''}
  ${Number(v.cash_paise) ? `<tr><td>Cash</td><td class="r">₹ ${rs(v.cash_paise)}</td></tr>` : ''}
  ${Number(v.upi_paise) ? `<tr><td>UPI</td><td class="r">₹ ${rs(v.upi_paise)}</td></tr>` : ''}
  ${Number(v.card_paise) ? `<tr><td>Card</td><td class="r">₹ ${rs(v.card_paise)}</td></tr>` : ''}
  ${Number(v.financed_paise) ? `<tr><td>Financed</td><td class="r">₹ ${rs(v.financed_paise)}</td></tr>` : ''}
  ${Number(v.balance_paise) ? `<tr><td><b>Balance due</b></td><td class="r"><b>₹ ${rs(v.balance_paise)}</b></td></tr>` : ''}
</table>
<div class="words"><b>Amount in words:</b> ${esc(amountInWords(v.total_paise))}</div>
${(v.price_mode !== 'exclusive' && !hasMargin) ? '<div class="muted" style="margin-top:6px;font-size:9px">Rates shown are inclusive of GST; the taxable value and tax are split out above.</div>' : ''}
${hasMargin ? '<div class="muted" style="margin-top:4px;font-size:9px">Second-hand goods sold on the margin scheme: tax is charged on the margin, not on the full price.</div>' : ''}
${c.terms ? `<div class="muted" style="margin-top:8px;font-size:9px">${esc(c.terms)}</div>` : ''}
${v.vtype === 'credit_note' && original
  ? `<div class="muted" style="margin-top:8px;font-size:9px">Corrects invoice <b>${esc(original.vno)}</b> dated ${esc(dmy(original.vdate))}.
      A credit note for that bill may be issued up to <b>${esc(dmy(cnDeadline))}</b>.</div>`
  : (cnDeadline ? `<div class="muted" style="margin-top:8px;font-size:9px">A credit note correcting this bill may be issued up to <b>${esc(dmy(cnDeadline))}</b>.</div>` : '')}
<div class="foot">
  <div>${v.narration ? `<b>Narration:</b> ${esc(v.narration)}` : ''}</div>
  <div class="sign">For ${esc(c.name || '')}<br><br><br>Authorised Signatory</div>
</div>
</body></html>`;
}

function dmy(iso) {
  if (!iso) return '';
  const [y, m, d] = String(iso).split('-');
  return `${d}/${m}/${y}`;
}


// ---------- encrypted backup (ported from PenKhata) ----------
// AES-256-GCM with a PBKDF2-HMAC-SHA256 key, 120,000 iterations. Layout, byte for byte the same
// as PenKhata's: "PKH1" + salt(16) + iv(12) + ciphertext + GCM tag(16).
const BACKUP_MAGIC = 'PKH1';
const PBKDF2_ITERATIONS = 120000;

function encryptBytes(data, password) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(String(password), salt, PBKDF2_ITERATIONS, 32, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([Buffer.from(BACKUP_MAGIC, 'utf8'), salt, iv, body, cipher.getAuthTag()]);
}

function isEncryptedBackup(buf) {
  return buf.length > 48 && buf.slice(0, 4).toString('utf8') === BACKUP_MAGIC;
}

function decryptBytes(buf, password) {
  const salt = buf.slice(4, 20);
  const iv = buf.slice(20, 32);
  const tag = buf.slice(buf.length - 16);
  const body = buf.slice(32, buf.length - 16);
  const key = crypto.pbkdf2Sync(String(password), salt, PBKDF2_ITERATIONS, 32, 'sha256');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]);
}

module.exports = { invoiceHtml, amountInWords, esc, rs, dmy };
