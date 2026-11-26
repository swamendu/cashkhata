// cashkhata console. Vanilla, no build step: what you edit is what runs.
const BUILD = "0.2.0 · 2026-11-26T13:45Z";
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
    const rows = await api("/api/queue");
    return shell("Queue", me, `
      <h1>The queue <span class="tag">${esc(me.role.replace(/_/g, " "))}</span></h1>
      <p class="sub">Oldest first. Nothing here is a bill yet.</p>
      ${rows.length ? rows.map((r) => `
        <div class="card">
          <div class="row"><span><b>${esc(r.customer)}</b><br><span class="sub" style="margin:0">${esc(r.phone)}</span></span><span class="amt">${money(r.price_quoted)}</span></div>
          <div class="row"><span>${esc(r.product)}</span><span class="tag">${esc(r.outlet)}</span></div>
          <div class="row"><span class="tag">${esc(r.ref)}</span><span class="tag">${esc(r.rep)}</span></div>
        </div>`).join("") : `<div class="empty">No pending entries.</div>`}
      <h2>Search</h2>
      <input placeholder="Customer phone number">
      <p class="sub" style="margin-top:10px">Billing is brick 4.</p>`);
  }

  const p = PLACEHOLDER[path] || ["Home", "Nothing here yet."];
  return shell(p[0], me, `<h1>${p[0]}</h1><div class="soon">${p[1]}</div>`);
}

addEventListener("popstate", render);
render();
