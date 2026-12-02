// Report exports: Excel (.xlsx), CSV, PDF (print → Save as PDF), TXT and Google Sheets.
import { $, esc, money, ymd } from './util.js';
import { pieSvg, pieSlices } from './chart.js';
import { auth } from './firebase.js';
import { GoogleAuthProvider, reauthenticateWithPopup } from './sdk.js';

const SHEETJS_URL = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs';
const SHEETS_SCOPE = 'https://www.googleapis.com/auth/drive.file';

// ---------- Shared table data ----------

const dt = (d) => d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const itemsText = (o) => (o.items || []).map((x) => `${x.name} x${x.qty}`).join(', ');

function baseName(r) {
  const a = ymd(r.from); const b = ymd(r.to);
  return 'spaceq-sales-' + (a === b ? a : a + '_to_' + b) + (r.payment !== 'All' ? '-' + r.payment.toLowerCase() : '');
}

export function tables(r) {
  const summary = [
    ['SpaceQ POS — Sales report'],
    ['Period', r.label],
    ['Payment filter', r.payment],
    ['Generated', dt(r.generatedAt)],
    [],
    ['Total sales (₹)', r.revenue],
    ['Bills', r.billCount],
    ['Cancelled bills', r.cancelled],
    ['Average bill (₹)', Math.round(r.avgBill * 100) / 100],
    ['Items sold', r.itemsSold],
    [],
    ['Sales by payment mode', '₹'],
    ...Object.entries(r.byPay).sort((a, b) => b[1] - a[1]),
    [],
    ['Sales by order type', '₹'],
    ...Object.entries(r.byType).sort((a, b) => b[1] - a[1])
  ];
  const items = [['Rank', 'Item', 'Qty sold', 'Sales (₹)', 'Share of sales (%)', 'Bills containing item'],
    ...r.items.map((x, i) => [i + 1, x.name, x.qty, x.revenue, Math.round(x.share * 1000) / 10, x.bills])];
  const daily = [['Date', 'Bills', 'Items sold', 'Sales (₹)'], ...r.daily.map((d) => [d.date, d.bills, d.items, d.revenue])];
  const bills = [['Bill no.', 'Date & time', 'Order type', 'Table / token', 'Items', 'Payment', 'Status', 'Total (₹)', 'Created by'],
    ...r.bills.map((o) => [o.id, dt(o.createdAt), o.type, o.table || '', itemsText(o), o.payment, o.status, o.total, o.createdBy || ''])];
  return { summary, items, daily, bills };
}

