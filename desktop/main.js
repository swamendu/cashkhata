'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, Menu, clipboard, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { Store, STATES, GROUPS, VTYPES } = require('./src/db');
const { Reports } = require('./src/reports');
const compliance = require('./src/compliance');
const phase2 = require('./src/phase2');
const phase3 = require('./src/phase3');
const phase5 = require('./src/phase5');
const vault = require('./src/vault');

let win = null;
let store = null;
let reports = null;

const dataDir = () => path.join(app.getPath('userData'), 'data');
const dbFile = () => path.join(dataDir(), 'cashkhata.db');

function wasmPath() {
  if (app.isPackaged) return path.join(process.resourcesPath, 'sql-wasm.wasm');
  return path.join(__dirname, 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
}

// The database is sealed with a 32-byte key. Where that key lives decides how much the sealing
// is worth, so the app records which it got and says so in Settings.
let keyState = { key: null, source: 'none' };

function keyPath() { return path.join(dataDir(), 'vault.key'); }

function loadOrCreateKey() {
  let chain = false;
  try { chain = safeStorage.isEncryptionAvailable(); } catch (e) { chain = false; }
  const p = keyPath();

  if (fs.existsSync(p)) {
    const raw = fs.readFileSync(p);
    if (chain) {
      try { return { key: vault.keyFromString(safeStorage.decryptString(raw)), source: 'keychain' }; }
      catch (e) { /* written before the keychain was available; fall through */ }
    }
    try { return { key: vault.keyFromString(raw.toString('utf8')), source: chain ? 'keychain' : 'file' }; }
    catch (e) { return { key: null, source: 'none' }; }
  }

  const key = vault.generateKey();
  fs.mkdirSync(dataDir(), { recursive: true });
  if (chain) fs.writeFileSync(p, safeStorage.encryptString(key.toString('base64')), { mode: 0o600 });
  else fs.writeFileSync(p, key.toString('base64'), { mode: 0o600 });
  return { key, source: chain ? 'keychain' : 'file' };
}

async function boot() {
  keyState = loadOrCreateKey();
  store = await new Store(dbFile(), wasmPath(), { key: keyState.key }).init();
  reports = new Reports(store);
}

function ok(data) { return { ok: true, data }; }
function wrap(fn) {
  return async (_e, payload) => {
    try { return ok(await fn(payload || {})); }
    catch (err) { return { ok: false, error: String(err && err.message ? err.message : err) }; }
  };
}

const { invoiceHtml } = require('./src/invoice');

// ---------- window ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1320, height: 860, minWidth: 1080, minHeight: 680,
    backgroundColor: '#f4f6f5',
    title: 'CashKhata',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}

const menu = Menu.buildFromTemplate([
  {
    label: 'File',
    submenu: [
      { label: 'New Sales Invoice', accelerator: 'CmdOrCtrl+N', click: () => win && win.webContents.send('nav', 'new-sale') },
      { type: 'separator' },
      { label: 'Backup data…', click: () => win && win.webContents.send('nav', 'backup') },
      { label: 'Restore from backup…', click: () => win && win.webContents.send('nav', 'restore') },
      { type: 'separator' },
      { role: 'quit' }
    ]
  },
  { label: 'View', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }] },
  { label: 'Help', submenu: [{ label: 'About CashKhata', click: () => win && win.webContents.send('nav', 'about') }] }
]);

// ---------- IPC ----------
ipcMain.handle('app:info', wrap(async () => ({
  version: app.getVersion(),
  db_path: dbFile(),
  states: STATES,
  groups: GROUPS,
  vtypes: VTYPES,
  company: store.getCompany(),
  encryption: {
    at_rest: store.encryptedOnDisk,
    key_source: keyState.source,          // keychain | file | none
    integrity: store.integrity
  }
})));

ipcMain.handle('company:get', wrap(async () => store.getCompany()));
ipcMain.handle('company:save', wrap(async (p) => store.saveCompany(p)));

ipcMain.handle('party:list', wrap(async (p) => store.listParties(p.q)));
ipcMain.handle('party:get', wrap(async (p) => store.getParty(p.id)));
ipcMain.handle('party:save', wrap(async (p) => store.saveParty(p)));
ipcMain.handle('party:delete', wrap(async (p) => store.deleteParty(p.id)));

