process.env.NODE_ENV = "test";
process.env.CASHKHATA_DB = "/scratch/work/var.db";
import { rmSync } from "node:fs";
try { rmSync("/scratch/work/var.db"); } catch {}
const { server } = await import("./src/server.js");
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");

const OUT = process.env.OUT_DIR || "/scratch/work";
const port = await new Promise((r) => server.listen(0, () => r(server.address().port)));
const base = `http://127.0.0.1:${port}`;
const post = async (p, body, tok) => (await (await fetch(base + p, { method: "POST",
  headers: { "content-type": "application/json", ...(tok ? { authorization: `Bearer ${tok}`, "idempotency-key": "v1" } : {}) },
  body: JSON.stringify(body) })).json());
const get = async (p, tok) => (await (await fetch(base + p, { headers: { authorization: `Bearer ${tok}` } })).json());

const { token } = await post("/api/login", { phone: "9000030001" });
const queue = await get("/api/queue", token);
const bill = await post("/api/invoices", { sale_request_id: queue[0].ref, payments: [] }, token);
const inv = await get("/api/invoices/" + encodeURIComponent(bill.invoice_no), token);

const money = (s) => "₹" + String(s).replace(/\B(?=(\d{2})+(?!\d))/g, (m, o, str) => (str.length - o) % 3 === 0 ? m : m);
const inr = (s) => {
  const [i, d] = String(s).split(".");
  const last3 = i.slice(-3), rest = i.slice(0, -3);
  return "₹" + (rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," + last3 : last3) + (d ? "." + d : "");
};
const words = (() => {
  const n = Math.round(Number(inv.totals.total) * 100 / 100);
  const ones = ["","One","Two","Three","Four","Five","Six","Seven","Eight","Nine","Ten","Eleven","Twelve","Thirteen","Fourteen","Fifteen","Sixteen","Seventeen","Eighteen","Nineteen"];
  const tens = ["","","Twenty","Thirty","Forty","Fifty","Sixty","Seventy","Eighty","Ninety"];
  const two = (x) => x < 20 ? ones[x] : tens[Math.floor(x/10)] + (x%10 ? " " + ones[x%10] : "");
  const three = (x) => x >= 100 ? ones[Math.floor(x/100)] + " Hundred" + (x%100 ? " " + two(x%100) : "") : two(x);
  const cr = Math.floor(n/10000000), la = Math.floor((n%10000000)/100000), th = Math.floor((n%100000)/1000), re = n%1000;
  const p = [];
  if (cr) p.push(three(cr) + " Crore");
  if (la) p.push(three(la) + " Lakh");
  if (th) p.push(three(th) + " Thousand");
  if (re) p.push(three(re));
  return p.join(" ") + " Rupees Only";
})();

const S = inv.seller, B = inv.buyer, T = inv.totals, P = inv.payments || [];
const mode = P.map(p => p.mode.toUpperCase()).join(", ") || "CASH";
const rows = inv.lines;

// ---------------------------------------------------------------- A: the shop's own sheet
const A = `<!doctype html><meta charset="utf-8"><style>
body{font:11px/1.4 Arial;margin:0;color:#111}
.wrap{padding:10mm}
.head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #111;padding-bottom:6px}
.logo{width:64px;height:64px;border:1px dashed #b9c4ce;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:8px;color:#9aa7b2}
.shop{text-align:center;flex:1}
.shop h1{font-size:20px;margin:0;letter-spacing:.02em}
.shop div{font-size:9.5px;color:#444}
.band{text-align:center;font-weight:700;letter-spacing:.16em;border-bottom:1px solid #111;padding:4px 0;margin-top:6px}
.meta{display:flex;justify-content:space-between;font-size:10px;margin-top:6px}
.meta>tr>td{width:50%;vertical-align:top}.meta .k{color:#5c6b7a;font-size:8.5px;text-transform:uppercase;width:46%;padding:1px 0;white-space:nowrap}
table{width:100%;border-collapse:collapse}
.addr td{border:1px solid #999;padding:3px 5px;font-size:9.5px;width:25%}
.addr .h{background:#eef2f6;font-weight:700;text-transform:uppercase;font-size:8.5px;letter-spacing:.04em}
.items{margin-top:6px}
.items th{background:#eef2f6;border:1px solid #999;font-size:8px;text-transform:uppercase;padding:3px;text-align:left}
.items td{border:1px solid #999;padding:4px 3px;font-size:9.5px;vertical-align:top;height:70px}
.n{text-align:right}.c{text-align:center}
.tot{margin-top:4px}
.tot td{border:1px solid #999;padding:5px;font-size:10.5px}
.pay td{border:1px solid #999;padding:4px;font-size:9.5px}
.pay th{background:#eef2f6;border:1px solid #999;font-size:8px;text-transform:uppercase;text-align:left;padding:3px}
.strip td{border-top:1px solid #999;padding:4px 0;font-size:9px}
.sig{text-align:right}
.line{border-bottom:1px solid #111;height:26px;margin:4px 0}
</style><div class="wrap">
<div class="head">
  <div class="logo">logo</div>
  <div class="shop"><h1>${S.name}</h1><div>${S.counter} · ${S.address}</div><div><b>PAN: ${S.pan}</b> &nbsp; <b>GSTIN: ${S.gstin}</b></div></div>
  <div style="font-size:9px;text-align:right;width:70px">Original For<br>Recipient</div>
</div>
<div class="band">TAX INVOICE</div>
<table class="meta"><tr>
  <td><table><tr><td class="k">Type</td><td><b>${mode}</b></td></tr>
    <tr><td class="k">Invoice</td><td><b>${inv.invoice_no}</b></td></tr>
    <tr><td class="k">Date</td><td>${inv.date}</td></tr>
    <tr><td class="k">Supply</td><td>Odisha (${inv.place_of_supply})</td></tr></table></td>
  <td><table><tr><td class="k">Transport</td><td>By Road</td></tr>
    <tr><td class="k">Vehicle</td><td>SELF</td></tr>
    <tr><td class="k">Supply Date</td><td>${inv.date}</td></tr>
    <tr><td class="k">State Code</td><td>${S.state_code}</td></tr></table></td>
</tr></table>
<table class="addr" style="margin-top:6px">
<tr><td class="h" colspan="2">Details of Receiver (Billing Address)</td><td class="h" colspan="2">Details of Consignee (Shipping Address)</td></tr>
<tr><td>Name</td><td><b>${B.name}</b></td><td>Name</td><td><b>${B.name}</b></td></tr>
<tr><td>Address</td><td>${B.address}</td><td>Address</td><td>${B.address}</td></tr>
<tr><td>Contact</td><td>${B.phone}</td><td>Contact</td><td>${B.phone}</td></tr>
<tr><td>GSTIN</td><td>Un-Registered</td><td>GSTIN</td><td>Un-Registered</td></tr>
</table>
<table class="items">
<tr><th style="width:5%">Sl</th><th style="width:30%">Description</th><th style="width:10%">HSN</th><th class="n" style="width:6%">Qty</th><th class="n" style="width:11%">Rate</th><th class="n" style="width:11%">Taxable</th><th class="n" style="width:6%">GST</th><th class="n" style="width:10%">CGST</th><th class="n" style="width:10%">SGST</th><th class="n" style="width:11%">Amount</th></tr>
${rows.map(l => `<tr><td>${l.sl}</td><td>${l.description}<div style="font-size:8px;color:#555">SR/IMEI: ${l.serial || "—"}</div></td><td>${l.hsn}</td><td class="n">${l.qty}</td><td class="n">${l.rate}</td><td class="n">${l.taxable}</td><td class="n">${l.gst_pct}%</td><td class="n">${l.cgst}</td><td class="n">${l.sgst}</td><td class="n">${l.amount}</td></tr>`).join("")}
<tr><td colspan="3" style="text-align:right;font-weight:700">Total</td><td class="n"><b>${rows.reduce((a,l)=>a+Number(l.qty),0)}</b></td><td></td><td class="n"><b>${T.taxable}</b></td><td></td><td class="n"><b>${T.cgst}</b></td><td class="n"><b>${T.sgst}</b></td><td class="n"><b>${T.total}</b></td></tr>
</table>
<table class="tot"><tr><td><b>Total: Rupees</b> ${words.replace(" Rupees Only","")} Only</td><td class="n" style="width:20%"><b>₹ ${T.total}</b></td></tr></table>
<div style="text-align:center;font-weight:700;letter-spacing:.3em;border:1px solid #111;margin-top:6px;padding:3px 0">P A Y M E N T</div>
<table class="pay"><tr><th>Payment Type</th><th>Ref. No</th><th>Bank</th><th class="n">Amount</th></tr>
${P.map(p=>`<tr><td>${p.mode.toUpperCase()}</td><td></td><td></td><td class="n">${p.amount}</td></tr>`).join("")}</table>
<table style="margin-top:6px"><tr>
<td style="width:58%;font-size:9px;vertical-align:top">Bank Details:<br>${S.bank}<br><br>E &amp; O.E.</td>
<td class="sig" style="width:42%;font-size:9px">For ${S.name}<div class="line"></div>Authorised Signatory</td>
</tr></table>
<table class="strip"><tr><td>ISD Name <b>${inv.rep}</b></td><td class="n">Delivered From <b>${S.counter}</b> · Page 1 of 1</td></tr></table>
</div>`;

// ---------------------------------------------------------------- B: the modern app's setting
const Bv = `<!doctype html><meta charset="utf-8"><style>
body{font:11px/1.4 Arial;margin:0;color:#111}
.wrap{padding:10mm}
.title{text-align:center;font-weight:700;letter-spacing:.2em;border:1px solid #111;padding:5px 0}
table{width:100%;border-collapse:collapse}
.grid td{vertical-align:top;border:1px solid #111;padding:6px}
.shop h1{font-size:15px;margin:0}
.shop div{font-size:9px;color:#444}
.meta td{border-bottom:1px solid #ddd;padding:3px 5px;font-size:9.5px}
.meta .k{color:#5c6b7a;text-transform:uppercase;font-size:8px;width:45%}
.buyer{border:1px solid #111;border-top:0;padding:6px;font-size:10px}
.items th{border:1px solid #111;border-top:0;background:#f2f5f8;font-size:8px;text-transform:uppercase;padding:4px 3px;text-align:left}
.items td{border-right:1px solid #e3e8ed;border-bottom:0;padding:5px 3px;font-size:9.5px;vertical-align:top;height:110px}
.items td:first-child{border-left:0}
.tot td{border:1px solid #111;padding:4px 6px;font-size:10px}
.n{text-align:right}.c{text-align:center}
.pay{border:1px solid #111;border-top:0}
.pay td{padding:5px 6px;font-size:9.5px;vertical-align:top}
.sig{text-align:right}
.line{border-bottom:1px solid #111;height:24px;margin:4px 0}
.foot{border:1px solid #111;border-top:0;padding:4px 6px;font-size:9px}
</style><div class="wrap">
<div class="title">TAX INVOICE</div>
<table class="grid"><tr>
 <td style="width:64%"><div class="shop"><h1>${S.name}</h1><div>${S.counter}</div><div>${S.address}</div><div><b>GSTIN: ${S.gstin}</b> &nbsp; <b>PAN: ${S.pan}</b></div></div></td>
 <td style="width:36%;padding:0"><table class="meta">
  <tr><td class="k">Invoice No</td><td><b>${inv.invoice_no}</b></td></tr>
  <tr><td class="k">Date</td><td>${inv.date}</td></tr>
  <tr><td class="k">Note</td><td>${mode}</td></tr>
  <tr><td class="k">Terms</td><td>${mode}</td></tr>
  <tr><td class="k">Copy</td><td>Original for Recipient</td></tr>
 </table></td>
</tr></table>
<div class="buyer"><b>Buyer:</b> ${B.name} · ${B.address} · ${B.phone}<span style="float:right">Place of Supply Odisha (${inv.place_of_supply}) · State Code ${S.state_code}</span></div>
<table class="items">
<tr><th style="width:5%">Sl</th><th style="width:30%">Description</th><th style="width:9%">HSN</th><th class="n" style="width:5%">Qty</th><th class="n" style="width:10%">Rate</th><th class="n" style="width:11%">Taxable</th><th class="n" style="width:5%">GST</th><th class="n" style="width:9%">CGST</th><th class="n" style="width:9%">SGST</th><th class="n" style="width:10%">Amount</th></tr>
${rows.map(l=>`<tr><td>${l.sl}</td><td>${l.description}<div style="font-size:8px;color:#5c6b7a">SR/IMEI: ${l.serial||"—"}</div></td><td>${l.hsn}</td><td class="n">${l.qty}</td><td class="n">${l.rate}</td><td class="n">${l.taxable}</td><td class="n">${l.gst_pct}%</td><td class="n">${l.cgst}</td><td class="n">${l.sgst}</td><td class="n">${l.amount}</td></tr>`).join("")}
</table>
<table class="tot">
<tr><td>Amount: ${words}</td><td class="n" style="width:16%">Total Value</td><td class="n" style="width:14%">${T.taxable}</td></tr>
<tr><td></td><td class="n">CGST</td><td class="n">${T.cgst}</td></tr>
<tr><td></td><td class="n">SGST</td><td class="n">${T.sgst}</td></tr>
<tr><td></td><td class="n"><b>Grand Total</b></td><td class="n"><b>₹ ${T.total}</b></td></tr>
</table>
<table class="pay"><tr><td style="width:60%;border-right:1px solid #111"><b style="font-size:8px;text-transform:uppercase;color:#5c6b7a">Payment</b><br>${P.map(p=>p.mode.toUpperCase()+" "+p.amount).join("<br>")}</td>
<td style="width:40%"><b style="font-size:8px;text-transform:uppercase;color:#5c6b7a">Bank</b><br>${S.bank}</td></tr></table>
<table class="pay"><tr><td style="width:60%;border-right:1px solid #111;font-size:9px">Declaration: this invoice shows the actual price of the goods.<br>Subject to Cuttack jurisdiction.<br><b>Goods once sold cannot be returned.</b></td>
<td class="sig" style="width:40%">For ${S.name}<div class="line"></div>Authorised Signatory</td></tr></table>
<div class="foot">ISD Name <b>${inv.rep}</b><span style="float:right">Delivered From ${S.counter} · Page 1 of 1</span></div>
</div>`;

// ---------------------------------------------------------------- C: hybrid, denser
const C = `<!doctype html><meta charset="utf-8"><style>
body{font:10.5px/1.4 Arial;margin:0;color:#111}
.wrap{padding:9mm}
.top{display:flex;border-bottom:2px solid #111;padding-bottom:5px;align-items:center}
.logo{width:58px;height:58px;border:1px dashed #b9c4ce;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:7px;color:#9aa7b2;margin-right:10px}
.shop{flex:1}
.shop h1{font-size:17px;margin:0}
.shop div{font-size:9px;color:#444}
.copy{font-size:8.5px;text-align:right;color:#444}
.band{text-align:center;font-weight:700;letter-spacing:.18em;padding:4px 0;border-bottom:1px solid #111}
table{width:100%;border-collapse:collapse}
.kv td{padding:2px 0;font-size:9.5px;width:50%}
.kv .k{color:#5c6b7a;font-size:8px;text-transform:uppercase;letter-spacing:.03em}
.party{border:1px solid #111;margin-top:5px}
.party td{padding:3px 5px;font-size:9.5px;border-bottom:1px solid #e3e8ed}
.party .k{color:#5c6b7a;font-size:8px;text-transform:uppercase;width:14%}
.items th{background:#111;color:#fff;font-size:8px;text-transform:uppercase;padding:4px 3px;text-align:left}
.items td{padding:4px 3px;font-size:9.5px;vertical-align:top;border-bottom:1px solid #d6dde4}
.items td.fill{height:88px}
.tot td{padding:4px 6px;font-size:10px;border-top:1px solid #111}
.grand td{background:#f2f5f8;font-weight:700;font-size:12px;padding:8px 6px;white-space:nowrap}
.pay td{padding:4px 6px;font-size:9.5px;vertical-align:top;border-top:1px solid #111}
.n{text-align:right}
.sig{text-align:right}
.line{border-bottom:1px solid #111;height:24px;margin:4px 0}
</style><div class="wrap">
<div class="top">
 <div class="logo">logo</div>
 <div class="shop"><h1>${S.name}</h1><div>${S.counter} · ${S.address}</div><div><b>GSTIN: ${S.gstin}</b> · <b>PAN: ${S.pan}</b></div></div>
 <div class="copy">TAX INVOICE<br>Original for Recipient</div>
</div>
<table class="kv" style="margin-top:5px"><tr>
 <td><span class="k">Invoice No</span> <b>${inv.invoice_no}</b> &nbsp; <span class="k">Date</span> ${inv.date}<br>
     <span class="k">Place of Supply</span> Odisha (${inv.place_of_supply}) &nbsp; <span class="k">State Code</span> ${S.state_code}</td>
 <td class="n"><span class="k">Note</span> ${mode} &nbsp; <span class="k">Terms</span> ${mode}<br><span class="k">Transport</span> By Road · Vehicle SELF</td>
</tr></table>
<table class="party"><tr>
 <td class="k">Billed to</td><td><b>${B.name}</b> · ${B.address} · ${B.phone}</td>
 <td class="k">Shipped to</td><td><b>${B.name}</b> · ${B.address}</td>
</tr></table>
<table class="items" style="margin-top:5px">
<tr><th style="width:4%">Sl</th><th style="width:31%">Description</th><th style="width:9%">HSN</th><th class="n" style="width:5%">Qty</th><th class="n" style="width:10%">Rate</th><th class="n" style="width:11%">Taxable</th><th class="n" style="width:5%">GST</th><th class="n" style="width:9%">CGST</th><th class="n" style="width:9%">SGST</th><th class="n" style="width:10%">Amount</th></tr>
${rows.map(l=>`<tr><td class="fill">${l.sl}</td><td class="fill">${l.description}<div style="font-size:8px;color:#5c6b7a">SR/IMEI ${l.serial||"—"}</div></td><td class="fill">${l.hsn}</td><td class="n fill">${l.qty}</td><td class="n fill">${l.rate}</td><td class="n fill">${l.taxable}</td><td class="n fill">${l.gst_pct}%</td><td class="n fill">${l.cgst}</td><td class="n fill">${l.sgst}</td><td class="n fill">${l.amount}</td></tr>`).join("")}
<tr><td colspan="5" style="font-size:9px">Amount: ${words}</td><td class="n">${T.taxable}</td><td></td><td class="n">${T.cgst}</td><td class="n">${T.sgst}</td><td class="n">${T.total}</td></tr>
<tr class="grand"><td colspan="8" class="n">Grand Total</td><td colspan="2" class="n" style="white-space:nowrap">₹ ${T.total}</td></tr>
</table>
<table class="pay"><tr>
 <td style="width:55%"><span style="font-size:8px;text-transform:uppercase;color:#5c6b7a">Payment</span><br>${P.map(p=>p.mode.toUpperCase()+" · "+p.amount).join("<br>")}<br><br><span style="font-size:8px;text-transform:uppercase;color:#5c6b7a">Bank</span><br>${S.bank}</td>
 <td class="sig" style="width:45%">For ${S.name}<div class="line"></div>Authorised Signatory<div style="font-size:8px;color:#5c6b7a;text-align:left;margin-top:6px">ISD: ${inv.rep} · Delivered from ${S.counter}</div></td>
</tr></table>
</div>`;

// ---------------------------------------------------------------- D: ledger, rules not boxes
const D = `<!doctype html><meta charset="utf-8"><style>
body{font:11px/1.5 Arial;margin:0;color:#0f1318}
.wrap{padding:12mm}
h1{font-size:22px;margin:0 0 2px;letter-spacing:-.01em}
.sub{font-size:9.5px;color:#555;letter-spacing:.02em}
.doc{display:flex;justify-content:space-between;align-items:baseline;border-top:3px solid #0f1318;border-bottom:1px solid #0f1318;padding:6px 0;margin:14px 0 10px}
.doc b{font-size:13px;letter-spacing:.22em}
table{width:100%;border-collapse:collapse}
.pair td{padding:2px 0;font-size:10px;vertical-align:top}
.pair .k{color:#666;font-size:8.5px;text-transform:uppercase;letter-spacing:.05em;width:22%}
.items{margin-top:14px}
.items th{font-size:8px;text-transform:uppercase;letter-spacing:.06em;color:#666;text-align:left;padding:0 4px 5px;border-bottom:1px solid #0f1318}
.items td{padding:7px 4px;font-size:10px;vertical-align:top;border-bottom:1px solid #e2e6ea;height:60px}
.sum td{padding:5px 4px;font-size:10px}
.sum .lbl{text-align:right;color:#666;font-size:9px;text-transform:uppercase;letter-spacing:.05em}
.sum .val{text-align:right;width:16%;font-variant-numeric:tabular-nums}
.total td{border-top:2px solid #0f1318;border-bottom:3px solid #0f1318;font-size:15px;font-weight:700;padding:8px 4px}
.words{margin-top:10px;font-size:9.5px;color:#333;border-left:3px solid #0f1318;padding-left:8px}
.foot{display:flex;justify-content:space-between;margin-top:26px;font-size:9px;color:#444}
.line{border-bottom:1px solid #0f1318;height:30px;width:170px;margin-bottom:3px}
.n{text-align:right}
</style><div class="wrap">
<h1>${S.name}</h1>
<div class="sub">${S.counter} · ${S.address}</div>
<div class="sub">GSTIN ${S.gstin} &nbsp;·&nbsp; PAN ${S.pan}</div>
<div class="doc"><b>TAX INVOICE</b><span class="sub">Original for Recipient</span></div>
<table class="pair"><tr>
<td><span class="k">Invoice</span><br><b>${inv.invoice_no}</b><br><span class="k">Date</span><br>${inv.date}</td>
<td><span class="k">Buyer</span><br><b>${B.name}</b><br>${B.address} · ${B.phone}</td>
<td><span class="k">Place of supply</span><br>Odisha (${inv.place_of_supply})<br><span class="k">State code</span> ${S.state_code}</td>
<td><span class="k">Payment</span><br>${mode}<br><span class="k">Copy</span> Original</td>
</tr></table>
<table class="items">
<tr><th style="width:4%">#</th><th style="width:38%">Description</th><th style="width:9%">HSN</th><th class="n" style="width:5%">Qty</th><th class="n" style="width:11%">Rate</th><th class="n" style="width:11%">Taxable</th><th class="n" style="width:6%">GST</th><th class="n" style="width:16%">Tax</th></tr>
${rows.map(l=>`<tr><td>${l.sl}</td><td><b>${l.description}</b><br><span style="color:#666;font-size:9px">SR/IMEI ${l.serial||"—"}</span></td><td>${l.hsn}</td><td class="n">${l.qty}</td><td class="n">${l.rate}</td><td class="n">${l.taxable}</td><td class="n">${l.gst_pct}%</td><td class="n">${l.cgst} + ${l.sgst}</td></tr>`).join("")}
</table>
<table class="sum">
<tr><td class="lbl">Taxable value</td><td class="val">${T.taxable}</td></tr>
<tr><td class="lbl">CGST</td><td class="val">${T.cgst}</td></tr>
<tr><td class="lbl">SGST</td><td class="val">${T.sgst}</td></tr>
<tr class="total"><td class="lbl" style="color:#0f1318">Total</td><td class="val">₹ ${T.total}</td></tr>
</table>
<div class="words">${words}</div>
<div class="foot">
 <div>${S.bank}<br>ISD ${inv.rep} · Delivered from ${S.counter}</div>
 <div style="text-align:right">For ${S.name}<div class="line"></div>Authorised Signatory</div>
</div>
</div>`;

const browser = await puppeteer.launch({ executablePath: process.env.PUPPETEER_EXECUTABLE_PATH,
  args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const page = await browser.newPage();
await page.setViewport({ width: 794, height: 1123 });
const out = {};
for (const [k, html] of Object.entries({ a: A, b: Bv, c: C, d: D })) {
  await page.setContent(html, { waitUntil: "load" });
  await page.emulateMediaType("print");
  await page.pdf({ path: `${OUT}/invoice-${k}.pdf`, format: "A4", printBackground: true });
  out[k] = `${OUT}/invoice-${k}.pdf`;
}
console.log(JSON.stringify({ invoice: inv.invoice_no, files: out }, null, 1));
await browser.close(); server.close();
