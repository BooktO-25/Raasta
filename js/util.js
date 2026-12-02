export const $ = (id) => document.getElementById(id);

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

export const money = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });

/** Local date as YYYY-MM-DD (matches <input type=date>). */
export const ymd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');

/** Local-date key like 261202, used for daily order numbers. */
export function dayKey(d = new Date()) {
  return String(d.getFullYear()).slice(2) + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
}

export function isToday(date) {
  const now = new Date();
  return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
}

/** Short human-readable error text from a Firebase or JS error. */
export function errText(e) {
  if (!e) return 'Unknown error';
  if (e.code) return String(e.code).replace(/^[a-z-]+\//, '').replace(/-/g, ' ');
  return e.message || String(e);
}

export function toast(message, type = 'info', ms = 3500) {
  const box = $('toasts');
  if (!box) return;
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.textContent = message;
  box.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

/** Reject if the promise does not settle within ms. */
export function withTimeout(promise, ms, label = 'timeout') {
  let t;
  return Promise.race([
    promise,
    new Promise((_, reject) => { t = setTimeout(() => reject(new Error(label)), ms); })
  ]).finally(() => clearTimeout(t));
}
