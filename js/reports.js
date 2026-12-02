// Sales reports: date-range filter, summary, top-items pie chart, item/day/bill tables, exports.
import { $, esc, money, toast, errText, ymd } from './util.js';
import { pieSvg, pieSlices } from './chart.js';
import { fetchOrders, STATUS } from './store.js';
import { exportXlsx, exportCsv, exportPdf, exportTxt, exportGoogleSheet } from './export.js';

const MAX_DAYS = 366;
const MAX_BILL_ROWS = 500;

let raw = [];          // orders as fetched for the period
let report = null;     // computed report for current filters
let range = null;      // { from: Date, to: Date } inclusive days
let wired = false;
let loadedOnce = false;

const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const fmtDay = (d) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const fmtTime = (d) => d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

function presetRange(preset) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  let from = new Date(today);
  let to = new Date(today);
  if (preset === 'yesterday') { from.setDate(from.getDate() - 1); to = new Date(from); }
  if (preset === '7d') from.setDate(from.getDate() - 6);
  if (preset === '30d') from.setDate(from.getDate() - 29);
  if (preset === 'month') from.setDate(1);
  if (preset === 'lastmonth') { from = new Date(today.getFullYear(), today.getMonth() - 1, 1); to = new Date(today.getFullYear(), today.getMonth(), 0); }
  return [from, to];
}

function applyPreset(preset) {
  if (preset === 'custom') return;
  const [from, to] = presetRange(preset);
  $('rpFrom').value = ymd(from);
  $('rpTo').value = ymd(to);
}

export function initReports() {
  if (wired) return;
  wired = true;
  applyPreset('today');

  $('rpPreset').onchange = (e) => { applyPreset(e.target.value); if (e.target.value !== 'custom') load(); };
  ['rpFrom', 'rpTo'].forEach((id) => { $(id).onchange = () => { $('rpPreset').value = 'custom'; }; });
  $('rpLoad').onclick = load;
  $('rpPay').onchange = () => { if (raw.length || loadedOnce) rebuild(); };
  $('rpMetric').onchange = () => { if (report) renderPie(); };
  $('rpSearch').oninput = () => { if (report) renderBills(); };

  // Load lazily the first time the Reports tab is opened (saves database reads).
  document.querySelector('[data-tab="reports"]').addEventListener('click', () => { if (!loadedOnce) load(); });

  const guard = (fn) => () => {
    if (!report) return toast('Load a report first', 'error');
    try { const r = fn(report); if (r?.catch) r.catch((e) => toast('Export failed: ' + errText(e), 'error', 8000)); }
    catch (e) { toast('Export failed: ' + errText(e), 'error', 8000); }
  };
  $('exXlsx').onclick = guard(exportXlsx);
  $('exCsv').onclick = guard(exportCsv);
  $('exPdf').onclick = guard(exportPdf);
  $('exTxt').onclick = guard(exportTxt);
  $('exSheets').onclick = guard(async (r) => {
    const btn = $('exSheets');
    btn.disabled = true; btn.textContent = 'Exporting…';
    try {
      const url = await exportGoogleSheet(r);
      $('rpSheetLink').innerHTML = `Google Sheet created: <a href="${esc(url)}" target="_blank" rel="noopener">Open sheet ↗</a>`;
      toast('Google Sheet created', 'ok');
    } finally {
      btn.disabled = false; btn.textContent = 'Google Sheets';
    }
  });
}

async function load() {
  const fromS = $('rpFrom').value;
  const toS = $('rpTo').value;
  if (!fromS || !toS) return toast('Pick both dates', 'error');
  const from = parseYmd(fromS);
  const to = parseYmd(toS);
  if (to < from) return toast('"To" date is before "From" date', 'error');
  const days = Math.round((to - from) / 864e5) + 1;
  if (days > MAX_DAYS) return toast('Pick a period of up to one year', 'error');

  const end = new Date(to); end.setDate(end.getDate() + 1);
  $('rpLoad').disabled = true;
  $('rpStatus').textContent = 'Loading…';
  try {
    raw = await fetchOrders(from, end);
    range = { from, to, days };
    loadedOnce = true;
    rebuild();
    $('rpStatus').textContent = '';
  } catch (e) {
    console.error('report', e);
    $('rpStatus').textContent = 'Could not load report: ' + errText(e);
  } finally {
    $('rpLoad').disabled = false;
  }
}