ipcMain.handle('item:list', wrap(async (p) => store.listItems(p.q)));
ipcMain.handle('item:get', wrap(async (p) => store.getItem(p.id)));
ipcMain.handle('item:save', wrap(async (p) => store.saveItem(p)));
ipcMain.handle('item:delete', wrap(async (p) => store.deleteItem(p.id)));

ipcMain.handle('voucher:list', wrap(async (p) => store.listVouchers(p)));
ipcMain.handle('voucher:get', wrap(async (p) => store.getVoucher(p.id)));
ipcMain.handle('voucher:save', wrap(async (p) => store.saveVoucher(p)));
ipcMain.handle('voucher:cancel', wrap(async (p) => store.cancelVoucher(p.id, p.reason)));
ipcMain.handle('voucher:peek', wrap(async (p) => store.peekNumber(p.vtype, p.vdate)));

ipcMain.handle('ledger:list', wrap(async () => store.listLedgers()));
ipcMain.handle('settings:get', wrap(async () => store.getSettings()));
ipcMain.handle('settings:save', wrap(async (p) => store.saveSettings(p)));
ipcMain.handle('audit:list', wrap(async () => store.auditTrail()));

ipcMain.handle('report:dashboard', wrap(async () => reports.dashboard()));
ipcMain.handle('report:sales', wrap(async (p) => reports.salesRegister(p.from, p.to)));
ipcMain.handle('report:purchases', wrap(async (p) => reports.purchaseRegister(p.from, p.to)));
ipcMain.handle('report:daybook', wrap(async (p) => reports.daybook(p.from, p.to)));
ipcMain.handle('report:gst', wrap(async (p) => reports.gstSummary(p.from, p.to)));
ipcMain.handle('report:ratewise', wrap(async (p) => reports.rateWiseSummary(p.from, p.to)));
ipcMain.handle('report:hsn', wrap(async (p) => reports.hsnSummary(p.from, p.to)));
ipcMain.handle('report:party', wrap(async (p) => reports.partyStatement(p.party_id, p.from, p.to)));
ipcMain.handle('report:outstanding', wrap(async (p) => reports.outstanding(p.as_of)));
ipcMain.handle('report:trial', wrap(async (p) => reports.trialBalance(p.from, p.to)));
ipcMain.handle('report:pl', wrap(async (p) => reports.profitAndLoss(p.from, p.to)));
ipcMain.handle('report:bs', wrap(async (p) => reports.balanceSheet(p.as_of)));
ipcMain.handle('report:stock', wrap(async () => reports.stockSummary()));
ipcMain.handle('report:stockval', wrap(async (p) => reports.stockValuation(p.as_of)));
ipcMain.handle('report:ageing', wrap(async (p) => reports.receivableAgeing(p.as_of)));
ipcMain.handle('report:brands', wrap(async (p) => reports.salesByBrand(p.from, p.to)));
ipcMain.handle('report:cancelled', wrap(async (p) => reports.cancelledRegister(p.from, p.to)));
ipcMain.handle('report:table13', wrap(async (p) => reports.table13(p.from, p.to)));
ipcMain.handle('report:cash', wrap(async (p) => reports.cashRegister(p.from, p.to)));
ipcMain.handle('compliance:gates', wrap(async (p) => {
  const party = p.party_id ? store.getParty(p.party_id) : null;
  return {
    errors: compliance.invoiceGates({ party, taxablePaise: p.taxable_paise, totalPaise: p.total_paise }),
    cash: compliance.cashWarnings(store, { partyId: p.party_id, vdate: p.vdate, cashPaise: p.cash_paise })
  };
}));
ipcMain.handle('compliance:limits', wrap(async () => ({
  cash_paise: compliance.CASH_LIMIT_PAISE,
  address_gate_paise: compliance.ADDRESS_GATE_PAISE,
  pan_gate_paise: compliance.PAN_GATE_PAISE
})));

ipcMain.handle('phase5:verify', wrap(async () => phase5.verifyLedger(store)));
ipcMain.handle('phase5:backfill', wrap(async () => store.tx(() => ({ posted: phase5.backfillMovements(store) }))));
ipcMain.handle('phase5:replenishment', wrap(async () => phase5.replenishment(store)));
ipcMain.handle('phase5:search', wrap(async (p) => phase5.search(store, p.q)));
ipcMain.handle('phase5:ledger', wrap(async (p) => store.all(
  `SELECT m.*, i.name AS item_name FROM stock_movements m LEFT JOIN items i ON i.id = m.item_id
   WHERE (? IS NULL OR m.item_id = ?) ORDER BY m.movement_date DESC, m.id DESC LIMIT 300`,
  [p.item_id || null, p.item_id || null])));
