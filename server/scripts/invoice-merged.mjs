process.env.NODE_ENV = "test";
process.env.CASHKHATA_DB = "/scratch/work/mg.db";
import { rmSync } from "node:fs";
try { rmSync("/scratch/work/mg.db"); } catch {}
const { server } = await import("./src/server.js");
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");

const port = await new Promise((r) => server.listen(0, () => r(server.address().port)));
const base = `http://127.0.0.1:${port}`;
const post = async (p, b, t) => (await (await fetch(base + p, { method: "POST",
  headers: { "content-type": "application/json", ...(t ? { authorization: `Bearer ${t}`, "idempotency-key": "mg1" } : {}) },
  body: JSON.stringify(b) })).json());
const get = async (p, t) => (await (await fetch(base + p, { headers: { authorization: `Bearer ${t}` } })).json());

const { token } = await post("/api/login", { phone: "9000030001" });
const q = await get("/api/queue", token);
// a bill with a real discount and a split payment, so the merge has something to show
const target = q.find((x) => Number(x.paid) === 0) || q[0];
const bill = await post("/api/invoices", {
  sale_request_id: target.ref,
  discount_bp: 300,
  payments: [{ mode: "cash", amount_paise: 1000000 }, { mode: "upi", amount_paise: 698932 }],
}, token);
if (!bill.invoice_no) { console.error(JSON.stringify(bill)); process.exit(1); }
const inv = await get("/api/invoices/" + encodeURIComponent(bill.invoice_no), token);