function rebuild() {
  report = buildReport(raw, range, $('rpPay').value);
  $('rpSheetLink').textContent = '';
  render();
}

/** Pure function: turns orders into every number the screen and exports need. */
export function buildReport(orders, { from, to, days }, payment = '') {
  const all = payment ? orders.filter((o) => o.payment === payment) : orders.slice();
  const valid = all.filter((o) => o.status !== STATUS.CANCELLED);
  const revenue = valid.reduce((s, o) => s + Number(o.total || 0), 0);

  const items = new Map();
  const byPay = {};
  const byType = {};
  const daily = new Map();
  let itemsSold = 0;

  for (const o of valid) {
    byPay[o.payment] = (byPay[o.payment] || 0) + o.total;
    byType[o.type] = (byType[o.type] || 0) + o.total;
    const key = ymd(o.createdAt);
    const d = daily.get(key) || { date: key, bills: 0, revenue: 0, items: 0 };
    d.bills += 1; d.revenue += o.total;
    for (const it of o.items || []) {
      const qty = Number(it.qty) || 0;
      const amt = qty * Number(it.price || 0);
      const row = items.get(it.name) || { name: it.name, qty: 0, revenue: 0, bills: 0 };
      row.qty += qty; row.revenue += amt; row.bills += 1;
      items.set(it.name, row);
      itemsSold += qty;
      d.items += qty;
    }
    daily.set(key, d);
  }

  const itemList = [...items.values()].sort((a, b) => b.qty - a.qty || b.revenue - a.revenue);
  itemList.forEach((x) => { x.share = revenue ? x.revenue / revenue : 0; });

  const label = days === 1 ? fmtDay(from) : fmtDay(from) + ' – ' + fmtDay(to);
  return {
    label, from, to, days, payment: payment || 'All',
    generatedAt: new Date(),
    bills: all,                       // every bill incl. cancelled, oldest first
    billCount: valid.length,
    cancelled: all.length - valid.length,
    revenue,
    avgBill: valid.length ? revenue / valid.length : 0,
    itemsSold,
    byPay, byType,
    items: itemList,
    daily: [...daily.values()].sort((a, b) => a.date.localeCompare(b.date))
  };
}

// ---------- Rendering ----------

function render() {
  renderCards(); renderPie(); renderItems(); renderDaily(); renderBills();
  $('rpTitle').textContent = 'Sales · ' + report.label + (report.payment !== 'All' ? ' · ' + report.payment : '');
}

function renderCards() {
  const r = report;
  const card = (label, value, sub = '') => `<div class="card"><div class="muted">${label}</div><div class="card-val">${value}</div>${sub ? `<div class="muted">${sub}</div>` : ''}</div>`;
  const pay = Object.entries(r.byPay).sort((a, b) => b[1] - a[1]).map(([k, v]) => esc(k) + ' ' + money(v)).join(' · ');
  const type = Object.entries(r.byType).sort((a, b) => b[1] - a[1]).map(([k, v]) => esc(k) + ' ' + money(v)).join(' · ');
  $('rpCards').innerHTML =
    card('Total sales', money(r.revenue), pay || 'No sales') +
    card('Bills', r.billCount, r.cancelled ? r.cancelled + ' cancelled' : '') +
    card('Average bill', money(r.avgBill)) +
    card('Items sold', r.itemsSold, type);
}

