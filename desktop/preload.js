'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (ch, payload) => ipcRenderer.invoke(ch, payload).then((r) => {
  if (r && r.ok === false) throw new Error(r.error || 'Operation failed');
  return r ? r.data : null;
});

contextBridge.exposeInMainWorld('ck', {
  info: () => invoke('app:info'),
  company: { get: () => invoke('company:get'), save: (p) => invoke('company:save', p) },
  party: {
    list: (p) => invoke('party:list', p), get: (p) => invoke('party:get', p),
    save: (p) => invoke('party:save', p), remove: (p) => invoke('party:delete', p)
  },
  item: {
    list: (p) => invoke('item:list', p), get: (p) => invoke('item:get', p),
    save: (p) => invoke('item:save', p), remove: (p) => invoke('item:delete', p)
  },
  voucher: {
    list: (p) => invoke('voucher:list', p), get: (p) => invoke('voucher:get', p),
    save: (p) => invoke('voucher:save', p), cancel: (p) => invoke('voucher:cancel', p),
    peek: (p) => invoke('voucher:peek', p)
  },
  ledger: { list: () => invoke('ledger:list') },
  settings: { get: () => invoke('settings:get'), save: (p) => invoke('settings:save', p) },
  audit: { list: () => invoke('audit:list') },
  report: {
    dashboard: () => invoke('report:dashboard'),
    sales: (p) => invoke('report:sales', p),
    purchases: (p) => invoke('report:purchases', p),
    daybook: (p) => invoke('report:daybook', p),
    gst: (p) => invoke('report:gst', p),
    ratewise: (p) => invoke('report:ratewise', p),
    hsn: (p) => invoke('report:hsn', p),
    party: (p) => invoke('report:party', p),
    outstanding: (p) => invoke('report:outstanding', p),
    trial: (p) => invoke('report:trial', p),
    pl: (p) => invoke('report:pl', p),
    bs: (p) => invoke('report:bs', p),
    stock: () => invoke('report:stock'),
    stockval: (p) => invoke('report:stockval', p),
    ageing: (p) => invoke('report:ageing', p),
    brands: (p) => invoke('report:brands', p),
    cancelled: (p) => invoke('report:cancelled', p),
    table13: (p) => invoke('report:table13', p),
    cash: (p) => invoke('report:cash', p)
  },
  invoice: {
    preview: (p) => invoke('invoice:preview', p),
    pdf: (p) => invoke('invoice:pdf', p),
    print: (p) => invoke('invoice:print', p)
  },
  exportGstr1: (p) => invoke('export:gstr1', p),
  exportCsv: (p) => invoke('export:csv', p),
  phase5: {
    verify: () => invoke('phase5:verify'),
    backfill: () => invoke('phase5:backfill'),
    replenishment: () => invoke('phase5:replenishment'),
    search: (p) => invoke('phase5:search', p),
    ledger: (p) => invoke('phase5:ledger', p),
    views: (p) => invoke('phase5:views', p),
    saveView: (p) => invoke('phase5:saveView', p),
    deleteView: (p) => invoke('phase5:deleteView', p)
  },
  phase3: {
    tradeIn: (p) => invoke('phase3:tradeIn', p),
    lots: (p) => invoke('phase3:lots', p),
    register: () => invoke('phase3:register'),
    schemes: () => invoke('phase3:schemes'),
    saveScheme: (p) => invoke('phase3:saveScheme', p),
    warranty: (p) => invoke('phase3:warranty', p),
    claims: () => invoke('phase3:claims'),
    checklist: () => invoke('phase3:checklist'),
    settlementTypes: () => invoke('phase3:settlementTypes')
  },
  phase2: {
    priceOn: (p) => invoke('phase2:priceOn', p),
    rateOn: (p) => invoke('phase2:rateOn', p),
    priceHistory: (p) => invoke('phase2:priceHistory', p),
    rateHistory: () => invoke('phase2:rateHistory'),
    rateChange: (p) => invoke('phase2:rateChange', p),
    straddle: (p) => invoke('phase2:straddle', p),
    importPrices: (p) => invoke('phase2:importPrices', p)
  },
  compliance: {
    gates: (p) => invoke('compliance:gates', p),
    limits: () => invoke('compliance:limits')
  },
  backup: (p) => invoke('data:backup', p),
  snapshot: () => invoke('data:snapshot'),
  restore: (p) => invoke('data:restore', p),
  outlet: {
    list: () => invoke('outlet:list'),
    save: (p) => invoke('outlet:save', p),
    remove: (p) => invoke('outlet:delete', p)
  },
  openFolder: () => invoke('data:openfolder'),
  copy: (p) => invoke('clipboard:write', p),
  onNav: (cb) => ipcRenderer.on('nav', (_e, v) => cb(v))
});
