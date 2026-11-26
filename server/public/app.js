// cashkhata console. Vanilla, no build step. One state object, one render.
const BUILD = "0.9.2 · 2026-11-26T19:10Z";
const app = document.getElementById("app");
const state = { token: localStorage.getItem("ck_token"), view: "home", ref: null, payments: [], invoice: null, error: "", loading: false };
const token = () => state.token;

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/** Indian grouping: 592506.46 -> 5,92,506.46 */
function money(s) {
  const [i, d] = String(s).split(".");
  const l3 = i.slice(-3), rest = i.slice(0, -3);
  return "₹" + (rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," + l3 : l3) + (d ? "." + d : "");
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { "content-type": "application/json", ...(token() ? { authorization: `Bearer ${token()}` } : {}), ...(opts.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return body;
}

function shell(user, inner) {
  const initials = user ? user.name.split(" ").map((w) => w[0]).slice(0, 2).join("") : "";
  app.innerHTML = `
    <div class="bar">
      <div class="mark">c</div><div class="brand">cashkhata</div>
      ${user ? `<div class="who"><span>${esc(user.name)}</span><div class="avatar" id="out">${esc(initials)}</div></div>` : ""}
    </div>
    <main>${inner}</main>
    <footer>build ${BUILD}</footer>`;
  const out = document.getElementById("out");
  if (out) out.onclick = async () => { await api("/api/logout", { method: "POST" }).catch(() => {}); localStorage.clear(); state.token = null; state.view = "home"; render(); };
}

/* ---------------------------------------------------------------- login */
const DEMO = [
  ["9000000001", "Owner", "owner"], ["9000000002", "Manager", "manager"],
  ["9000030001", "Outlet manager", "outlet_manager"], ["9000000004", "Duty manager", "duty_manager"],
  ["9000000005", "Stock auditor", "stock_auditor"], ["9000000006", "Data entry", "data_entry"],
  ["9000000102", "Brand rep", "brand_rep"],
];

function renderLogin(msg) {
  shell(null, `
    <div class="login">
      <h1>Sign in</h1>
      <p class="sub">Your role decides where you land.</p>
      <div style="margin-top:22px">
        <label for="phone">Phone number</label>
        <input id="phone" inputmode="numeric" autocomplete="tel" placeholder="9000030001">
      </div>
      <button class="btn btn-primary" id="go" style="margin-top:12px">Continue</button>
      ${msg ? `<div class="err">${esc(msg)}</div>` : ""}
      <h2>Demo accounts</h2>
      <div class="demo">
        ${DEMO.map(([p, r]) => `<button data-phone="${p}"><span class="role">${r}</span><span class="phone">${p}</span></button>`).join("")}
      </div>
      <p class="sub" style="margin-top:20px;font-size:12px">No password in this build — the PIN arrives with real authentication.</p>
    </div>`);
  const submit = async (phone) => {
    try {
      const out = await api("/api/login", { method: "POST", body: JSON.stringify({ phone }) });
      state.token = out.token; localStorage.setItem("ck_token", out.token);
      history.pushState({}, "", out.home); state.view = "home"; render();
    } catch (e) { renderLogin(e.message); }
  };
  document.getElementById("go").onclick = () => submit(document.getElementById("phone").value);
  document.querySelectorAll("[data-phone]").forEach((b) => (b.onclick = () => submit(b.dataset.phone)));
}

/* ---------------------------------------------------------------- queue */
function queueCard(r) {
  return `<div class="q" data-ref="${esc(r.ref)}">
    <div class="q-top">
      <div class="q-name">${esc(r.customer)}</div>
      <div class="q-amt num">${money(r.price_quoted)}</div>
      <div class="q-chev">›</div>
    </div>
    <div class="q-prod">${esc(r.product)}</div>
    <div class="q-meta">
      <span class="pill accent">${esc(r.outlet)}</span>
      <span class="pill">${esc(r.ref)}</span>
      <span class="pill">${esc(r.rep)}</span>
      ${Number(r.paid) > 0 ? `<span class="pill ok">paid ${money(r.paid)}</span>` : ""}
    </div>
  </div>`;
}

async function renderQueue(me) {
  shell(me, `<h1>The queue <span class="pill accent">${esc(me.role.replace(/_/g, " "))}</span></h1>
    <p class="sub">Oldest first. Tap an entry to bill it.</p>
    <div style="margin-top:18px" id="list"><div class="skel"></div><div class="skel"></div></div>`);
  let rows = [];
  try { rows = await api("/api/queue"); } catch (e) { document.getElementById("list").innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
  const list = document.getElementById("list");
  if (!list) return;
  list.innerHTML = rows.length
    ? rows.map(queueCard).join("")
    : `<div class="empty"><div class="t">Nothing waiting</div>No pending captures at this outlet.</div>`;
  document.querySelectorAll("[data-ref]").forEach((el) => {
    el.onclick = () => {
      state.ref = rows.find((x) => x.ref === el.dataset.ref);
      state.payments = []; state.error = ""; state.view = "bill"; render();
    };
  });
}

/* ---------------------------------------------------------------- bill */
function renderBill(me) {
  const r = state.ref;
  const already = Math.round(Number(r.paid || 0) * 100);
  const taken = state.payments.reduce((a, p) => a + p.amount_paise, 0);
  const due = Math.round(Number(r.price_quoted) * 100) - already - taken;
  shell(me, `
    <h1>Bill this sale</h1>
    <p class="sub">Confirm with the customer before taking money.</p>

    <div class="card pad" style="margin-top:18px">
      <div class="eyebrow">Customer</div>
      <div style="font-size:17px;font-weight:650;margin-top:4px">${esc(r.customer)}</div>
      <div class="sub" style="margin-top:1px">${esc(r.phone)}</div>
      <div style="border-top:1px solid var(--line-2);margin:14px 0 0;padding-top:12px">
        <div class="row"><span class="k">Item</span><span class="v" style="text-align:right;max-width:62%">${esc(r.product)}</span></div>
        <div class="row"><span class="k">Quoted</span><span class="v num">${money(r.price_quoted)}</span></div>
        ${already > 0 ? `<div class="row"><span class="k">Paid at capture</span><span class="v num">${money((already / 100).toFixed(2))}</span></div>` : ""}
        ${state.payments.map((p) => `<div class="row"><span class="k">${esc(p.mode.toUpperCase())}</span><span class="v num">${money((p.amount_paise / 100).toFixed(2))}</span></div>`).join("")}
      </div>
      <div class="due">
        <span class="k" style="font-size:13.5px;color:var(--mute);font-weight:500">Due now</span>
        <span class="amt num">${money((due / 100).toFixed(2))}</span>
      </div>
    </div>

    ${due > 0 ? `<div class="paygrid">
      <button class="btn btn-primary" id="cash">Cash</button>
      <button class="btn btn-ghost" id="upi">UPI</button>
      <button class="btn btn-ghost" id="card">Card</button>
      <button class="btn btn-ghost" id="credit">Credit</button>
    </div>` : ""}

    ${state.error ? `<div class="err">${esc(state.error)}</div>` : ""}

    <div class="sticky">
      ${due === 0 ? `<button class="btn btn-primary" id="issue">Issue invoice</button>` : `<button class="btn btn-ghost" disabled>Take ${money((due / 100).toFixed(2))} to continue</button>`}
      <button class="btn btn-quiet" id="back">Back to queue</button>
    </div>`);

  const take = (mode) => () => { state.payments.push({ mode, amount_paise: due }); state.error = ""; render(); };
  ["cash", "upi", "card", "credit"].forEach((m) => { const b = document.getElementById(m); if (b) b.onclick = take(m); });
  document.getElementById("back").onclick = () => { state.view = "home"; state.payments = []; state.error = ""; render(); };
  const issue = document.getElementById("issue");
  if (issue) issue.onclick = async () => {
    issue.disabled = true;
    try {
      const out = await api("/api/invoices", {
        method: "POST",
        headers: { "idempotency-key": `bill-${r.ref}-${Date.now()}` },
        body: JSON.stringify({ sale_request_id: r.ref, payments: state.payments }),
      });
      state.invoice = out.invoice_no; state.view = "invoice"; state.payments = []; render();
    } catch (e) { state.error = e.message; render(); }
  };
}

/* ---------------------------------------------------------------- owner */
async function renderOwner(me) {
  shell(me, `<h1>${me.role === "owner" ? "The chain" : "Your outlets"} <span class="pill accent">${esc(me.role)}</span></h1>
    <p class="sub">Invoiced sales for the day.</p><div id="body"><div class="skel"></div></div>`);
  let d;
  try { d = await api("/api/dashboard"); } catch (e) { const b = document.getElementById("body"); if (b) b.innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
  const b = document.getElementById("body");
  if (!b) return;
  b.innerHTML = `
    <div class="stats" style="margin-top:18px">
      <div class="stat"><div class="k">Invoices</div><div class="v num">${d.invoices}</div></div>
      <div class="stat"><div class="k">Gross</div><div class="v num sm">${money(d.gross)}</div></div>
      <div class="stat"><div class="k">Taxable</div><div class="v num sm">${money(d.taxable)}</div></div>
      <div class="stat"><div class="k">Cash held</div><div class="v warn sm">${money(d.cash_holding)}</div></div>
    </div>
    <h2>Exceptions</h2>
    <div class="card pad">
      <div class="row"><span class="k">Queue entries pending</span><span class="v num">${d.queue_pending}</span></div>
      <div class="row ${d.delivered_unbilled ? "warn" : ""}"><span class="k">Delivered, not yet invoiced</span><span class="v num">${d.delivered_unbilled}</span></div>
    </div>`;
}

/* ---------------------------------------------------------------- invoice */
const GRID = `<svg class="grid" viewBox="0 0 595 842" xmlns="http://www.w3.org/2000/svg" shape-rendering="geometricPrecision">
  <g fill="none" stroke="#000" stroke-width="0.8" stroke-linecap="butt">
    <path d="M20 40H575.2 M20 127H575.2 M20 203H575.2 M20 223H575.2 M20 566H575.2 M20 740H575.2"/>
    <path d="M297.5 40H575.2 M297.5 165H575.2"/>
    <path d="M297.5 40V203 M436.2 40V203"/>
    <path d="M50 203V566 M250 203V566 M300 203V566 M360 203V566 M430 203V566 M480 203V566"/>
    <path d="M480 566V698"/>
    <path d="M480 584H575.2 M480 602H575.2 M480 620H575.2 M480 638H575.2 M480 656H575.2 M480 674H575.2"/>
    <rect x="20" y="20" width="555" height="800"/>
  </g>
</svg>`;

const rule = (x, y, w) => `<div class="ln" style="left:${x}pt;top:${y}pt;width:${w}pt"></div>`;
const vrule = (x, y, h) => `<div class="ln v" style="left:${x}pt;top:${y}pt;height:${h}pt"></div>`;
const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
function dateLong(iso) {
  const d = new Date(iso + "T00:00:00");
  if (isNaN(d)) return iso || "";
  return `${String(d.getDate()).padStart(2, "0")}-${MON[d.getMonth()]}-${d.getFullYear()}`;
}

function amountInWords(paise) {
  const n = Math.round(paise / 100);
  const o = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const t = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const two = (x) => (x < 20 ? o[x] : t[Math.floor(x / 10)] + (x % 10 ? " " + o[x % 10] : ""));
  const three = (x) => (x >= 100 ? o[Math.floor(x / 100)] + " Hundred" + (x % 100 ? " " + two(x % 100) : "") : two(x));
  if (n === 0) return "Zero Rupees Only";
  const p = [];
  const cr = Math.floor(n / 10000000), la = Math.floor((n % 10000000) / 100000), th = Math.floor((n % 100000) / 1000), re = n % 1000;
  if (cr) p.push(three(cr) + " Crore");
  if (la) p.push(three(la) + " Lakh");
  if (th) p.push(three(th) + " Thousand");
  if (re) p.push(three(re));
  return p.join(" ") + " Rupees Only";
}

async function renderInvoice(me) {
  const inv = await api("/api/invoices/" + encodeURIComponent(state.invoice));
  const sl = inv.seller || {}, by = inv.buyer || {}, T = inv.totals, P = inv.payments || [], L = inv.lines;
  const modes = P.map((p) => p.mode.toUpperCase()).join(", ") || "CASH";
  const rnd = Number(T.round_off || 0);
  const disc = L.reduce((a, l) => a + Number(l.discount || 0), 0);
  const gross = L.reduce((a, l) => a + Number(l.qty) * Number(l.rate), 0);
  shell(me, `
    <div class="no-print">
      <h1>Invoice issued</h1>
      <p class="sub">${esc(inv.invoice_no)} · hand this to the customer.</p>
      <div class="card pad" style="margin-top:16px">
        <div class="eyebrow">Issued to</div>
        <div style="font-size:16px;font-weight:650;margin-top:4px">${esc(by.name || "")}</div>
        <div class="sub" style="margin-top:1px">${esc(by.phone || "")}</div>
        <div style="border-top:1px solid var(--line-2);margin:12px 0 0;padding-top:10px">
          <div class="row"><span class="k">Item</span><span class="v" style="text-align:right;max-width:62%">${esc(L[0] ? L[0].description : "")}</span></div>
          <div class="row"><span class="k">Invoice</span><span class="v num">${esc(inv.invoice_no)}</span></div>
          <div class="row big"><span class="k">Total</span><span class="v num">${money(T.total)}</span></div>
        </div>
      </div>
      <div style="margin-top:14px"><button class="btn btn-primary" id="print">Print / Save as PDF</button>
      <button class="btn btn-quiet" id="again">Back to queue</button></div>
      <p class="sub" style="margin-top:16px;font-size:12px">The full A4 invoice is below — swipe it sideways to read.</p>
    </div>

    <div class="sheetwrap"><div class="invx" id="sheet">
      ${GRID}

      <div class="t" style="left:0;top:22pt;width:595pt;text-align:center;font-size:14pt">TAX INVOICE</div>

      <div class="t" style="left:25pt;top:48.9pt;font-size:12pt">${esc(sl.name || "")}</div>
      <div class="t" style="left:25pt;top:67.7pt">${esc(sl.counter || "")}</div>
      <div class="t" style="left:25pt;top:78.7pt">${esc(sl.address || "")}</div>
      <div class="t" style="left:25pt;top:89.7pt">BANK</div>
      <div class="t" style="left:25pt;top:100.7pt">GSTIN: ${esc(sl.gstin || "")}</div>

      <div class="t" style="left:301.5pt;top:44.7pt">No</div>
      <div class="t" style="left:440.2pt;top:44.7pt">${esc(inv.invoice_no)}</div>
      <div class="t" style="left:301.5pt;top:88.2pt">Date</div>
      <div class="t" style="left:440.2pt;top:88.2pt">${esc(dateLong(inv.date))}</div>
      <div class="t" style="left:301.5pt;top:131.7pt">Del. Note</div>
      <div class="t" style="left:440.2pt;top:131.7pt">${esc(inv.del_note || "")}</div>
      <div class="t" style="left:301.5pt;top:169.7pt">Pay Mode</div>
      <div class="t" style="left:440.2pt;top:169.7pt">${esc(modes)}</div>

      <div class="t" style="left:25pt;top:135.9pt;font-size:12pt">Buyer: ${esc(by.name || "")}</div>
      <div class="t" style="left:25pt;top:154.7pt">${esc(by.address || "")}</div>
      <div class="t" style="left:25pt;top:165.7pt">Odisha - ${esc(sl.state_code || "")}</div>
      <div class="t" style="left:25pt;top:176.7pt">Ph: ${esc(by.phone || "")}</div>

      <div class="t h" style="left:30.5pt;top:207.7pt;font-size:10pt">SI</div>
      <div class="t h" style="left:139pt;top:207.7pt;font-size:10pt">Desc</div>
      <div class="t h" style="left:265pt;top:207.7pt;font-size:10pt">HSN</div>
      <div class="t h" style="left:322.5pt;top:207.7pt;font-size:10pt">Qty</div>
      <div class="t h" style="left:375pt;top:207.7pt;font-size:10pt">Rate Incl.</div>
      <div class="t h" style="left:448pt;top:207.7pt;font-size:10pt">Per</div>
      <div class="t h" style="left:518pt;top:207.7pt;font-size:10pt">Amt</div>

      ${L.map((l, i) => `
        <div class="t" style="left:32pt;top:${227.7 + i * 46}pt;font-size:10pt">${l.sl}</div>
        <div class="t" style="left:55pt;top:${227.7 + i * 46}pt;font-size:10pt">${esc(l.description)}${Number(l.discount) > 0 ? " (-" + esc(l.discount_pct) + "% off)" : ""}</div>
        <div class="t s8" style="left:55pt;top:${242.6 + i * 46}pt">SR/IMEI: ${esc(l.serial || "—")}</div>
        ${Number(l.discount) > 0 ? `<div class="t s8" style="left:55pt;top:${252.6 + i * 46}pt">Disc ${esc(l.discount_pct)}% -${esc(l.discount)}</div>` : ""}
        <div class="t" style="left:265pt;top:${227.7 + i * 46}pt;font-size:10pt">${esc(l.hsn)}</div>
        <div class="t" style="left:322.5pt;top:${227.7 + i * 46}pt;font-size:10pt">${esc(l.qty)}</div>
        <div class="t r" style="left:360pt;top:${227.7 + i * 46}pt;width:57pt;font-size:10pt">${esc(l.rate)}</div>
        <div class="t" style="left:447pt;top:${227.7 + i * 46}pt;font-size:10pt">pcs</div>
        <div class="t r" style="left:480pt;top:${227.7 + i * 46}pt;width:90pt;font-size:10pt">${esc(l.amount)}</div>`).join("")}

      <div class="t" style="left:25pt;top:572.7pt;font-size:10pt">Amount: ${esc(amountInWords(Math.round(Number(T.total) * 100)))}</div>
      <div class="t s9" style="left:25pt;top:587.7pt">Paid: ₹ ${esc(T.total)} (${P.map((p) => esc(p.mode.charAt(0).toUpperCase() + p.mode.slice(1).toLowerCase()) + " " + esc(p.amount)).join(", ") || "CASH"})</div>

      ${[["Gross Value", gross.toFixed(2)], ["Less Discount", disc ? "-" + disc.toFixed(2) : "0.00"],
         ["Taxable Value", T.taxable], ["CGST", T.cgst], ["SGST", T.sgst],
         ["Round Off", rnd === 0 ? "0.00" : T.round_off], ["Grand Total", "₹ " + T.total]]
        .map(([k, v], i) => `
          <div class="t r" style="left:400pt;top:${569.7 + i * 18}pt;width:70.4pt;font-size:10pt">${esc(k)}</div>
          <div class="t r" style="left:480pt;top:${569.7 + i * 18}pt;width:89.6pt;font-size:10pt">${esc(v)}</div>`).join("")}

      <div class="t s8" style="left:25pt;top:744.6pt">Declaration: We declare this invoice shows the actual price of goods.</div>
      <div class="t s8" style="left:25pt;top:754.6pt">Subject to Cuttack Jurisdiction</div>
      <div class="t s8" style="left:25pt;top:767.6pt;font-weight:700">GOODS ONCE SOLD CANNOT BE RETURNED</div>
      <div class="t r" style="left:360pt;top:750.7pt;width:195pt;font-size:10pt">For, ${esc(sl.name || "")}</div>
      <div class="t r" style="left:360pt;top:800.7pt;width:195pt;font-size:10pt">Authorised Signatory</div>
      <div class="t" style="left:0;top:827.6pt;width:595pt;text-align:center;font-size:8pt">Computer generated invoice.</div>
    </div></div>`);
  document.getElementById("print").onclick = () => window.print();
  document.getElementById("again").onclick = () => { state.view = "home"; state.invoice = null; render(); };
}

/* ---------------------------------------------------------------- router */
const PLACEHOLDER = {
  audit: ["Audit workspace", "Scan a shelf, count it, rule on the difference.", "Brick 6"],
  schemes: ["Schemes and claims", "Circulars in, claims out.", "Brick 7"],
  capture: ["Capture", "The rep's phone app.", "Brick 8"],
};

async function render() {
  if (!token()) return renderLogin("");
  let me;
  try { me = await api("/api/me"); }
  catch { localStorage.clear(); state.token = null; return renderLogin("Your session ended. Sign in again."); }

  const path = location.pathname;
  if (path.startsWith("/home/owner") || path.startsWith("/home/manager")) return renderOwner(me);
  if (path.startsWith("/home/counter")) {
    if (state.view === "bill") return renderBill(me);
    if (state.view === "invoice") return renderInvoice(me);
    return renderQueue(me);
  }
  const key = path.split("/").pop();
  const p = PLACEHOLDER[key] || ["Home", "Nothing here yet.", ""];
  shell(me, `<h1>${p[0]} <span class="pill accent">${esc(me.role.replace(/_/g, " "))}</span></h1>
    <p class="sub">${p[1]}</p>
    <div class="card pad" style="margin-top:18px"><div class="eyebrow">Not built yet</div>
    <p class="sub" style="margin-top:6px">${p[2]} of the build plan.</p></div>`);
}

addEventListener("popstate", render);
render();