ipcMain.handle('phase5:views', wrap(async (p) => phase5.listViews(store, p.kind)));
ipcMain.handle('phase5:saveView', wrap(async (p) => store.tx(() => phase5.saveView(store, p))));
ipcMain.handle('phase5:deleteView', wrap(async (p) => store.tx(() => phase5.deleteView(store, p.id))));

ipcMain.handle('phase3:tradeIn', wrap(async (p) => store.tx(() => phase3.createTradeIn(store, p))));
ipcMain.handle('phase3:lots', wrap(async (p) => phase3.availableLots(store, p.item_id)));
ipcMain.handle('phase3:register', wrap(async () => phase3.tradeInRegister(store)));
ipcMain.handle('phase3:schemes', wrap(async () => phase3.schemeSummary(store)));
ipcMain.handle('phase3:saveScheme', wrap(async (p) => store.tx(() => phase3.saveScheme(store, p))));
ipcMain.handle('phase3:warranty', wrap(async (p) => store.tx(() => phase3.createWarrantyReplacement(store, p))));
ipcMain.handle('phase3:claims', wrap(async () => phase3.brandClaims(store)));
ipcMain.handle('phase3:checklist', wrap(async () => phase3.CA_CHECKLIST));
ipcMain.handle('phase3:settlementTypes', wrap(async () => phase3.SETTLEMENT_TYPES));

ipcMain.handle('phase2:priceOn', wrap(async (p) => phase2.priceOn(store, p.item_id, p.date || today())));
ipcMain.handle('phase2:rateOn', wrap(async (p) => phase2.rateOn(store, p.hsn, p.date || today())));
ipcMain.handle('phase2:priceHistory', wrap(async (p) => phase2.priceHistory(store, p.item_id)));
ipcMain.handle('phase2:rateHistory', wrap(async () => phase2.rateHistory(store)));
ipcMain.handle('phase2:rateChange', wrap(async (p) => store.tx(() => {
  const r = phase2.bulkRateChange(store, p);
  store.audit('rate-change', 'hsn', null, `${r.action}: ${r.hsn} at ${r.gst_rate}% from ${r.effective_from}`, null, r);
  return r;
})));
ipcMain.handle('phase2:straddle', wrap(async (p) => phase2.straddle(store, p.from, p.to)));
ipcMain.handle('phase2:importPrices', wrap(async (p) => store.tx(() => phase2.importPrices(store, p))));

ipcMain.handle('outlet:list', wrap(async () => store.listOutlets()));
ipcMain.handle('outlet:save', wrap(async (p) => store.saveOutlet(p)));
ipcMain.handle('outlet:delete', wrap(async (p) => store.deleteOutlet(p.id)));

ipcMain.handle('invoice:preview', wrap(async (p) => {
  const v = store.getVoucher(p.id);
  if (!v) throw new Error('Voucher not found');
  const html = invoiceHtml(store, v);
  const w = new BrowserWindow({ width: 900, height: 1000, title: `Invoice ${v.vno}`, autoHideMenuBar: true });
  w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  return true;
}));

ipcMain.handle('invoice:pdf', wrap(async (p) => {
  const v = store.getVoucher(p.id);
  if (!v) throw new Error('Voucher not found');
  const safe = v.vno.replace(/[\\/:*?"<>|]/g, '-');
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: 'Save invoice PDF', defaultPath: `${safe}.pdf`, filters: [{ name: 'PDF', extensions: ['pdf'] }]
  });
  if (canceled || !filePath) return { saved: false };
  const w = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(invoiceHtml(store, v)));
  const pdf = await w.webContents.printToPDF({ printBackground: true, pageSize: 'A4', margins: { marginType: 'default' } });
  fs.writeFileSync(filePath, pdf);
  w.destroy();
  return { saved: true, path: filePath };
}));

ipcMain.handle('invoice:print', wrap(async (p) => {
  const v = store.getVoucher(p.id);
  if (!v) throw new Error('Voucher not found');
  const w = new BrowserWindow({ width: 900, height: 1000, show: false, title: `Print ${v.vno}` });
  await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(invoiceHtml(store, v)));
  w.webContents.print({ silent: false, printBackground: true }, () => {});
  return true;
}));

