'use strict';

const { GROUPS } = require('./schema');
const { fyBounds, today } = require('./db');
const money = require('./money');
const compliance = require('./compliance');
const D = require('./db');

const num = (x) => Number(x || 0);
const round2 = (p) => Math.round(p) / 100;

function ddmmyyyy(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}-${m}-${y}`;
}

function periodOf(iso) { const [y, m] = iso.split('-'); return `${m}${y}`; }

class Reports {
  constructor(store) { this.s = store; }

  // ---------------- dashboard ----------------
  dashboard() {
    const s = this.s;
    const c = s.getCompany();
    const t = today();
    const [fyStart, fyEnd] = [c.fy_start, c.fy_end];
    const q = (sql, p) => s.one(sql, p) || {};

    const todaySales = q(`SELECT COALESCE(SUM(total_paise),0) v, COUNT(*) n FROM vouchers
      WHERE vtype='sales' AND status='active' AND vdate = ?`, [t]);
    const mtd = q(`SELECT COALESCE(SUM(total_paise),0) v FROM vouchers
      WHERE vtype='sales' AND status='active' AND vdate BETWEEN ? AND ?`, [t.slice(0, 8) + '01', t]);
    const fytd = q(`SELECT COALESCE(SUM(total_paise),0) v FROM vouchers
      WHERE vtype='sales' AND status='active' AND vdate BETWEEN ? AND ?`, [fyStart, fyEnd]);
    const fytdPurch = q(`SELECT COALESCE(SUM(total_paise),0) v FROM vouchers
      WHERE vtype='purchase' AND status='active' AND vdate BETWEEN ? AND ?`, [fyStart, fyEnd]);
    const gst = this.gstSummary(fyStart, fyEnd);

    const recv = s.all(`SELECT p.id, p.name, p.phone,
        (COALESCE((SELECT SUM(e.debit_paise - e.credit_paise) FROM ledger_entries e
          JOIN vouchers v ON v.id=e.voucher_id AND v.status='active'
          JOIN ledgers l ON l.id=e.ledger_id AND l.party_id=p.id),0)) AS bal
      FROM parties p ORDER BY bal DESC`).filter((r) => r.bal > 0);

    const pay = s.all(`SELECT p.id, p.name,
        (COALESCE((SELECT SUM(e.debit_paise - e.credit_paise) FROM ledger_entries e
          JOIN vouchers v ON v.id=e.voucher_id AND v.status='active'
          JOIN ledgers l ON l.id=e.ledger_id AND l.party_id=p.id),0)) AS bal
      FROM parties p ORDER BY bal ASC`).filter((r) => r.bal < 0);

    const low = s.listItems('').filter((i) => num(i.reorder_qty) > 0 && num(i.stock_qty) <= num(i.reorder_qty));

    const recent = s.listVouchers({ from: fyStart, to: fyEnd }).slice(0, 8);

    return {
      today_sales_paise: num(todaySales.v), today_bills: num(todaySales.n),
      mtd_sales_paise: num(mtd.v), fytd_sales_paise: num(fytd.v), fytd_purchase_paise: num(fytdPurch.v),
      receivable_paise: recv.reduce((a, b) => a + b.bal, 0),
      payable_paise: Math.abs(pay.reduce((a, b) => a + b.bal, 0)),
      top_receivables: recv.slice(0, 5).map((r) => ({ id: r.id, name: r.name, bal_paise: r.bal, phone: r.phone })),
      gst_payable_paise: gst.net_payable_paise,
      low_stock: low.slice(0, 6).map((i) => ({ id: i.id, name: i.name, stock_qty: i.stock_qty, reorder_qty: i.reorder_qty })),
      recent
    };
  }

  // ---------------- registers ----------------
  salesRegister(from, to) {
    const rows = this.s.all(
      `SELECT v.id, v.vno, v.vdate, COALESCE(p.name,'Cash sale') AS party, p.gstin,
              v.taxable_paise, v.cgst_paise, v.sgst_paise, v.igst_paise, v.cess_paise,
              v.roundoff_paise, v.total_paise, v.interstate, v.status
       FROM vouchers v LEFT JOIN parties p ON p.id=v.party_id
       WHERE v.vtype='sales' AND v.status='active' AND v.vdate BETWEEN ? AND ?
       ORDER BY v.vdate, v.id`, [from, to]);
    const tot = rows.reduce((a, r) => {
      a.taxable += num(r.taxable_paise); a.cgst += num(r.cgst_paise); a.sgst += num(r.sgst_paise);
      a.igst += num(r.igst_paise); a.cess += num(r.cess_paise); a.total += num(r.total_paise); return a;
    }, { taxable: 0, cgst: 0, sgst: 0, igst: 0, cess: 0, total: 0 });
    return { rows, tot };
  }

  purchaseRegister(from, to) {
    const rows = this.s.all(
      `SELECT v.id, v.vno, v.vdate, COALESCE(p.name,'—') AS party, p.gstin,
              v.taxable_paise, v.cgst_paise, v.sgst_paise, v.igst_paise, v.cess_paise, v.total_paise
       FROM vouchers v LEFT JOIN parties p ON p.id=v.party_id
       WHERE v.vtype='purchase' AND v.status='active' AND v.vdate BETWEEN ? AND ?
       ORDER BY v.vdate, v.id`, [from, to]);
    const tot = rows.reduce((a, r) => {
      a.taxable += num(r.taxable_paise); a.cgst += num(r.cgst_paise); a.sgst += num(r.sgst_paise);
      a.igst += num(r.igst_paise); a.cess += num(r.cess_paise); a.total += num(r.total_paise); return a;
    }, { taxable: 0, cgst: 0, sgst: 0, igst: 0, cess: 0, total: 0 });
    return { rows, tot };
  }

  daybook(from, to) {
    return this.s.all(
      `SELECT v.id, v.vtype, v.vno, v.vdate, COALESCE(p.name,'—') AS party, v.total_paise, v.status,
              v.narration
       FROM vouchers v LEFT JOIN parties p ON p.id=v.party_id
       WHERE v.vdate BETWEEN ? AND ? ORDER BY v.vdate, v.id`, [from, to]);
  }

  // ---------------- GST ----------------
  gstSummary(from, to) {
    const s = this.s;
    const out = s.one(`SELECT COALESCE(SUM(taxable_paise),0) tx, COALESCE(SUM(cgst_paise),0) cg,
        COALESCE(SUM(sgst_paise),0) sg, COALESCE(SUM(igst_paise),0) ig, COALESCE(SUM(cess_paise),0) cs
      FROM vouchers WHERE vtype='sales' AND status='active' AND vdate BETWEEN ? AND ?`, [from, to]);
    const cn = s.one(`SELECT COALESCE(SUM(taxable_paise),0) tx, COALESCE(SUM(cgst_paise),0) cg,
        COALESCE(SUM(sgst_paise),0) sg, COALESCE(SUM(igst_paise),0) ig, COALESCE(SUM(cess_paise),0) cs
      FROM vouchers WHERE vtype='credit_note' AND status='active' AND vdate BETWEEN ? AND ?`, [from, to]);
    const inp = s.one(`SELECT COALESCE(SUM(taxable_paise),0) tx, COALESCE(SUM(cgst_paise),0) cg,
        COALESCE(SUM(sgst_paise),0) sg, COALESCE(SUM(igst_paise),0) ig, COALESCE(SUM(cess_paise),0) cs
      FROM vouchers WHERE vtype='purchase' AND status='active' AND vdate BETWEEN ? AND ?`, [from, to]);
    const dn = s.one(`SELECT COALESCE(SUM(taxable_paise),0) tx, COALESCE(SUM(cgst_paise),0) cg,
        COALESCE(SUM(sgst_paise),0) sg, COALESCE(SUM(igst_paise),0) ig, COALESCE(SUM(cess_paise),0) cs
      FROM vouchers WHERE vtype='debit_note' AND status='active' AND vdate BETWEEN ? AND ?`, [from, to]);

    const outTaxable = num(out.tx) - num(cn.tx);
    const outCgst = num(out.cg) - num(cn.cg);
    const outSgst = num(out.sg) - num(cn.sg);
    const outIgst = num(out.ig) - num(cn.ig);
    const outCess = num(out.cs) - num(cn.cs);
    const itcCgst = num(inp.cg) - num(dn.cg);
    const itcSgst = num(inp.sg) - num(dn.sg);
    const itcIgst = num(inp.ig) - num(dn.ig);
    const itcCess = num(inp.cs) - num(dn.cs);

    return {
      outward: { taxable_paise: outTaxable, cgst_paise: outCgst, sgst_paise: outSgst, igst_paise: outIgst, cess_paise: outCess },
      itc: { cgst_paise: itcCgst, sgst_paise: itcSgst, igst_paise: itcIgst, cess_paise: itcCess },
      net_payable_paise: (outCgst + outSgst + outIgst + outCess) - (itcCgst + itcSgst + itcIgst + itcCess),
      net_cgst_paise: outCgst - itcCgst,
      net_sgst_paise: outSgst - itcSgst,
      net_igst_paise: outIgst - itcIgst,
      net_cess_paise: outCess - itcCess
    };
  }

  rateWiseSummary(from, to) {
    return this.s.all(
      `SELECT l.gst_rate AS rate, SUM(l.taxable_paise) taxable, SUM(l.cgst_paise) cgst,
              SUM(l.sgst_paise) sgst, SUM(l.igst_paise) igst, SUM(l.cess_paise) cess
       FROM voucher_lines l JOIN vouchers v ON v.id = l.voucher_id
       WHERE v.vtype IN ('sales','credit_note') AND v.status='active' AND v.vdate BETWEEN ? AND ?
       GROUP BY l.gst_rate ORDER BY l.gst_rate`, [from, to]);
  }

  hsnSummary(from, to) {
    return this.s.all(
      `SELECT COALESCE(NULLIF(l.hsn,''),'—') AS hsn, COALESCE(l.uom,'NOS') AS uom,
              SUM(l.qty) qty, SUM(l.taxable_paise) taxable, SUM(l.cgst_paise) cgst,
              SUM(l.sgst_paise) sgst, SUM(l.igst_paise) igst, SUM(l.cess_paise) cess
       FROM voucher_lines l JOIN vouchers v ON v.id = l.voucher_id
       WHERE v.vtype IN ('sales','credit_note') AND v.status='active' AND v.vdate BETWEEN ? AND ?
       GROUP BY l.hsn, l.uom ORDER BY taxable DESC`, [from, to]);
  }

  // GSTN offline-tool compatible GSTR-1 JSON
  gstr1Json(from) {
    const s = this.s;
    const c = s.getCompany();
    if (!c.gstin) throw new Error('Add your GSTIN in Settings before exporting GSTR-1.');
    const [fyS] = fyBounds(from);
    const [y, m] = from.split('-').map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    const to = `${from.slice(0, 8)}${String(lastDay).padStart(2, '0')}`;

    const invoices = s.all(
      `SELECT v.*, p.name AS party_name, p.gstin AS party_gstin, p.state_code AS party_state
       FROM vouchers v LEFT JOIN parties p ON p.id=v.party_id
       WHERE v.vtype='sales' AND v.status='active' AND v.vdate BETWEEN ? AND ?
       ORDER BY v.vdate, v.id`, [from, to]);

    const lines = s.all(
      `SELECT l.*, v.id AS vid, v.vtype FROM voucher_lines l JOIN vouchers v ON v.id=l.voucher_id
       WHERE v.status='active' AND v.vtype IN ('sales','credit_note') AND v.vdate BETWEEN ? AND ?`, [from, to]);
    const byV = {};
    for (const l of lines) (byV[l.vid] = byV[l.vid] || []).push(l);

    const b2b = {}, b2cs = [], b2cl = [];

    for (const inv of invoices) {
      const isB2B = !!(inv.party_gstin && D.GSTIN_RE.test(inv.party_gstin));
      const itms = (byV[inv.id] || []).map((l, i) => ({
        num: i + 1,
        itm_det: {
          rt: num(l.gst_rate), txval: round2(l.taxable_paise),
          iamt: round2(l.igst_paise), camt: round2(l.cgst_paise), samt: round2(l.sgst_paise),
          csamt: round2(l.cess_paise)
        }
      }));
      if (!itms.length) itms.push({ num: 1, itm_det: { rt: 0, txval: round2(inv.taxable_paise), iamt: 0, camt: 0, samt: 0, csamt: 0 } });

      if (isB2B) {
        const key = inv.party_gstin;
        b2b[key] = b2b[key] || { ctin: key, cfs: 'N', inv: [] };
        b2b[key].inv.push({
          inum: inv.vno, idt: ddmmyyyy(inv.vdate), val: round2(inv.total_paise),
          pos: inv.place_of_supply || inv.party_state, rchrg: 'N', inv_typ: 'R', itms
        });
      } else if (inv.interstate && num(inv.total_paise) > 25000000) {
        b2cl.push({
          pos: inv.place_of_supply || inv.party_state,
          inv: [{ inum: inv.vno, idt: ddmmyyyy(inv.vdate), val: round2(inv.total_paise), itms }]
        });
      } else {
        const pos = inv.place_of_supply || inv.party_state || c.state_code;
        for (const l of (byV[inv.id] || [])) {
          const key = `${pos}|${num(l.gst_rate)}|${inv.interstate ? 'INTER' : 'INTRA'}`;
          let row = b2cs.find((r) => r.__k === key);
          if (!row) { row = { __k: key, sply_ty: inv.interstate ? 'INTER' : 'INTRA', pos, typ: 'OE', rt: num(l.gst_rate), txval: 0, iamt: 0, camt: 0, samt: 0, csamt: 0 }; b2cs.push(row); }
          row.txval += round2(l.taxable_paise); row.iamt += round2(l.igst_paise);
          row.camt += round2(l.cgst_paise); row.samt += round2(l.sgst_paise); row.csamt += round2(l.cess_paise);
        }
      }
    }

    const hsnRows = this.hsnSummary(from, to).map((h, i) => ({
      num: i + 1, hsn_sc: h.hsn === '—' ? '' : h.hsn, uqc: h.uom, qty: num(h.qty),
      txval: round2(h.taxable), iamt: round2(h.igst), camt: round2(h.cgst),
      samt: round2(h.sgst), csamt: round2(h.cess)
    }));

    // credit / debit notes registered (CDNR)
    const cdn = s.all(
      `SELECT v.*, p.gstin AS party_gstin, p.name AS party_name FROM vouchers v
       JOIN parties p ON p.id=v.party_id
       WHERE v.vtype IN ('credit_note','debit_note') AND v.status='active' AND v.vdate BETWEEN ? AND ?
       AND p.gstin IS NOT NULL AND p.gstin != ''`, [from, to]);
    const cdnrMap = {};
    for (const n of cdn) {
      const nl = s.all('SELECT * FROM voucher_lines WHERE voucher_id = ?', [n.id]);
      const key = n.party_gstin;
      cdnrMap[key] = cdnrMap[key] || { ctin: key, nt: [] };
      cdnrMap[key].nt.push({
        ntty: n.vtype === 'credit_note' ? 'C' : 'D',
        nt_num: n.vno, nt_dt: ddmmyyyy(n.vdate), val: round2(n.total_paise),
        pos: n.place_of_supply, rchrg: 'N', inv_typ: 'R',
        itms: (nl.length ? nl : [{}]).map((l, i) => ({
          num: i + 1,
          itm_det: { rt: num(l.gst_rate), txval: round2(l.taxable_paise || n.taxable_paise),
            iamt: round2(l.igst_paise || n.igst_paise), camt: round2(l.cgst_paise || n.cgst_paise),
            samt: round2(l.sgst_paise || n.sgst_paise), csamt: round2(l.cess_paise || n.cess_paise) }
        }))
      });
    }

    // cancelled invoices keep their number in the series, so the return has to count them
    const cancelled = num((s.one(
      `SELECT COUNT(*) AS c FROM vouchers WHERE vtype='sales' AND status='cancelled' AND vdate BETWEEN ? AND ?`,
      [from, to]) || {}).c);

    const clean = (o) => JSON.parse(JSON.stringify(o, (k, v) => (k === '__k' ? undefined : v)));

    return {
      gstin: c.gstin,
      fp: periodOf(from),
      version: 'GST3.2.0',
      hash: 'hash',
      b2b: Object.values(b2b),
      b2cl,
      b2cs: b2cs,
      cdnr: Object.values(cdnrMap),
      hsn: { data: hsnRows },
      doc_issue: compliance.docIssueSection(s, from, to),
      cancelled,
      _meta: { from, to, fy: fyS, generated_at: new Date().toISOString() }
    };
  }

  // ---------------- party / receivables ----------------
  partyStatement(partyId, from, to) {
    const p = this.s.getParty(partyId);
    if (!p) throw new Error('Party not found');
    const opening = this.s.one(
      `SELECT COALESCE(SUM(e.debit_paise - e.credit_paise),0) AS b
       FROM ledger_entries e JOIN vouchers v ON v.id=e.voucher_id AND v.status='active'
       JOIN ledgers l ON l.id=e.ledger_id AND l.party_id = ?
       WHERE e.vdate < ?`, [partyId, from]).b;
    const rows = this.s.all(
      `SELECT v.id, v.vtype, v.vno, v.vdate, v.narration,
              SUM(e.debit_paise) AS dr, SUM(e.credit_paise) AS cr
       FROM ledger_entries e JOIN vouchers v ON v.id=e.voucher_id AND v.status='active'
       JOIN ledgers l ON l.id=e.ledger_id AND l.party_id = ?
       WHERE e.vdate BETWEEN ? AND ?
       GROUP BY v.id ORDER BY v.vdate, v.id`, [partyId, from, to]);
    let bal = num(opening);
    const out = rows.map((r) => { bal += num(r.dr) - num(r.cr); return { ...r, balance_paise: bal }; });
    return { party: p, opening_paise: num(opening), rows: out, closing_paise: bal };
  }

  outstanding(asOf) {
    const rows = this.s.all(
      `SELECT p.id, p.name, p.phone, p.credit_days, p.kind,
        (COALESCE((SELECT SUM(e.debit_paise - e.credit_paise) FROM ledger_entries e
          JOIN vouchers v ON v.id=e.voucher_id AND v.status='active'
          JOIN ledgers l ON l.id=e.ledger_id AND l.party_id=p.id),0)) AS bal,
        (SELECT MAX(v.vdate) FROM vouchers v WHERE v.party_id=p.id AND v.status='active' AND v.vtype='sales') AS last_sale
       FROM parties p ORDER BY ABS(bal) DESC`, []);
    const recv = rows.filter((r) => r.bal > 0);
    const pay = rows.filter((r) => r.bal < 0);
    return {
      receivables: recv,
      payables: pay.map((r) => ({ ...r, bal: -r.bal })),
      total_receivable_paise: recv.reduce((a, b) => a + b.bal, 0),
      total_payable_paise: pay.reduce((a, b) => a + (-b.bal), 0)
    };
  }

  // ---------------- books ----------------
  trialBalance(from, to) {
    const rows = this.s.all(
      `SELECT l.id, l.name, l.grp, SUM(e.debit_paise) AS dr, SUM(e.credit_paise) AS cr
       FROM ledger_entries e JOIN ledgers l ON l.id=e.ledger_id
       JOIN vouchers v ON v.id=e.voucher_id AND v.status='active'
       WHERE e.vdate BETWEEN ? AND ?
       GROUP BY l.id HAVING dr != 0 OR cr != 0 ORDER BY l.grp, l.name`, [from, to]);
    const tot = rows.reduce((a, r) => ({ dr: a.dr + num(r.dr), cr: a.cr + num(r.cr) }), { dr: 0, cr: 0 });
    return { rows, tot };
  }

  profitAndLoss(from, to) {
    const rows = this.s.all(
      `SELECT l.grp, SUM(e.debit_paise - e.credit_paise) AS net
       FROM ledger_entries e JOIN ledgers l ON l.id=e.ledger_id
       JOIN vouchers v ON v.id=e.voucher_id AND v.status='active'
       WHERE e.vdate BETWEEN ? AND ? AND v.vno NOT LIKE 'OPN/%'
       GROUP BY l.grp`, [from, to]);
    const income = [], expense = [];
    let inc = 0, exp = 0;
    for (const r of rows) {
      const kind = GROUPS[r.grp];
      if (kind === 'income') { const v = -num(r.net); income.push({ grp: r.grp, amount_paise: v }); inc += v; }
      else if (kind === 'expense') { const v = num(r.net); expense.push({ grp: r.grp, amount_paise: v }); exp += v; }
    }
    const detail = this.s.all(
      `SELECT l.name, l.grp, SUM(e.debit_paise - e.credit_paise) AS net
       FROM ledger_entries e JOIN ledgers l ON l.id=e.ledger_id
       JOIN vouchers v ON v.id=e.voucher_id AND v.status='active'
       WHERE e.vdate BETWEEN ? AND ? AND v.vno NOT LIKE 'OPN/%' AND l.party_id IS NULL
       GROUP BY l.id ORDER BY l.grp, l.name`, [from, to]);
    const stock = this.stockValue();
    return { income, expense, total_income_paise: inc, total_expense_paise: exp,
      gross_profit_paise: inc - exp, closing_stock_paise: stock, net_profit_paise: inc - exp + stock, detail };
  }

  stockValue() {
    const items = this.s.listItems('');
    return items.reduce((a, i) => {
      const rate = num(i.purchase_paise) || num(i.sale_paise);
      return a + Math.round(num(i.stock_qty) * rate);
    }, 0);
  }

  balanceSheet(asOf) {
    const [fyStart] = fyBounds(asOf);
    const rows = this.s.all(
      `SELECT l.grp, l.name, SUM(e.debit_paise - e.credit_paise) AS net
       FROM ledger_entries e JOIN ledgers l ON l.id=e.ledger_id
       JOIN vouchers v ON v.id=e.voucher_id AND v.status='active'
       WHERE e.vdate <= ? GROUP BY l.id`, [asOf]);
    const pl = this.profitAndLoss(fyStart, asOf);
    const assets = {}, liabs = {};
    let cash = 0, bank = 0, debtors = 0, creditors = 0, gstNet = 0;
    for (const r of rows) {
      const kind = GROUPS[r.grp];
      const v = num(r.net);
      if (r.grp === 'Cash-in-Hand') cash += v;
      else if (r.grp === 'Bank Accounts') bank += v;
      else if (r.grp === 'Sundry Debtors') debtors += v;
      else if (r.grp === 'Sundry Creditors') creditors += -v;
      else if (r.grp === 'Duties & Taxes') gstNet += -v;
      if (kind === 'asset') assets[r.grp] = (assets[r.grp] || 0) + v;
      else if (kind === 'liability') liabs[r.grp] = (liabs[r.grp] || 0) - v;
    }
    const stock = pl.closing_stock_paise;
    const totalAssets = Object.values(assets).reduce((a, b) => a + b, 0) + stock;
    const capital = (liabs['Capital Account'] || 0) + pl.net_profit_paise;
    const totalLiab = capital + Object.entries(liabs)
      .filter(([k]) => k !== 'Capital Account').reduce((a, [, v]) => a + v, 0);
    return {
      assets, liabilities: liabs, closing_stock_paise: stock,
      cash_paise: cash, bank_paise: bank, debtors_paise: debtors, creditors_paise: creditors,
      gst_net_paise: gstNet, capital_paise: capital,
      total_assets_paise: totalAssets, total_liabilities_paise: totalLiab,
      difference_paise: totalAssets - totalLiab,
      net_profit_paise: pl.net_profit_paise
    };
  }

  // ---------- Phase 1 & 4 compliance ----------
  // 1.2: a cancelled invoice keeps its number forever, and stays reportable.
  cancelledRegister(from, to) {
    const rows = this.s.all(
      `SELECT v.id, v.vtype, v.vno, v.vdate, COALESCE(p.name,'\u2014') AS party, v.total_paise,
              v.cancel_reason, v.updated_at
       FROM vouchers v LEFT JOIN parties p ON p.id = v.party_id
       WHERE v.status = 'cancelled' AND v.vdate BETWEEN ? AND ?
       ORDER BY v.vdate, v.id`, [from, to]);
    return { rows, total_paise: rows.reduce((a, r) => a + num(r.total_paise), 0) };
  }

  // 1.3: GSTR-1 Table 13 — series-wise issued, cancelled, net issued.
  table13(from, to) { return compliance.table13(this.s, from, to); }

  // 1.4: every cash receipt in the period, with the Section 269ST flags that apply to it.
  cashRegister(from, to) {
    const rows = this.s.all(
      `SELECT v.id, v.vno, v.vtype, v.vdate, v.party_id, COALESCE(p.name,'\u2014') AS party,
              v.cash_paise, v.upi_paise, v.card_paise, v.total_paise, v.ref_voucher_id
       FROM vouchers v LEFT JOIN parties p ON p.id = v.party_id
       WHERE v.status = 'active' AND v.cash_paise > 0 AND v.vdate BETWEEN ? AND ?
       ORDER BY v.vdate, v.id`, [from, to]);

    // group by party and day, the way limb (a) of 269ST looks at it
    const byPartyDay = {};
    for (const r of rows) {
      const k = `${r.party_id}|${r.vdate}`;
      byPartyDay[k] = byPartyDay[k] || { party: r.party, vdate: r.vdate, cash_paise: 0, bills: 0 };
      byPartyDay[k].cash_paise += num(r.cash_paise);
      byPartyDay[k].bills += 1;
    }
    const days = Object.values(byPartyDay)
      .map((d) => ({ ...d, flagged: d.cash_paise >= compliance.CASH_LIMIT_PAISE }))
      .sort((a, b) => b.cash_paise - a.cash_paise);
    return {
      rows,
      days,
      total_cash_paise: rows.reduce((a, r) => a + num(r.cash_paise), 0),
      flagged_days: days.filter((d) => d.flagged),
      limit_paise: compliance.CASH_LIMIT_PAISE
    };
  }

  // ---------- PenKhata ports ----------
  // Stock in hand with the three valuations PenKhata shows a shop: what it paid (cost), the
  // value ex-GST, and the shelf price (MRP). Ageing is days since the item was last received —
  // how long the money has been sitting on the shelf, not the distributor's credit period.
  stockValuation(asOf) {
    const c = this.s.getCompany();
    const inclusive = (c.price_mode || 'inclusive') === 'inclusive';
    const items = this.s.listItems('');
    const rows = items.map((i) => {
      const q = num(i.stock_qty);
      const cost = num(i.purchase_paise) || num(i.sale_paise);
      const mrp = num(i.mrp_paise) || num(i.sale_paise);
      const last = this.s.one(
        `SELECT MAX(v.vdate) AS d FROM voucher_lines l JOIN vouchers v ON v.id = l.voucher_id
         WHERE l.item_id = ? AND v.vtype = 'purchase' AND v.status = 'active'`, [i.id]);
      const days = last && last.d ? money.daysSince(last.d, asOf) : null;
      const gst = num(i.gst_rate);
      return {
        ...i, stock_qty: q, cost_paise: cost, mrp_rate_paise: mrp,
        cost_value_paise: Math.round(q * cost),
        taxable_value_paise: inclusive ? Math.round((q * cost) / (1 + gst / 100)) : Math.round(q * cost),
        mrp_value_paise: Math.round(q * mrp),
        days_in_shop: days, bucket: days === null ? '—' : money.ageBucket(days)
      };
    });
    const totals = rows.reduce((a, r) => {
      a.units += num(r.stock_qty); a.cost += r.cost_value_paise;
      a.taxable += r.taxable_value_paise; a.mrp += r.mrp_value_paise; return a;
    }, { units: 0, cost: 0, taxable: 0, mrp: 0 });

    const byBrand = {};
    for (const r of rows) {
      const b = (r.brand || 'Unbranded').trim() || 'Unbranded';
      byBrand[b] = byBrand[b] || { brand: b, units: 0, cost_paise: 0 };
      byBrand[b].units += num(r.stock_qty);
      byBrand[b].cost_paise += r.cost_value_paise;
    }
    const byBucket = money.AGE_BUCKETS.map(([label]) => ({ label, units: 0, cost_paise: 0 }));
    const unknown = { label: 'Not received yet', units: 0, cost_paise: 0 };
    for (const r of rows) {
      const target = r.bucket === '—' ? unknown : byBucket.find((b) => b.label === r.bucket);
      if (target) { target.units += num(r.stock_qty); target.cost_paise += r.cost_value_paise; }
    }
    if (unknown.units) byBucket.push(unknown);
    return {
      rows, totals,
      by_brand: Object.values(byBrand).sort((a, b) => b.cost_paise - a.cost_paise),
      by_bucket: byBucket
    };
  }

  // Receivables ageing. Money received is matched to the oldest bill first (FIFO), which is how a
  // shopkeeper thinks about a khata, then the unpaid bills fall into 0-30 / 31-60 / 61-90 / 90+.
  receivableAgeing(asOf) {
    const ref = asOf || today();
    const parties = this.s.all('SELECT * FROM parties ORDER BY name');
    const out = [];
    for (const p of parties) {
      const bills = this.s.all(
        `SELECT id, vno, vdate, total_paise FROM vouchers
         WHERE party_id = ? AND vtype = 'sales' AND status = 'active' AND vdate <= ?
         ORDER BY vdate, id`, [p.id, ref]);
      if (!bills.length) continue;
      const paidRow = this.s.one(
        `SELECT COALESCE(SUM(total_paise),0) AS t FROM vouchers
         WHERE party_id = ? AND vtype IN ('receipt','credit_note') AND status = 'active' AND vdate <= ?`, [p.id, ref]);
      let pool = num(paidRow.t);
      const open = [];
      for (const b of bills) {
        const amt = num(b.total_paise);
        const applied = Math.min(pool, amt);
        pool -= applied;
        const due = amt - applied;
        if (due > 0) open.push({ ...b, due_paise: due, days: money.daysSince(b.vdate, ref), bucket: money.ageBucket(money.daysSince(b.vdate, ref)) });
      }
      const balance = open.reduce((a, b) => a + b.due_paise, 0);
      if (balance <= 0) continue;
      out.push({ party_id: p.id, party: p.name, phone: p.phone, credit_days: p.credit_days, balance_paise: balance, bills: open });
    }
    const buckets = money.AGE_BUCKETS.map(([label]) => ({ label, amount_paise: 0, bills: 0 }));
    for (const p of out) for (const b of p.bills) {
      const t = buckets.find((x) => x.label === b.bucket);
      if (t) { t.amount_paise += b.due_paise; t.bills += 1; }
    }
    return { rows: out, buckets, total_paise: out.reduce((a, p) => a + p.balance_paise, 0) };
  }

  // Sales by brand and model — the register a shop already keeps on paper.
  salesByBrand(from, to) {
    const rows = this.s.all(
      `SELECT COALESCE(NULLIF(i.brand,''),'Unbranded') AS brand, l.description AS item,
              SUM(l.qty) AS qty, SUM(l.taxable_paise) AS taxable, SUM(l.total_paise) AS total
       FROM voucher_lines l JOIN vouchers v ON v.id = l.voucher_id
       LEFT JOIN items i ON i.id = l.item_id
       WHERE v.vtype = 'sales' AND v.status = 'active' AND v.vdate BETWEEN ? AND ?
       GROUP BY brand, l.description ORDER BY taxable DESC`, [from, to]);
    const brands = {};
    for (const r of rows) {
      brands[r.brand] = brands[r.brand] || { brand: r.brand, qty: 0, taxable: 0, total: 0, lines: 0 };
      brands[r.brand].qty += num(r.qty);
      brands[r.brand].taxable += num(r.taxable);
      brands[r.brand].total += num(r.total);
      brands[r.brand].lines += 1;
    }
    return { rows, brands: Object.values(brands).sort((a, b) => b.taxable - a.taxable) };
  }

  stockSummary() {
    return this.s.listItems('').map((i) => {
      const rate = num(i.purchase_paise) || num(i.sale_paise);
      return { ...i, value_paise: Math.round(num(i.stock_qty) * rate) };
    });
  }
}

module.exports = { Reports, ddmmyyyy };