function download(content, filename, type) {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// ---------- CSV ----------

const csvCell = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
const toCsv = (rows) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n');

export function exportCsv(r) {
  const t = tables(r);
  const parts = [toCsv(t.summary), 'ITEM-WISE SALES\r\n' + toCsv(t.items)];
  if (r.days > 1) parts.push('DAY-WISE SALES\r\n' + toCsv(t.daily));
  parts.push('BILLS\r\n' + toCsv(t.bills));
  // BOM so Excel opens ₹ and Telugu text correctly.
  download('﻿' + parts.join('\r\n\r\n'), baseName(r) + '.csv', 'text/csv;charset=utf-8');
}

// ---------- Excel ----------

let xlsxLib = null;
export async function exportXlsx(r) {
  if (!xlsxLib) {
    try { xlsxLib = await import(SHEETJS_URL); }
    catch (e) {
      console.warn('SheetJS failed to load, falling back to CSV', e);
      exportCsv(r);
      throw new Error('Excel library could not load (offline?). Downloaded CSV instead, which Excel can open');
    }
  }
  const XLSX = xlsxLib;
  const t = tables(r);
  const wb = XLSX.utils.book_new();
  const add = (rows, name, widths) => {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = widths.map((w) => ({ wch: w }));
    XLSX.utils.book_append_sheet(wb, ws, name);
  };
  add(t.summary, 'Summary', [26, 30]);
  add(t.items, 'Items', [6, 28, 10, 12, 16, 18]);
  if (r.days > 1) add(t.daily, 'Daily', [12, 8, 10, 12]);
  add(t.bills, 'Bills', [16, 20, 10, 12, 50, 9, 11, 10, 26]);
  XLSX.writeFile(wb, baseName(r) + '.xlsx');
}

// ---------- TXT ----------

export function exportTxt(r) {
  const W = 64;
  const line = '-'.repeat(W);
  const lr = (l, rgt) => { l = String(l); rgt = String(rgt); return l + ' '.repeat(Math.max(1, W - l.length - rgt.length)) + rgt; };
  const out = [
    'SPACEQ POS — SALES REPORT', line,
    lr('Period', r.label), lr('Payment filter', r.payment), lr('Generated', dt(r.generatedAt)), line,
    lr('Total sales', money(r.revenue)), lr('Bills', r.billCount), lr('Cancelled', r.cancelled),
    lr('Average bill', money(r.avgBill)), lr('Items sold', r.itemsSold), line,
    'BY PAYMENT MODE', ...Object.entries(r.byPay).map(([k, v]) => lr('  ' + k, money(v))), line,
    'ITEM-WISE SALES', ...r.items.map((x, i) => lr(`${String(i + 1).padStart(2)}. ${x.name} x${x.qty}`, money(x.revenue)))
  ];
  if (r.days > 1) out.push(line, 'DAY-WISE SALES', ...r.daily.map((d) => lr(`  ${d.date}  (${d.bills} bills)`, money(d.revenue))));
  out.push(line, 'BILLS');
  for (const o of r.bills) {
    out.push(lr(`${o.id}  ${dt(o.createdAt)}  ${o.payment}${o.status === 'CANCELLED' ? '  [CANCELLED]' : ''}`, money(o.total)));
    out.push('    ' + itemsText(o));
  }
  out.push(line);
  download(out.join('\r\n'), baseName(r) + '.txt', 'text/plain;charset=utf-8');
}

// ---------- PDF (browser print → Save as PDF) ----------

export function exportPdf(r) {
  const t = tables(r);
  const table = (rows, numCols = []) => `<table class="tbl"><thead><tr>${rows[0].map((h, i) => `<th class="${numCols.includes(i) ? 'num' : ''}">${esc(h)}</th>`).join('')}</tr></thead><tbody>${
    rows.slice(1).map((row) => `<tr>${row.map((c, i) => `<td class="${numCols.includes(i) ? 'num' : ''}">${esc(typeof c === 'number' && numCols.includes(i) ? c.toLocaleString('en-IN') : c)}</td>`).join('')}</tr>`).join('')
  }</tbody></table>`;
  const slices = pieSlices(r, 'qty');
  const total = slices.reduce((s, x) => s + x.value, 0);
  $('reportPrint').innerHTML = `
    <h1>Sales report</h1>
    <p>${esc(r.label)} · Payment: ${esc(r.payment)} · Generated ${esc(dt(r.generatedAt))}</p>
    <div class="cards">
      <div class="card"><div>Total sales</div><b>${money(r.revenue)}</b></div>
      <div class="card"><div>Bills</div><b>${r.billCount}</b></div>
      <div class="card"><div>Average bill</div><b>${money(r.avgBill)}</b></div>
      <div class="card"><div>Items sold</div><b>${r.itemsSold}</b></div>
    </div>
    <p>${Object.entries(r.byPay).map(([k, v]) => esc(k) + ' ' + money(v)).join(' · ')}${r.cancelled ? ' · ' + r.cancelled + ' cancelled' : ''}</p>
    ${total ? `<h2>Top-selling items (by quantity)</h2><div class="print-pie">${pieSvg(slices, 180)}<ul class="legend">${slices.map((s) => `<li><span class="sw" style="background:${s.color}"></span>${esc(s.label)} — ${s.value} (${Math.round((s.value / total) * 100)}%)</li>`).join('')}</ul></div>` : ''}
    <h2>Item-wise sales</h2>${table(t.items, [0, 2, 3, 4, 5])}
    ${r.days > 1 ? '<h2>Day-wise sales</h2>' + table(t.daily, [1, 2, 3]) : ''}
    <h2>Bills (${r.bills.length})</h2>${table(t.bills.map((row) => row.slice(0, 8)), [7])}`;
  document.body.classList.add('print-report');
  const done = () => { document.body.classList.remove('print-report'); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
  setTimeout(done, 1000);
}

// ---------- Google Sheets ----------

let cachedToken = null;
let tokenExpires = 0;

/** Ask Google for permission to create files in the user's Drive (only files this app creates). */
async function googleToken() {
  if (cachedToken && Date.now() < tokenExpires) return cachedToken;
  const p = new GoogleAuthProvider();
  p.addScope(SHEETS_SCOPE);
  p.setCustomParameters({ login_hint: auth.currentUser?.email || '' });
  const result = await reauthenticateWithPopup(auth.currentUser, p);
  const cred = GoogleAuthProvider.credentialFromResult(result);
  if (!cred?.accessToken) throw new Error('Google did not grant Sheets access');
  cachedToken = cred.accessToken;
  tokenExpires = Date.now() + 50 * 60 * 1000;
  return cachedToken;
}

async function gapi(url, token, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) { cachedToken = null; }
    const msg = data?.error?.message || res.statusText;
    if (/has not been used|is disabled|SERVICE_DISABLED/i.test(msg)) {
      throw new Error('Google Sheets API is not enabled for this Firebase project. Enable it at console.cloud.google.com → APIs & Services → Library → Google Sheets API, then try again');
    }
    throw new Error(msg);
  }
  return data;
}

export async function exportGoogleSheet(r) {
  const token = await googleToken(); // must run first so the popup opens from the tap
  const t = tables(r);
  const sheets = [['Summary', t.summary], ['Items', t.items], ...(r.days > 1 ? [['Daily', t.daily]] : []), ['Bills', t.bills]];

  const created = await gapi('https://sheets.googleapis.com/v4/spreadsheets', token, {
    properties: { title: 'SpaceQ sales — ' + r.label + (r.payment !== 'All' ? ' — ' + r.payment : ''), locale: 'en_IN' },
    sheets: sheets.map(([title]) => ({ properties: { title, gridProperties: { frozenRowCount: title === 'Summary' ? 0 : 1 } } }))
  });
  const id = created.spreadsheetId;

  await gapi(`https://sheets.googleapis.com/v4/spreadsheets/${id}/values:batchUpdate`, token, {
    valueInputOption: 'RAW',
    data: sheets.map(([title, rows]) => ({ range: `'${title}'!A1`, values: rows.map((row) => (row.length ? row : [''])) }))
  });

  // Bold header rows and auto-size columns.
  const requests = [];
  created.sheets.forEach((s) => {
    const sheetId = s.properties.sheetId;
    requests.push({ repeatCell: { range: { sheetId, startRowIndex: 0, endRowIndex: 1 }, cell: { userEnteredFormat: { textFormat: { bold: true } } }, fields: 'userEnteredFormat.textFormat.bold' } });
    requests.push({ autoResizeDimensions: { dimensions: { sheetId, dimension: 'COLUMNS', startIndex: 0, endIndex: 10 } } });
  });
  await gapi(`https://sheets.googleapis.com/v4/spreadsheets/${id}:batchUpdate`, token, { requests }).catch((e) => console.warn('format', e));

  return created.spreadsheetUrl;
}
