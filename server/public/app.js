// cashkhata console. Vanilla, no build step: what you edit is what runs.
const BUILD = "0.6.0 · 2026-11-26T16:45Z";
const app = document.getElementById("app");
const token = () => localStorage.getItem("ck_token");

/** Indian grouping: 592506.46 -> 5,92,506.46 */
function money(s) {
  const [int, dec] = String(s).split(".");
  const last3 = int.slice(-3);
  const rest = int.slice(0, -3);
  const grouped = rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," + last3 : last3;
  return `₹${grouped}${dec ? "." + dec : ""}`;
}

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { "content-type": "application/json", ...(token() ? { authorization: `Bearer ${token()}` } : {}), ...(opts.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return body;
}

function shell(title, user, inner) {
  app.innerHTML = `
    <header><b>cashkhata</b>${user ? `<button id="out">${esc(user.name)}</button>` : ""}</header>
    <main>${inner}</main>
    <footer>build ${BUILD}</footer>`;
  const out = document.getElementById("out");
  if (out) out.onclick = async () => { await api("/api/logout", { method: "POST" }).catch(() => {}); localStorage.clear(); renderLogin(); };
}

const DEMO = [
  ["9000000001", "Owner"], ["9000000002", "Manager"], ["9000030001", "Outlet manager"],
  ["9000000004", "Duty manager"], ["9000000005", "Stock auditor"], ["9000000006", "Data entry"],
  ["9000000102", "Brand rep"],
];

function renderLogin(msg = "") {
  shell("Sign in", null, `
    <h1>Sign in</h1>
    <p class="sub">Your role decides where you land.</p>
    <label for="phone">Phone number</label>
    <input id="phone" inputmode="numeric" autocomplete="tel" placeholder="9000000001">
    <button class="primary" id="go">Continue</button>
    ${msg ? `<div class="err">${esc(msg)}</div>` : ""}
    <h2>Demo users</h2>
    ${DEMO.map(([p, r]) => `<button class="ghost" data-phone="${p}">${r} · ${p}</button>`).join("")}
    <p class="sub" style="margin-top:18px">No password in this build. The PIN arrives with real auth.</p>`);
  const submit = async (phone) => {
    try {
      const out = await api("/api/login", { method: "POST", body: JSON.stringify({ phone }) });
      localStorage.setItem("ck_token", out.token);
      history.pushState({}, "", out.home);
      render();
    } catch (e) { renderLogin(e.message); }
  };
  document.getElementById("go").onclick = () => submit(document.getElementById("phone").value);
  document.querySelectorAll("[data-phone]").forEach((b) => (b.onclick = () => submit(b.dataset.phone)));
}

const state = { view: "queue", ref: null, invoice: null, payments: [], busy: false };

function renderBill(me) {
  const r = state.ref;
  const total = r.price_quoted;
  const alreadyPaid = Math.round(Number(r.paid || 0) * 100);
  const paid = state.payments.reduce((a, p) => a + p.amount_paise, 0);
  const due = Math.round(Number(total) * 100) - alreadyPaid - paid;
  shell("Bill", me, `
    <h1>Bill this sale <span class="tag">${esc(r.outlet)}</span></h1>
    <p class="sub">Show this to the customer before you take money.</p>
    <div class="card">
      <div class="row"><span><b>${esc(r.customer)}</b><br><span class="sub" style="margin:0">${esc(r.phone)}</span></span></div>
      <div class="row"><span>${esc(r.product)}</span></div>
      <div class="row"><span>Quoted</span><span class="amt">${money(total)}</span></div>
      <div class="row"><span>Rep</span><span class="tag">${esc(r.rep)}</span></div>
      ${alreadyPaid > 0 ? `<div class="row"><span>Already paid at capture</span><span class="amt">${money((alreadyPaid / 100).toFixed(2))}</span></div>` : ""}
      <div class="row"><span class="tag">${esc(r.ref)}</span></div>
    </div>
    <h2>Payment</h2>
    ${state.payments.map((p) => `<div class="row"><span>${esc(p.mode.toUpperCase())}</span><span class="amt">${money((p.amount_paise / 100).toFixed(2))}</span></div>`).join("")}
    <div class="row"><span><b>Due</b></span><span class="amt">${money((due / 100).toFixed(2))}</span></div>
    ${due > 0 ? `<button class="primary" id="cashfull">Take ${money((due / 100).toFixed(2))} in cash</button>
      <button class="ghost" id="upifull">Take ${money((due / 100).toFixed(2))} by UPI</button>
      <button class="ghost" id="cardfull">Take ${money((due / 100).toFixed(2))} by card</button>` : ""}
    ${due === 0 ? `<button class="primary" id="issue">Issue invoice</button>` : ""}
    <button class="ghost" id="back">Back to the queue</button>
    ${state.error ? `<div class="err">${esc(state.error)}</div>` : ""}`);
  const take = (mode) => () => { state.payments.push({ mode, amount_paise: due }); render(); };
  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
  on("cashfull", take("cash"));
  on("upifull", take("upi"));
  on("cardfull", take("card"));
  on("back", () => { state.view = "queue"; state.payments = []; state.error = null; render(); });
  on("issue", async () => {
    if (state.busy) return;
    state.busy = true;
    try {
      const out = await api("/api/invoices", {
        method: "POST",
        headers: { "idempotency-key": `bill-${r.ref}-${Date.now()}` },
        body: JSON.stringify({ sale_request_id: r.ref, payments: state.payments }),
      });
      state.invoice = out.invoice_no;
      state.view = "invoice";
      state.payments = [];
    } catch (e) { state.error = e.message; }
    state.busy = false;
    render();
  });
}

/** Rupees in words, Indian numbering: lakh and crore, not million. */
function amountInWords(paise) {
  const n = Math.round(paise / 100);
  const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
    "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const two = (x) => x < 20 ? ones[x] : tens[Math.floor(x / 10)] + (x % 10 ? " " + ones[x % 10] : "");
  const three = (x) => x >= 100
    ? ones[Math.floor(x / 100)] + " Hundred" + (x % 100 ? " " + two(x % 100) : "")
    : two(x);
  if (n === 0) return "Zero Rupees Only";
  const parts = [];
  const crore = Math.floor(n / 10000000);
  const lakh = Math.floor((n % 10000000) / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const rest = n % 1000;
  if (crore) parts.push(three(crore) + " Crore");
  if (lakh) parts.push(three(lakh) + " Lakh");
  if (thousand) parts.push(three(thousand) + " Thousand");
  if (rest) parts.push(three(rest));
  return parts.join(" ") + " Rupees Only";
}

async function renderInvoice(me) {
  const inv = await api("/api/invoices/" + encodeURIComponent(state.invoice));
  const sl = inv.seller || { name: "cashkhata", counter: "", address: "", gstin: "", pan: "", state_code: "", bank: "" };
  const by = inv.buyer || { name: "", phone: "", address: "" };
  const words = amountInWords(Math.round(Number(inv.totals.total) * 100));
  const modes = (inv.payments || []).map((p) => p.mode.toUpperCase()).join(", ") || "CASH";
  const qtyTotal = inv.lines.reduce((a, l) => a + Number(l.qty), 0);
  const rnd = Number(inv.totals.round_off || 0);

  shell("Invoice", me, `
    <div class="no-print">
      <h1>Invoice issued</h1>
      <p class="sub">${esc(inv.invoice_no)} · tap Print for the customer's copy.</p>
      <button class="primary" id="print">Print / Save as PDF</button>
      <button class="ghost" id="again">Back to the queue</button>
    </div>

    <div class="sheet" id="sheet">
      <div class="inv-title-bar">TAX INVOICE</div>

      <table class="frame">
        <tr>
          <td class="f-logo"><div class="logo-box">logo</div></td>
          <td class="f-seller">
            <div class="s-name">${esc(sl.name)}</div>
            <div class="s-line">${esc(sl.counter)}</div>
            <div class="s-line">${esc(sl.address)}</div>
            <div class="s-line"><b>GSTIN:</b> ${esc(sl.gstin)} &nbsp;&nbsp; <b>PAN:</b> ${esc(sl.pan || "—")}</div>
          </td>
          <td class="f-meta">
            <table class="meta">
              <tr><td class="k">Invoice No</td><td class="v"><b>${esc(inv.invoice_no)}</b></td></tr>
              <tr><td class="k">Date</td><td class="v">${esc(inv.date)}</td></tr>
              <tr><td class="k">Note</td><td class="v">${esc(modes)}</td></tr>
              <tr><td class="k">Terms</td><td class="v">${esc(modes)}</td></tr>
              <tr><td class="k">Copy</td><td class="v">Original for Recipient</td></tr>
            </table>
          </td>
        </tr>
        <tr>
          <td colspan="3" class="f-buyer">
            <b>Buyer:</b> ${esc(by.name)}${by.address ? " · " + esc(by.address) : ""} · ${esc(by.phone)}
            <span class="f-pos"><span class="k">Place of Supply</span> Odisha (${esc(inv.place_of_supply)}) &nbsp; <span class="k">State Code</span> ${esc(sl.state_code)}</span>
          </td>
        </tr>
      </table>

      <table class="lines">
        <thead>
          <tr>
            <th class="c-sl">Sl</th>
            <th class="c-desc">Description</th>
            <th class="c-hsn">HSN</th>
            <th class="c-num">Qty</th>
            <th class="c-num">Rate</th>
            <th class="c-per">Per</th>
            <th class="c-num">Taxable</th>
            <th class="c-num">GST</th>
            <th class="c-num">CGST</th>
            <th class="c-num">SGST</th>
            <th class="c-num">Amount</th>
          </tr>
        </thead>
        <tbody>
          ${inv.lines.map((l) => `
            <tr>
              <td class="c-sl">${esc(l.sl)}</td>
              <td class="c-desc">${esc(l.description)}${l.serial ? `<div class="sr">SR/IMEI: ${esc(l.serial)}</div>` : ""}</td>
              <td class="c-hsn">${esc(l.hsn)}</td>
              <td class="c-num">${esc(l.qty)}</td>
              <td class="c-num">${esc(l.rate)}</td>
              <td class="c-per">pcs</td>
              <td class="c-num">${esc(l.taxable)}</td>
              <td class="c-num">${esc(l.gst_pct)}%</td>
              <td class="c-num">${esc(l.cgst)}</td>
              <td class="c-num">${esc(l.sgst)}</td>
              <td class="c-num">${esc(l.amount)}</td>
            </tr>`).join("")}
        </tbody>
      </table>

      <table class="tot">
        <tr><td class="t-l">Amount: ${esc(words)}</td><td class="t-k">Total Value</td><td class="t-v">${esc(inv.totals.taxable)}</td></tr>
        <tr><td class="t-l"></td><td class="t-k">CGST</td><td class="t-v">${esc(inv.totals.cgst)}</td></tr>
        <tr><td class="t-l"></td><td class="t-k">SGST</td><td class="t-v">${esc(inv.totals.sgst)}</td></tr>
        ${rnd !== 0 ? `<tr><td class="t-l"></td><td class="t-k">Round Off</td><td class="t-v">${esc(inv.totals.round_off)}</td></tr>` : ""}
        <tr class="t-grand"><td class="t-l"></td><td class="t-k">Grand Total</td><td class="t-v">₹ ${esc(inv.totals.total)}</td></tr>
      </table>

      <table class="frame2">
        <tr>
          <td class="pay">
            <div class="k">Payment</div>
            <table class="payt">
              <tr><th>Mode</th><th>Ref</th><th class="c-num">Amount</th></tr>
              ${(inv.payments || []).map((p) => `<tr><td>${esc(p.mode.toUpperCase())}</td><td></td><td class="c-num">${esc(p.amount)}</td></tr>`).join("")}
            </table>
          </td>
          <td class="bank">
            <div class="k">Bank Details</div>
            <div class="s-line">${esc(sl.bank || "—")}</div>
            <div class="s-line" style="margin-top:4px">E &amp; O.E.</div>
          </td>
        </tr>
      </table>

      <table class="frame2">
        <tr>
          <td class="decl">
            <div class="s-line">Declaration: this invoice shows the actual price of the goods.</div>
            <div class="s-line">Subject to Cuttack jurisdiction.</div>
            <div class="s-line"><b>Goods once sold cannot be returned.</b></div>
          </td>
          <td class="sign">
            <div class="s-line">For ${esc(sl.name)}</div>
            <div class="sign-line"></div>
            <div class="s-line">Authorised Signatory</div>
          </td>
        </tr>
      </table>

      <table class="strip">
        <tr>
          <td><span class="k">ISD Name</span> ${esc(inv.rep || "—")}</td>
          <td class="c-num"><span class="k">Delivered From</span> ${esc(sl.counter || "")} &nbsp; · &nbsp; Page 1 of 1</td>
        </tr>
      </table>
      <div class="s-line" style="text-align:center;margin-top:5px">Computer generated invoice · cashkhata</div>
    </div>`);

  document.getElementById("print").onclick = () => window.print();
  document.getElementById("again").onclick = () => { state.view = "queue"; state.invoice = null; render(); };
}

const PLACEHOLDER = {
  "/home/audit": ["Audit workspace", "Scan a shelf, count it, rule on the difference. Brick 6."],
  "/home/schemes": ["Schemes and claims", "Circulars in, claims out. Brick 7."],
  "/home/capture": ["Capture", "The rep's phone app. Brick 8."],
};

async function render() {
  if (!token()) return renderLogin();
  let me;
  try { me = await api("/api/me"); }
  catch { localStorage.clear(); return renderLogin("Your session ended. Sign in again."); }

  const path = location.pathname;

  if (path.startsWith("/home/owner") || path.startsWith("/home/manager")) {
    const d = await api("/api/dashboard");
    return shell("Dashboard", me, `
      <h1>${me.role === "owner" ? "The chain" : "Your outlets"} <span class="tag">${esc(me.role.replace(/_/g, " "))}</span></h1>
      <p class="sub">Invoiced sales. Delivered sales are a different number — see the metrics doc.</p>
      <div class="grid">
        <div class="card"><div class="k">Invoices</div><div class="v">${d.invoices}</div></div>
        <div class="card"><div class="k">Gross</div><div class="v">${money(d.gross)}</div></div>
        <div class="card"><div class="k">Taxable</div><div class="v">${money(d.taxable)}</div></div>
        <div class="card"><div class="k">Cash held</div><div class="v warn">${money(d.cash_holding)}</div></div>
      </div>
      <h2>Exceptions</h2>
      <div class="card">
        <div class="row"><span>Queue entries pending</span><span class="amt">${d.queue_pending}</span></div>
        <div class="row"><span>Delivered, not yet invoiced</span><span class="amt ${d.delivered_unbilled ? "warn" : ""}">${d.delivered_unbilled}</span></div>
      </div>`);
  }

  if (path.startsWith("/home/counter")) {
    if (state.view === "bill") return renderBill(me);
    if (state.view === "invoice") return renderInvoice(me);
    const rows = await api("/api/queue");
    shell("Queue", me, `
      <h1>The queue <span class="tag">${esc(me.role.replace(/_/g, " "))}</span></h1>
      <p class="sub">Oldest first. Nothing here is a bill yet.</p>
      ${rows.length ? rows.map((r) => `
        <div class="card tap" data-ref="${esc(r.ref)}">
          <div class="row"><span><b>${esc(r.customer)}</b><br><span class="sub" style="margin:0">${esc(r.phone)}</span></span><span class="amt">${money(r.price_quoted)}</span></div>
          <div class="row"><span>${esc(r.product)}</span><span class="tag">${esc(r.outlet)}</span></div>
          <div class="row"><span class="tag">${esc(r.ref)}</span><span class="tag">${esc(r.rep)}</span></div>
        </div>`).join("") : `<div class="empty">No pending entries.</div>`}
      <h2>Search</h2>
      <input id="search" placeholder="Customer phone number">
      <p class="sub" style="margin-top:10px">Tap an entry to bill it.</p>`);
    document.querySelectorAll("[data-ref]").forEach((el) => {
      el.onclick = () => {
        state.ref = rows.find((x) => x.ref === el.dataset.ref);
        state.payments = [];
        state.error = null;
        state.view = "bill";
        render();
      };
    });
    return;
  }

  const p = PLACEHOLDER[path] || ["Home", "Nothing here yet."];
  return shell(p[0], me, `<h1>${p[0]}</h1><div class="soon">${p[1]}</div>`);
}

addEventListener("popstate", render);
render();
