// cashkhata console. Vanilla, no build step: what you edit is what runs.
const BUILD = "0.5.0 · 2026-11-26T16:25Z";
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
  const by = inv.buyer || { name: "", phone: "" };
  const words = amountInWords(Math.round(Number(inv.totals.total) * 100));
  const paidBy = (inv.payments || []).map((p) => p.mode.toUpperCase()).join(", ") || "CASH";

  shell("Invoice", me, `
    <div class="no-print">
      <h1>Invoice issued</h1>
      <p class="sub">${esc(inv.invoice_no)} · tap Print for the customer's copy.</p>
      <button class="primary" id="print">Print / Save as PDF</button>
      <button class="ghost" id="again">Back to the queue</button>
    </div>

    <div class="sheet" id="sheet">
      <table class="inv-head">
        <tr>
          <td class="inv-logo"><div class="logo-box">logo</div></td>
          <td class="inv-shop">
            <div class="inv-brand">${esc(sl.name)}</div>
            <div class="inv-small">${esc(sl.counter)}${sl.address ? " · " + esc(sl.address) : ""}</div>
            <div class="inv-small"><b>PAN : ${esc(sl.pan || "—")}</b> &nbsp; <b>GSTIN: ${esc(sl.gstin)}</b></div>
          </td>
          <td class="inv-copy">
            <div class="inv-small">Original For Recipient</div>
          </td>
        </tr>
      </table>

      <div class="inv-doctitle">TAX INVOICE</div>

      <table class="inv-grid">
        <tr>
          <td><span class="lbl">Invoice Type</span> <b>${esc(paidBy)}</b></td>
          <td><span class="lbl">Transportation Mode</span> By Road</td>
        </tr>
        <tr>
          <td><span class="lbl">Invoice No.</span> <b>${esc(inv.invoice_no)}</b></td>
          <td><span class="lbl">Vehicle No.</span> SELF</td>
        </tr>
        <tr>
          <td><span class="lbl">Invoice Date</span> ${esc(inv.date)}</td>
          <td><span class="lbl">Date &amp; Time of Supply</span> ${esc(inv.date)}</td>
        </tr>
        <tr>
          <td><span class="lbl">Place of Supply</span> Odisha (${esc(inv.place_of_supply)})</td>
          <td><span class="lbl">State Code</span> ${esc(sl.state_code)}</td>
        </tr>
      </table>

      <table class="inv-parties">
        <tr>
          <th colspan="2">Details of Receiver (Billing Address)</th>
          <th colspan="2">Details of Consignee (Shipping Address)</th>
        </tr>
        <tr>
          <td class="k">Name</td><td><b>${esc(by.name)}</b></td>
          <td class="k">Name</td><td><b>${esc(by.name)}</b></td>
        </tr>
        <tr>
          <td class="k">Address</td><td>Cuttack .. PIN: 753001</td>
          <td class="k">Address</td><td>Cuttack .. PIN: 753001</td>
        </tr>
        <tr>
          <td class="k">Contact No</td><td>${esc(by.phone)}</td>
          <td class="k">Contact No</td><td>${esc(by.phone)}</td>
        </tr>
        <tr>
          <td class="k">State</td><td>ODISHA &nbsp; <span class="lbl">State Code</span> ${esc(sl.state_code)}</td>
          <td class="k">State</td><td>ODISHA &nbsp; <span class="lbl">State Code</span> ${esc(sl.state_code)}</td>
        </tr>
        <tr>
          <td class="k">GSTIN</td><td>Un-Registered</td>
          <td class="k">GSTIN</td><td>Un-Registered</td>
        </tr>
      </table>

      <table class="inv-lines">
        <thead>
          <tr>
            <th class="c-sl">Sl.</th>
            <th class="c-desc">Description</th>
            <th class="c-hsn">HSN/SAC</th>
            <th class="c-num">Qty</th>
            <th class="c-num">Rate<br>(Incl. Tax)</th>
            <th class="c-num">Basic Price<br>(Per Unit)</th>
            <th class="c-num">Taxable<br>Value</th>
            <th class="c-num">GST<br>%</th>
            <th class="c-num">CGST<br>Amt</th>
            <th class="c-num">SGST<br>Amt</th>
            <th class="c-num">Amount</th>
          </tr>
        </thead>
        <tbody>
          ${inv.lines.map((l) => `
            <tr>
              <td class="c-sl">${esc(l.sl)}</td>
              <td class="c-desc">${esc(l.description)}${l.serial ? `<div class="inv-small">Sr. ${esc(l.serial)}</div>` : ""}</td>
              <td class="c-hsn">${esc(l.hsn)}</td>
              <td class="c-num">${esc(l.qty)}</td>
              <td class="c-num">${esc(l.rate)}</td>
              <td class="c-num">${esc(l.taxable)}</td>
              <td class="c-num">${esc(l.taxable)}</td>
              <td class="c-num">${esc(l.gst_pct)}</td>
              <td class="c-num">${esc(l.cgst)}</td>
              <td class="c-num">${esc(l.sgst)}</td>
              <td class="c-num">${esc(l.amount)}</td>
            </tr>`).join("")}
        </tbody>
        <tfoot>
          <tr>
            <td colspan="3" class="c-total">Total</td>
            <td class="c-num">${inv.lines.reduce((a, l) => a + Number(l.qty), 0)}</td>
            <td colspan="2"></td>
            <td class="c-num">${esc(inv.totals.taxable)}</td>
            <td></td>
            <td class="c-num">${esc(inv.totals.cgst)}</td>
            <td class="c-num">${esc(inv.totals.sgst)}</td>
            <td class="c-num"><b>${esc(inv.totals.total)}</b></td>
          </tr>
        </tfoot>
      </table>

      <table class="inv-sumrow">
        <tr>
          <td><b>Total: Rupees</b> &nbsp; ${esc(words.replace(" Rupees Only", ""))} Only</td>
          <td class="c-num"><b>₹ ${esc(inv.totals.total)}</b></td>
        </tr>
      </table>

      <div class="inv-paytitle">P A Y M E N T</div>
      <table class="inv-pay">
        <tr><th>Payment Type</th><th>Ref. No</th><th>Bank Name</th><th class="c-num">Amount</th></tr>
        ${(inv.payments || []).map((p) => `
          <tr><td>${esc(p.mode.toUpperCase())}</td><td></td><td></td><td class="c-num">${esc(p.amount)}</td></tr>`).join("")}
      </table>

      <table class="inv-foot">
        <tr>
          <td>
            <div class="lbl">Bank Details</div>
            <div class="inv-small">${esc(sl.bank || "—")}</div>
            <div class="inv-small" style="margin-top:6px">E &amp; O.E.</div>
          </td>
          <td class="inv-sign">
            <div class="inv-small">For ${esc(sl.name)}</div>
            <div class="sign-line"></div>
            <div class="inv-small">Authorised Signatory</div>
          </td>
        </tr>
      </table>

      <table class="inv-strip">
        <tr>
          <td><span class="lbl">ISD Name</span> ${esc(inv.rep || "—")}</td>
          <td class="c-num"><span class="lbl">Delivered From</span> ${esc(sl.counter || "")}</td>
        </tr>
        <tr>
          <td colspan="2" class="inv-small">Your Principal Company Service Call Center Contact No: —</td>
        </tr>
      </table>
      <div class="inv-small" style="text-align:center;margin-top:6px">Page 1 of 1 · computer generated</div>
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