ipcMain.handle('export:gstr1', wrap(async (p) => {
  const json = reports.gstr1Json(p.from);
  const period = p.from.slice(0, 7).replace('-', '');
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: 'Save GSTR-1 JSON', defaultPath: `GSTR1_${period}.json`,
    filters: [{ name: 'JSON', extensions: ['json'] }]
  });
  if (canceled || !filePath) return { saved: false };
  fs.writeFileSync(filePath, JSON.stringify(json, null, 2));
  return { saved: true, path: filePath, b2b: json.b2b.length, b2cs: json.b2cs.length };
}));

ipcMain.handle('export:csv', wrap(async (p) => {
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: 'Export CSV', defaultPath: `${p.name || 'export'}.csv`, filters: [{ name: 'CSV', extensions: ['csv'] }]
  });
  if (canceled || !filePath) return { saved: false };
  const rows = p.rows || [];
  if (!rows.length) throw new Error('Nothing to export');
  const cols = Object.keys(rows[0]).filter((k) => !k.startsWith('__'));
  const cell = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n');
  fs.writeFileSync(filePath, '\uFEFF' + csv);
  return { saved: true, path: filePath };
}));

ipcMain.handle('data:backup', wrap(async (p) => {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const password = (p && p.password) || '';
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: 'Backup CashKhata data',
    defaultPath: `CashKhata-backup-${stamp}${password ? '.ckdb.enc' : '.ckdb'}`,
    filters: [{ name: 'CashKhata backup', extensions: ['ckdb', 'enc'] }]
  });
  if (canceled || !filePath) return { saved: false };
  store.persist();
  // A backup sealed with this machine's key is worthless on another machine, so the copy is
  // always written as plain bytes and then protected by the password the user chose.
  const plain = Buffer.from(store.db.export());
  if (password) {
    fs.writeFileSync(filePath, encryptBytes(plain, password));
    store.audit('backup', 'data', null, 'encrypted backup');
    store.persist();
  } else {
    fs.writeFileSync(filePath, plain);
  }
  return { saved: true, path: filePath, encrypted: !!password };
}));

ipcMain.handle('data:restore', wrap(async (p) => {
  let file = (p && p.path) || '';
  if (!file) {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: 'Restore CashKhata backup', properties: ['openFile'],
      filters: [{ name: 'CashKhata backup', extensions: ['ckdb', 'enc', 'db'] }]
    });
    if (canceled || !filePaths.length) return { restored: false };
    file = filePaths[0];
  }
  let raw = fs.readFileSync(file);
  // a copy of the live database, sealed with this machine's key
  if (vault.isEncrypted(raw)) {
    if (!keyState.key) throw new Error('This is a copy of an encrypted database and the key for it is not on this machine.');
    raw = vault.decryptBuffer(raw, keyState.key);
  }
  if (isEncryptedBackup(raw)) {
    if (!p || !p.password) return { restored: false, needs_password: true, path: file };
    let plain;
    try { plain = decryptBytes(raw, p.password); }
    catch (e) { throw new Error('Wrong password, or the backup file is damaged.'); }
    store.persist();
    const safety = dbFile() + `.before-restore-${Date.now()}`;
    fs.copyFileSync(dbFile(), safety);
    fs.writeFileSync(dbFile(), plain);
    await boot();
    return { restored: true, safety_copy: safety, decrypted: true };
  }
  store.persist();
  const safety = dbFile() + `.before-restore-${Date.now()}`;
  fs.copyFileSync(dbFile(), safety);
  fs.copyFileSync(file, dbFile());
  await boot();
  return { restored: true, safety_copy: safety };
}));

ipcMain.handle('data:snapshot', wrap(async () => {
  const r = store.snapshot(dataDir(), 7);
  store.audit('snapshot', 'data', null, `dated snapshot ${path.basename(r.path)}`);
  store.persist();
  return r;
}));

ipcMain.handle('data:openfolder', wrap(async () => { shell.openPath(dataDir()); return true; }));

ipcMain.handle('clipboard:write', wrap(async (p) => { clipboard.writeText(String(p.text || '')); return true; }));

// ---------- start ----------
app.whenReady().then(async () => {
  Menu.setApplicationMenu(menu);
  try {
    await boot();
  } catch (err) {
    dialog.showErrorBox('CashKhata cannot open its database',
      `${err && err.message ? err.message : err}\n\nThe database is at:\n${dbFile()}`);
    app.quit();
    return;
  }
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
