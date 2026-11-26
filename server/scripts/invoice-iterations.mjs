process.env.NODE_ENV = "test";
process.env.CASHKHATA_DB = "/scratch/work/it.db";
import { rmSync } from "node:fs";
try { rmSync("/scratch/work/it.db"); } catch {}
const { server } = await import("./src/server.js");
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");

const port = await new Promise((r) => server.listen(0, () => r(server.address().port)));
const base = `http://127.0.0.1:${port}`;
const post = async (p, b, t) => (await (await fetch(base + p, { method: "POST",
  headers: { "content-type": "application/json", ...(t ? { authorization: `Bearer ${t}`, "idempotency-key": "i1" } : {}) },
  body: JSON.stringify(b) })).json());
const get = async (p, t) => (await (await fetch(base + p, { headers: { authorization: `Bearer ${t}` } })).json());
const { token } = await post("/api/login", { phone: "9000030001" });
const q = await get("/api/queue", token);
const bill = await post("/api/invoices", { sale_request_id: q[0].ref, payments: [] }, token);
const inv = await get("/api/invoices/" + encodeURIComponent(bill.invoice_no), token);

const inr = (s) => {
  const [i, d] = String(s).split(".");
  const l3 = i.slice(-3), rest = i.slice(0, -3);
  return (rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," + l3 : l3) + (d ? "." + d : "");
};
const W = (() => {
  const n = Math.round(Number(inv.totals.total));
  const o = ["","One","Two","Three","Four","Five","Six","Seven","Eight","Nine","Ten","Eleven","Twelve","Thirteen","Fourteen","Fifteen","Sixteen","Seventeen","Eighteen","Nineteen"];
  const t = ["","","Twenty","Thirty","Forty","Fifty","Sixty","Seventy","Eighty","Ninety"];
  const two = x => x < 20 ? o[x] : t[Math.floor(x/10)] + (x%10 ? " " + o[x%10] : "");
  const three = x => x >= 100 ? o[Math.floor(x/100)] + " Hundred" + (x%100 ? " " + two(x%100) : "") : two(x);
  const cr = Math.floor(n/1e7), la = Math.floor((n%1e7)/1e5), th = Math.floor((n%1e5)/1e3), re = n%1000;
  const p = [];
  if (cr) p.push(three(cr) + " Crore");
  if (la) p.push(three(la) + " Lakh");
  if (th) p.push(three(th) + " Thousand");
  if (re) p.push(three(re));
  return p.join(" ") + " Rupees Only";
})();

const S = inv.seller, B = inv.buyer, T = inv.totals, P = inv.payments || [];
const MODE = P.map(p => p.mode.toUpperCase()).join(", ") || "CASH";
const L = inv.lines;

// one body, four stylesheets: the layout is settled, the craft is what changes
const body = () => `
<div class="sheet">
  <div class="top">
    <div class="logo">logo</div>
    <div class="shop">
      <div class="name">${S.name}</div>
      <div class="meta1">${S.counter}</div>
      <div class="meta1">${S.address}</div>
      <div class="meta1"><b>GSTIN</b> ${S.gstin} &nbsp;&nbsp; <b>PAN</b> ${S.pan}</div>
    </div>
    <div class="copy"><b>TAX INVOICE</b><span>Original for Recipient</span></div>
  </div>

  <div class="bar">
    <div><span class="k">Invoice No</span> <b>${inv.invoice_no}</b></div>
    <div><span class="k">Date</span> ${inv.date}</div>
    <div><span class="k">Place of Supply</span> Odisha (${inv.place_of_supply})</div>
    <div class="r"><span class="k">State Code</span> ${S.state_code}</div>
  </div>

  <div class="buyer">
    <div><span class="k">Billed to</span> <b>${B.name}</b> · ${B.address} · ${B.phone}</div>
    <div class="r"><span class="k">Payment</span> ${MODE}</div>
  </div>

  <table class="items">
    <thead><tr>
      <th class="c-sl">Sl</th><th class="c-desc">Description</th><th class="c-hsn">HSN</th>
      <th class="n c-qty">Qty</th><th class="n c-rate">Rate</th><th class="n c-tax">Taxable</th>
      <th class="n c-gst">GST</th><th class="n c-cg">CGST</th><th class="n c-sg">SGST</th><th class="n c-amt">Amount</th>
    </tr></thead>
    <tbody>
      ${L.map(l => `<tr>
        <td>${l.sl}</td>
        <td>${l.description}<div class="sr">SR/IMEI ${l.serial || "—"}</div></td>
        <td>${l.hsn}</td>
        <td class="n">${l.qty}</td><td class="n">${l.rate}</td><td class="n">${l.taxable}</td>
        <td class="n">${l.gst_pct}%</td><td class="n">${l.cgst}</td><td class="n">${l.sgst}</td>
        <td class="n">${l.amount}</td></tr>`).join("")}
    </tbody>
  </table>

  <div class="sum">
    <div class="words"><span class="k">In words</span> ${W}</div>
    <table class="tot">
      <tr><td class="k">Taxable</td><td class="n">${T.taxable}</td></tr>
      <tr><td class="k">CGST</td><td class="n">${T.cgst}</td></tr>
      <tr><td class="k">SGST</td><td class="n">${T.sgst}</td></tr>
      <tr class="grand"><td class="k">Total</td><td class="n">₹ ${T.total}</td></tr>
    </table>
  </div>

  <div class="foot">
    <div class="bank">
      <div class="k">Bank</div>
      <div>${S.bank}</div>
      <div class="k" style="margin-top:8px">Payment</div>
      <div>${P.map(p => p.mode.toUpperCase() + " · " + p.amount).join("<br>") || MODE}</div>
    </div>
    <div class="sign">
      <div>For ${S.name}</div>
      <div class="line"></div>
      <div>Authorised Signatory</div>
    </div>
  </div>

  <div class="strip">
    <span><span class="k">ISD</span> ${inv.rep}</span>
    <span><span class="k">Delivered from</span> ${S.counter}</span>
    <span class="r"><span class="k">Page</span> 1 of 1</span>
  </div>
</div>`;

// v1: the merge, done plainly
const V1 = `<!doctype html><meta charset="utf-8"><style>
body{font:11px/1.45 Arial;margin:0;color:#111}
.sheet{padding:12mm}
.top{display:flex;gap:10px;border-bottom:1px solid #111;padding-bottom:8px}
.logo{width:60px;height:60px;border:1px dashed #bbb;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:8px;color:#aaa;flex:none}
.shop{flex:1}
.name{font-size:18px;font-weight:700}
.meta1{font-size:9.5px;color:#444}
.copy{text-align:right;font-size:9.5px;flex:none}
.copy span{display:block;color:#555}
.bar{display:flex;gap:14px;font-size:10px;padding:6px 0;border-bottom:1px solid #ddd;flex-wrap:wrap}
.buyer{display:flex;font-size:10px;padding:6px 0;border-bottom:1px solid #ddd}
.r{margin-left:auto}
.k{color:#666;font-size:8.5px;text-transform:uppercase}
table{width:100%;border-collapse:collapse}
.items th{background:#eee;font-size:8px;text-transform:uppercase;text-align:left;padding:4px}
.items td{padding:5px 4px;font-size:9.5px;border-bottom:1px solid #ddd;vertical-align:top}
.items tbody tr:first-child td{height:80px}
.sr{font-size:8px;color:#666}
.n{text-align:right}
.sum{display:flex;margin-top:8px}
.words{flex:1;font-size:9.5px;color:#333}
.tot{width:34%}
.tot td{font-size:10px;padding:3px 4px}
.grand td{border-top:1px solid #111;font-weight:700;font-size:11.5px}
.foot{display:flex;margin-top:14px;font-size:9px}
.bank{flex:1}
.sign{text-align:right}
.line{border-bottom:1px solid #111;height:26px;width:150px;margin:5px 0}
.strip{display:flex;gap:14px;border-top:1px solid #ddd;margin-top:12px;padding-top:5px;font-size:9px}
.c-sl{width:4%}.c-desc{width:30%}.c-hsn{width:9%}.c-qty{width:5%}.c-rate{width:10%}.c-tax{width:11%}.c-gst{width:5%}.c-cg{width:9%}.c-sg{width:9%}.c-amt{width:11%}
</style>${body()}`;

// v2: vertical rhythm, ruled table instead of grey fill, totals aligned to the amount column
const V2 = V1
  .replace('.items th{background:#eee;font-size:8px;text-transform:uppercase;text-align:left;padding:4px}',
           '.items th{font-size:8px;text-transform:uppercase;letter-spacing:.05em;text-align:left;padding:0 4px 5px;border-bottom:1px solid #111;color:#555}')
  .replace('.items td{padding:5px 4px;font-size:9.5px;border-bottom:1px solid #ddd;vertical-align:top}',
           '.items td{padding:7px 4px;font-size:9.5px;border-bottom:1px solid #e4e8ec;vertical-align:top}')
  .replace('.items tbody tr:first-child td{height:80px}','.items tbody tr:first-child td{height:66px}')
  .replace('.tot{width:34%}','.tot{width:32%;margin-left:auto}')
  .replace('.grand td{border-top:1px solid #111;font-weight:700;font-size:11.5px}',
           '.grand td{border-top:1px solid #111;border-bottom:2px solid #111;font-weight:700;font-size:12px;padding:6px 4px}')
  .replace('.bar{display:flex;gap:14px;font-size:10px;padding:6px 0;border-bottom:1px solid #ddd;flex-wrap:wrap}',
           '.bar{display:flex;gap:18px;font-size:10px;padding:8px 0;border-bottom:1px solid #ddd;flex-wrap:wrap}');

// v3: hierarchy - bigger name, small caps labels, total is the loudest thing, signature anchored
const V3 = V2
  .replace('.name{font-size:18px;font-weight:700}','.name{font-size:21px;font-weight:700;letter-spacing:-.01em}')
  .replace('.k{color:#666;font-size:8.5px;text-transform:uppercase}',
           '.k{color:#7a8896;font-size:8px;text-transform:uppercase;letter-spacing:.08em}')
  .replace('.grand td{border-top:1px solid #111;border-bottom:2px solid #111;font-weight:700;font-size:12px;padding:6px 4px}',
           '.grand td{border-top:1px solid #111;border-bottom:2px solid #111;font-weight:700;font-size:15px;padding:8px 4px}')
  .replace('.words{flex:1;font-size:9.5px;color:#333}',
           '.words{flex:1;font-size:9.5px;color:#333;border-left:3px solid #111;padding-left:9px;align-self:flex-start}')
  .replace('.foot{display:flex;margin-top:14px;font-size:9px}','.foot{display:flex;margin-top:26px;font-size:9px}')
  .replace('.top{display:flex;gap:10px;border-bottom:1px solid #111;padding-bottom:8px}',
           '.top{display:flex;gap:12px;border-bottom:2px solid #111;padding-bottom:10px}');

// v4: print polish - lighter greys that survive a laser, no heavy fills, 0.5pt rules
const V4 = V3
  .replace('.items td{padding:7px 4px;font-size:9.5px;border-bottom:1px solid #e4e8ec;vertical-align:top}',
           '.items td{padding:7px 4px;font-size:9.5px;border-bottom:.5pt solid #d8dee5;vertical-align:top}')
  .replace('.bar{display:flex;gap:18px;font-size:10px;padding:8px 0;border-bottom:1px solid #ddd;flex-wrap:wrap}',
           '.bar{display:flex;gap:18px;font-size:10px;padding:8px 0;border-bottom:.5pt solid #d8dee5;flex-wrap:wrap}')
  .replace('.buyer{display:flex;font-size:10px;padding:6px 0;border-bottom:1px solid #ddd}',
           '.buyer{display:flex;font-size:10px;padding:7px 0;border-bottom:.5pt solid #d8dee5}')
  .replace('.strip{display:flex;gap:14px;border-top:1px solid #ddd;margin-top:12px;padding-top:5px;font-size:9px}',
           '.strip{display:flex;gap:14px;border-top:.5pt solid #d8dee5;margin-top:12px;padding-top:6px;font-size:8.5px;color:#555}')
  .replace('.meta1{font-size:9.5px;color:#444}','.meta1{font-size:9px;color:#5c6b7a;line-height:1.5}');

const browser = await puppeteer.launch({ executablePath: process.env.PUPPETEER_EXECUTABLE_PATH,
  args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const page = await browser.newPage();
await page.setViewport({ width: 794, height: 1123 });
for (const [k, html] of Object.entries({ 1: V1, 2: V2, 3: V3, 4: V4 })) {
  await page.setContent(html, { waitUntil: "load" });
  await page.emulateMediaType("print");
  await page.pdf({ path: `/scratch/work/iter-${k}.pdf`, format: "A4", printBackground: true });
}
console.log(JSON.stringify({ invoice: inv.invoice_no, built: 4 }));
await browser.close(); server.close();