const nf = (s) => { const [i, d] = String(s).split("."); const l3 = i.slice(-3), r = i.slice(0, -3);
  return (r ? r.replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," + l3 : l3) + (d ? "." + d : ""); };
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

const S = inv.seller, B = inv.buyer, T = inv.totals, P = inv.payments || [], L = inv.lines;
const disc = L.reduce((a, l) => a + Number(l.discount || 0), 0);
const discPct = L[0] && L[0].discount_pct ? L[0].discount_pct : "";
const paidLine = P.map(p => p.mode.toUpperCase() + " " + nf(p.amount)).join(", ");

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; }
  body { margin:0; font-family: Helvetica, Arial, sans-serif; color:#16202a; -webkit-font-smoothing: antialiased; }
  .page { width:210mm; min-height:297mm; padding:13mm 13mm 10mm; position:relative; }
  .accent { position:absolute; left:0; right:0; top:0; height:3.2mm; background:#17395C; }
  h1 { font-size:19px; letter-spacing:-.2px; margin:0; font-weight:700; color:#0f1a24; }
  .muted { color:#6b7a89; }
  .lbl { font-size:7.4px; letter-spacing:.9px; text-transform:uppercase; color:#7b8a99; }
  .rule { border:0; border-top:.6px solid #d3dae1; margin:0; }

  /* header */
  .head { display:flex; gap:14px; align-items:flex-start; padding-top:5mm; }
  .logo { width:52px; height:52px; border:1px solid #d3dae1; border-radius:50%; flex:none;
          display:flex; align-items:center; justify-content:center; font-size:7px; color:#9fadb9; letter-spacing:.5px; }
  .ident { flex:1; }
  .ident .addr { font-size:8.6px; line-height:1.55; color:#485663; margin-top:3px; }
  .ident .ids { font-size:8.6px; margin-top:4px; color:#16202a; }
  .ident .ids b { color:#0f1a24; }
  .doc { text-align:right; }
  .doc .t { font-size:15px; font-weight:700; letter-spacing:2.4px; color:#17395C; }
  .doc .c { font-size:7.6px; letter-spacing:.7px; text-transform:uppercase; color:#7b8a99; margin-top:3px; }

  /* meta strip */
  .meta { display:flex; margin-top:6mm; border-top:.6px solid #d3dae1; border-bottom:.6px solid #d3dae1; }
  .meta > div { flex:1; padding:7px 10px 7px 0; border-right:.6px solid #e6ebef; }
  .meta > div:last-child { border-right:0; padding-right:0; }
  .meta .v { font-size:9.4px; font-weight:600; margin-top:2px; color:#0f1a24; }

  /* parties */
  .parties { display:flex; margin-top:5mm; }
  .party { flex:1; padding-right:12px; }
  .party + .party { border-left:.6px solid #e6ebef; padding-left:12px; }
  .party .pname { font-size:9.6px; font-weight:700; margin-top:2px; color:#0f1a24; }
  .party .l { font-size:8.4px; line-height:1.5; color:#485663; margin-top:2px; }

  /* items */
  table { width:100%; border-collapse:collapse; }
  .items { margin-top:6mm; }
  .items th { font-size:7.2px; letter-spacing:.7px; text-transform:uppercase; color:#5d6b78;
              font-weight:600; text-align:left; padding:6px 5px; border-top:.9px solid #17395C;
              border-bottom:.6px solid #d3dae1; background:#f7f9fb; }
  .items td { font-size:9px; padding:8px 5px; border-bottom:.6px solid #e6ebef; vertical-align:top; }
  .items .sub { font-size:7.6px; color:#7b8a99; margin-top:2px; letter-spacing:.3px; }
  .n { text-align:right; font-variant-numeric:tabular-nums; }
  .c { text-align:center; }
  .items tbody tr td { height:38px; }

  /* summary */
  .sum { display:flex; margin-top:5mm; gap:14px; align-items:flex-start; }
  .words { flex:1; border-left:2.4px solid #17395C; padding:2px 0 2px 10px; }
  .words .w { font-size:9px; font-weight:600; margin-top:2px; }
  .words .p { font-size:8.2px; color:#485663; margin-top:5px; }
  .totals { width:62mm; }
  .totals td { font-size:9px; padding:4px 0; }
  .totals .k { color:#5d6b78; }
  .totals .v { text-align:right; font-variant-numeric:tabular-nums; }
  .totals .grand td { border-top:.9px solid #17395C; font-size:11.4px; font-weight:700;
                      padding-top:7px; color:#0f1a24; }
  .totals .neg { color:#8a3b28; }

  /* footer */
  .foot { display:flex; margin-top:8mm; gap:16px; }
  .foot .col { flex:1; }
  .foot .bank { font-size:8.2px; line-height:1.55; color:#485663; margin-top:3px; }
  .foot .decl { font-size:7.8px; line-height:1.6; color:#5d6b78; }
  .foot .decl b { color:#16202a; }
  .cust { margin-top:9mm; font-size:7.4px; color:#7b8a99; }
  .custline { border-top:.6px solid #9aa7b2; margin:14px 0 3px; width:70%; }
  .sign { width:52mm; text-align:center; }
  .sign .for { font-size:8.6px; font-weight:600; }
  .sign .space { height:20mm; }
  .sign .line { border-top:.6px solid #16202a; padding-top:4px; font-size:7.8px; color:#5d6b78; }

  .strip { position:absolute; left:13mm; right:13mm; bottom:9mm; display:flex; gap:18px;
           border-top:.6px solid #d3dae1; padding-top:5px; font-size:7.6px; color:#6b7a89; }
  .strip .v { color:#16202a; font-weight:600; }
  .strip .r { margin-left:auto; }
</style></head><body><div class="page">
  <div class="accent"></div>

  <div class="head">
    <div class="logo">LOGO</div>
    <div class="ident">
      <h1>${S.name}</h1>
      <div class="addr">${S.counter}<br>${S.address}, Odisha · Ph 7684075141 · mania123456@gmail.com</div>
      <div class="ids"><b>GSTIN</b> ${S.gstin} &nbsp;&nbsp; <b>PAN</b> ${S.pan}</div>
    </div>
    <div class="doc">
      <div class="t">TAX INVOICE</div>
      <div class="c">Original for Recipient</div>
    </div>
  </div>

  <div class="meta">
    <div><div class="lbl">Invoice No</div><div class="v">${inv.invoice_no}</div></div>
    <div><div class="lbl">Date</div><div class="v">${inv.date}</div></div>
    <div><div class="lbl">Del. Note</div><div class="v">${target.ref}</div></div>
    <div><div class="lbl">Pay Mode</div><div class="v">${P.map(p => p.mode.toUpperCase()).join(", ") || "CASH"}</div></div>
    <div><div class="lbl">Place of Supply</div><div class="v">Odisha (${inv.place_of_supply})</div></div>
  </div>

  <div class="parties">
    <div class="party">
      <div class="lbl">Billed to</div>
      <div class="pname">${B.name}</div>
      <div class="l">${B.address}<br>${B.phone}<br>GSTIN: Un-Registered</div>
    </div>
    <div class="party">
      <div class="lbl">Shipped to</div>
      <div class="pname">${B.name}</div>
      <div class="l">${B.address}<br>${B.phone}</div>
    </div>
    <div class="party">
      <div class="lbl">Transport</div>
      <div class="l">By Road · Vehicle SELF<br>Delivered from ${S.counter}<br>State Code ${S.state_code}</div>
    </div>
  </div>

  <table class="items">
    <thead><tr>
      <th style="width:5%">Sl</th>
      <th style="width:33%">Description</th>
      <th style="width:9%">HSN/SAC</th>
      <th class="n" style="width:6%">Qty</th>
      <th class="n" style="width:10%">Rate</th>
      <th class="n" style="width:11%">Taxable</th>
      <th class="n" style="width:5%">GST</th>
      <th class="n" style="width:7%">CGST</th>
      <th class="n" style="width:7%">SGST</th>
      <th class="n" style="width:7%">Amount</th>
    </tr></thead>
    <tbody>
      ${L.map(l => `<tr>
        <td>${l.sl}</td>
        <td>${l.description}<div class="sub">SR/IMEI ${l.serial || "—"}${discPct ? " · " + discPct + "% off" : ""}</div></td>
        <td>${l.hsn}</td>
        <td class="n">${l.qty}</td>
        <td class="n">${nf(l.rate)}</td>
        <td class="n">${nf(l.taxable)}</td>
        <td class="n">${l.gst_pct}%</td>
        <td class="n">${nf(l.cgst)}</td>
        <td class="n">${nf(l.sgst)}</td>
        <td class="n"><b>${nf(l.amount)}</b></td>
      </tr>`).join("")}
    </tbody>
  </table>

  <div class="sum">
    <div class="words">
      <div class="lbl">Amount in words</div>
      <div class="w">${W}</div>
      ${disc > 0 ? `<div class="p"><span class="lbl">Discount given</span> ₹ ${nf(disc.toFixed(2))}${discPct ? " (" + discPct + "% off)" : ""}</div>` : ""}
      <div class="p"><span class="lbl">Paid</span> ₹ ${nf(T.total)} &nbsp;(${paidLine})</div>
    </div>
    <table class="totals">
      <tr><td class="k">Taxable Value</td><td class="v">${nf(T.taxable)}</td></tr>
      <tr><td class="k">CGST</td><td class="v">${nf(T.cgst)}</td></tr>
      <tr><td class="k">SGST</td><td class="v">${nf(T.sgst)}</td></tr>
      ${Number(T.round_off) !== 0 ? `<tr><td class="k">Round Off</td><td class="v">${nf(T.round_off)}</td></tr>` : ""}
      <tr class="grand"><td>Grand Total</td><td class="v">₹ ${nf(T.total)}</td></tr>
    </table>
  </div>

  <div class="foot">
    <div class="col">
      <div class="lbl">Bank Details</div>
      <div class="bank">${String(S.bank).split("·").map(x => x.trim()).filter(Boolean).join("<br>")}<br>E &amp; O.E.</div>
    </div>
    <div class="col">
      <div class="lbl">Declaration</div>
      <div class="decl">This invoice shows the actual price of the goods.<br>
      Subject to Cuttack jurisdiction.<br><b>Goods once sold cannot be returned.</b></div>
      <div class="cust">Received the above materials in good condition
        <div class="custline"></div>Customer's Signature</div>
    </div>
    <div class="sign">
      <div class="for">For ${S.name}</div>
      <div class="space"></div>
      <div class="line">Authorised Signatory</div>
    </div>
  </div>

  <div class="strip">
    <span><span class="lbl">ISD</span> <span class="v">${inv.rep}</span></span>
    <span><span class="lbl">Service</span> <span class="v">1800-40-7267864</span></span>
    <span class="r"><span class="lbl">Page</span> <span class="v">1 of 1</span></span>
  </div>
</div></body></html>`;

const browser = await puppeteer.launch({ executablePath: process.env.PUPPETEER_EXECUTABLE_PATH,
  args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const page = await browser.newPage();
await page.setViewport({ width: 794, height: 1123 });
await page.setContent(html, { waitUntil: "load" });
await page.emulateMediaType("print");
await page.pdf({ path: "/scratch/work/cashkhata-invoice-merged.pdf", format: "A4", printBackground: true });
console.log(JSON.stringify({ invoice: inv.invoice_no, total: T.total, discount: disc, paid: paidLine }));
await browser.close(); server.close();