function renderPie() {
  const metric = $('rpMetric').value;
  const slices = pieSlices(report, metric);
  const total = slices.reduce((s, x) => s + x.value, 0);
  if (!total) { $('rpPie').innerHTML = '<p class="muted">No sales in this period.</p>'; return; }
  const fmt = (v) => (metric === 'revenue' ? money(v) : v + ' sold');
  $('rpPie').innerHTML = `<div class="pie-box">${pieSvg(slices)}<div class="pie-center"><b>${metric === 'revenue' ? money(total) : total}</b><span class="muted">${metric === 'revenue' ? 'sales' : 'items'}</span></div></div>
    <ul class="legend">${slices.map((s) => `<li><span class="sw" style="background:${s.color}"></span><span class="lg-name">${esc(s.label)}</span><span class="lg-val">${fmt(s.value)} · ${Math.round((s.value / total) * 100)}%</span></li>`).join('')}</ul>`;
}

function renderItems() {
  const r = report;
  $('rpItems').innerHTML = r.items.length
    ? `<table class="tbl"><thead><tr><th>#</th><th>Item</th><th class="num">Qty</th><th class="num">Sales</th><th class="num">Share</th></tr></thead><tbody>${
      r.items.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.name)}</td><td class="num">${x.qty}</td><td class="num">${money(x.revenue)}</td><td class="num">${(x.share * 100).toFixed(1)}%</td></tr>`).join('')
    }</tbody><tfoot><tr><td></td><td>Total</td><td class="num">${r.itemsSold}</td><td class="num">${money(r.revenue)}</td><td class="num">100%</td></tr></tfoot></table>`
    : '<p class="muted">No items sold in this period.</p>';
}

function renderDaily() {
  const r = report;
  $('rpDailyPanel').classList.toggle('hidden', r.days <= 1);
  if (r.days <= 1) return;
  const max = Math.max(1, ...r.daily.map((d) => d.revenue));
  $('rpDaily').innerHTML = r.daily.length
    ? `<table class="tbl"><thead><tr><th>Date</th><th class="num">Bills</th><th class="num">Items</th><th class="num">Sales</th><th class="bar-col"></th></tr></thead><tbody>${
      r.daily.map((d) => `<tr><td>${fmtDay(parseYmd(d.date))}</td><td class="num">${d.bills}</td><td class="num">${d.items}</td><td class="num">${money(d.revenue)}</td><td class="bar-col"><span class="bar" style="width:${Math.round((d.revenue / max) * 100)}%"></span></td></tr>`).join('')
    }</tbody></table>`
    : '<p class="muted">No sales in this period.</p>';
}

function renderBills() {
  const q = $('rpSearch').value.trim().toLowerCase();
  const list = report.bills.slice().reverse().filter((o) => !q
    || o.id.toLowerCase().includes(q)
    || (o.table || '').toLowerCase().includes(q)
    || (o.items || []).some((x) => x.name.toLowerCase().includes(q)));
  const shown = list.slice(0, MAX_BILL_ROWS);
  $('rpBillCount').textContent = list.length + ' bill' + (list.length === 1 ? '' : 's') + (list.length > MAX_BILL_ROWS ? ` (showing latest ${MAX_BILL_ROWS}; exports include all)` : '');
  $('rpBills').innerHTML = shown.length
    ? `<table class="tbl"><thead><tr><th>Bill no.</th><th>Date &amp; time</th><th>Type</th><th>Items</th><th>Payment</th><th>Status</th><th class="num">Total</th></tr></thead><tbody>${
      shown.map((o) => `<tr class="${o.status === STATUS.CANCELLED ? 'cancelled-row' : ''}"><td><b>${esc(o.id)}</b></td><td>${fmtTime(o.createdAt)}</td><td>${esc(o.type)}${o.table ? ' · ' + esc(o.table) : ''}</td><td>${(o.items || []).map((x) => esc(x.name) + ' × ' + Number(x.qty)).join(', ')}</td><td>${esc(o.payment)}</td><td>${esc(o.status)}</td><td class="num">${money(o.total)}</td></tr>`).join('')
    }</tbody></table>`
    : '<p class="muted">No bills match.</p>';
}
