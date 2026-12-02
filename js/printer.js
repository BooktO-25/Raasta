// Direct Bluetooth printing to ESC/POS thermal printers (Web Bluetooth, BLE).
// Works in Chrome/Edge on Android, Windows, macOS, ChromeOS, and in the Bluefy app on iPad/iPhone.
// Safari and every other iOS browser block Web Bluetooth, so those fall back to the print dialog.

// GATT services used by common BLE thermal printers. Web Bluetooth only exposes services listed here.
const SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb', // most generic ESC/POS printers (char 2af1)
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2', // common Chinese printer modules
  '49535343-fe7d-4ae5-8fa9-9fafd205e455', // ISSC/Microchip transparent UART
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '0000fee7-0000-1000-8000-00805f9b34fb',
  '0000ae30-0000-1000-8000-00805f9b34fb',
  '0000af30-0000-1000-8000-00805f9b34fb',
  '0000ff12-0000-1000-8000-00805f9b34fb'
];

const PREF_KEY = 'spaceq_printer_v1';
export const LOGO_URL = '/icons/receipt-logo.png';
const encoder = new TextEncoder();
/** Pause between the kitchen ticket and the customer bill when printing both. */
const GAP_MS = 5000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadPrefs() {
  const defaults = { width: 32, widthSet: false, onSave: 'both', logo: true, fallback: 'dialog', chunk: 100, deviceId: null, deviceName: '' };
  try {
    const saved = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
    if (saved.copies && !saved.onSave) saved.onSave = Number(saved.copies) === 2 ? 'both' : 'customer';
    delete saved.copies;
    if (!saved.widthSet) delete saved.width; // old builds saved 80 mm by default; most mobile printers are 58 mm
    return { ...defaults, ...saved };
  } catch { return defaults; }
}
export const prefs = loadPrefs();
export function savePrefs() { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch { /* storage unavailable */ } }

let device = null;
let channel = null;
const listeners = new Set();
const watched = new WeakSet();

export const btSupported = () => typeof navigator !== 'undefined' && 'bluetooth' in navigator;
export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function status() {
  return { supported: btSupported(), connected: Boolean(channel && device?.gatt?.connected), name: device?.name || prefs.deviceName || '', remembered: Boolean(prefs.deviceId) };
}
export function onStatus(fn) { listeners.add(fn); fn(status()); }
const emit = () => listeners.forEach((fn) => fn(status()));

export function helpText() {
  if (!btSupported()) {
    return isIOS()
      ? 'This browser can’t use Bluetooth: Apple blocks it in Safari and Chrome on iPad/iPhone. For direct printing, install the free “Bluefy – Web BLE Browser” app and open spaceq-pos.vercel.app in it. Until then, the print dialog is used.'
      : 'This browser can’t use Bluetooth. Use Chrome or Edge (Android, Windows, Mac, Chromebook) for direct printing. Until then, the print dialog is used.';
  }
  return 'Turn the printer on, tap “Connect printer” and choose it from the list. The printer must support Bluetooth Low Energy (BLE); printers with only classic Bluetooth can’t be used from a browser.';
}

async function findChannel(server) {
  const services = await server.getPrimaryServices();
  let fallback = null;
  for (const s of services) {
    for (const c of await s.getCharacteristics()) {
      if (c.properties.writeWithoutResponse) return c;
      if (c.properties.write && !fallback) fallback = c;
    }
  }
  if (fallback) return fallback;
  throw new Error('This device has no print channel the app recognises. Is it a BLE ESC/POS thermal printer?');
}

async function attach(d) {
  device = d;
  if (!watched.has(d)) {
    watched.add(d);
    d.addEventListener('gattserverdisconnected', () => { channel = null; emit(); });
  }
  const server = await d.gatt.connect();
  channel = await findChannel(server);
  prefs.deviceId = d.id;
  prefs.deviceName = d.name || 'Bluetooth printer';
  savePrefs();
  emit();
}

/** Opens the browser's device picker. Must be called from a tap. */
export async function connect() {
  if (!btSupported()) throw new Error(helpText());
  const d = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES });
  await attach(d);
}

/** Reconnects to the current or remembered printer without showing the picker, when the browser allows it. */
export async function reconnect() {
  if (channel && device?.gatt?.connected) return true;
  if (device) {
    try { await attach(device); return true; } catch (e) { console.warn('reconnect', e); }
  }
  if (prefs.deviceId && navigator.bluetooth?.getDevices) {
    try {
      const d = (await navigator.bluetooth.getDevices()).find((x) => x.id === prefs.deviceId);
      if (d) { await attach(d); return true; }
    } catch (e) { console.warn('getDevices', e); }
  }
  return false;
}

export function forget() {
  try { device?.gatt?.disconnect(); } catch { /* already gone */ }
  device = null; channel = null;
  prefs.deviceId = null; prefs.deviceName = '';
  savePrefs();
  emit();
}

async function write(bytes) {
  if (!(await reconnect())) throw new Error('Printer not connected. Tap “Connect printer”.');
  const size = Math.max(20, Number(prefs.chunk) || 100);
  for (let i = 0; i < bytes.length; i += size) {
    const part = bytes.slice(i, i + size);
    if (channel.properties.writeWithoutResponse && channel.writeValueWithoutResponse) {
      await channel.writeValueWithoutResponse(part);
      await sleep(20); // give slow printers time to drain their buffer
    } else if (channel.writeValueWithResponse) {
      await channel.writeValueWithResponse(part);
    } else {
      await channel.writeValue(part);
    }
  }
}

// ---------- ESC/POS ticket ----------

/** Thermal printers only know ASCII reliably: strip accents, swap ₹ for Rs., drop anything else. */
export function ascii(s) {
  return String(s ?? '')
    .replace(/₹/g, 'Rs.')
    .replace(/[\u00a0\u2000-\u200b\u202f]/g, ' ')
    .replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, '-').replace(/\u00d7/g, 'x')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e\n]/g, '');
}

const rs = (n) => 'Rs.' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });

function wrap(text, width) {
  const words = ascii(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (let w of words) {
    while (w.length > width) { if (cur) { lines.push(cur); cur = ''; } lines.push(w.slice(0, width)); w = w.slice(width); }
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= width) cur += ' ' + w;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}

export class EscPos {
  constructor(width = 48) { this.width = width; this.parts = []; }
  raw(...b) { this.parts.push(Uint8Array.from(b)); return this; }
  text(s) { this.parts.push(encoder.encode(ascii(s))); return this; }
  line(s = '') { return this.text(s + '\n'); }
  init() { return this.raw(0x1b, 0x40); }
  align(n) { return this.raw(0x1b, 0x61, n); }
  left() { return this.align(0); }
  center() { return this.align(1); }
  bold(on) { return this.raw(0x1b, 0x45, on ? 1 : 0); }
  size(w = 1, h = w) { return this.raw(0x1d, 0x21, ((w - 1) << 4) | (h - 1)); }
  rule(ch = '-') { return this.line(ch.repeat(this.width)); }
  feed(n = 1) { return this.raw(0x1b, 0x64, n); }
  image(bytes) { if (bytes?.length) this.parts.push(bytes); return this; }
  cut() { return this.raw(0x1d, 0x56, 0x42, 0x00); }
  /** Left text and right-aligned amount on one line; long left text wraps. */
  lr(left, right, width = this.width) {
    right = ascii(right);
    const lines = wrap(left, Math.max(8, width - right.length - 1));
    lines.forEach((l, i) => {
      if (i === lines.length - 1) this.line(l + ' '.repeat(Math.max(1, width - l.length - right.length)) + right);
      else this.line(l);
    });
    return this;
  }
  bytes() {
    const total = this.parts.reduce((s, p) => s + p.length, 0);
    const out = new Uint8Array(total);
    let o = 0;
    for (const p of this.parts) { out.set(p, o); o += p.length; }
    return out;
  }
}

const concat = (parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

/** RGBA pixels → ESC/POS raster image (GS v 0), sent in 128-row bands so small printer buffers cope. */
export function rasterFromPixels(px, w, h) {
  const bpr = Math.ceil(w / 8);
  const parts = [];
  for (let y0 = 0; y0 < h; y0 += 128) {
    const rows = Math.min(128, h - y0);
    const data = new Uint8Array(bpr * rows);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < w; x++) {
        const i = ((y0 + y) * w + x) * 4;
        const lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
        if (px[i + 3] > 127 && lum < 128) data[y * bpr + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
    parts.push(Uint8Array.from([0x1d, 0x76, 0x30, 0x00, bpr & 255, bpr >> 8, rows & 255, rows >> 8]), data);
  }
  return concat(parts);
}

const logoCache = new Map();
/** Loads the receipt logo and converts it to printer dots for the given paper width. */
export function logoRaster(paperChars) {
  const dots = paperChars >= 48 ? 352 : 240; // 80 mm ≈ 576 dots wide, 58 mm ≈ 384
  if (!logoCache.has(dots)) {
    const job = (async () => {
      const img = new Image();
      img.src = LOGO_URL;
      await img.decode();
      const w = dots;
      const h = Math.round((img.naturalHeight * w) / img.naturalWidth);
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      return rasterFromPixels(ctx.getImageData(0, 0, w, h).data, w, h);
    })();
    job.catch(() => logoCache.delete(dots));
    logoCache.set(dots, job);
  }
  return logoCache.get(dots);
}

const when = (d) => d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' });
const shortNo = (id) => String(id).split('-').pop();
const amt = (n) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const centerPad = (s, w) => { s = ascii(s); const l = Math.max(0, Math.floor((w - s.length) / 2)); return ' '.repeat(l) + s; };
/** Vintage divider:  ~~~~~~~~~~~~  *  ~~~~~~~~~~~~ */
const flourish = (w) => { const side = Math.max(2, Math.floor((w - 5) / 2)); return '~'.repeat(side) + '  *  ' + '~'.repeat(side); };

/** Three columns: item name (wraps), qty, amount. */
function itemRow(p, name, qty, total) {
  const qW = 4; const aW = 8; const nW = p.width - qW - aW;
  const lines = wrap(name, nW);
  lines.forEach((l, i) => {
    if (i === 0) p.line(l.padEnd(nW) + String(qty).padStart(qW) + amt(total).padStart(aW));
    else p.line('  ' + l);
  });
}

/** Customer bill: logo, one-line order info, item table, total. */
export function buildCustomerBill(order, { store = 'Restaurant', width = 32, logo = null, printedAt = new Date() } = {}) {
  const p = new EscPos(width);
  const meta = [order.type, order.table, when(printedAt)].filter(Boolean).join(' | ');
  p.init().center();
  if (logo?.length) p.image(logo);
  else p.bold(true).size(2).line(store).size(1).bold(false);
  p.line(flourish(width));
  if (order.status === 'CANCELLED') p.bold(true).line('** CANCELLED **').bold(false);
  p.bold(true).size(1, 2).line('Order #' + shortNo(order.id)).size(1).bold(false);
  p.line(meta);
  p.left().rule();
  const nW = width - 12;
  p.bold(true).line('Item'.padEnd(nW) + 'Qty'.padStart(4) + 'Amt'.padStart(8)).bold(false);
  for (const it of order.items || []) itemRow(p, it.name, it.qty, it.price * it.qty);
  p.rule();
  p.bold(true).size(1, 2).lr('TOTAL', rs(order.total)).size(1).bold(false);
  p.lr('Paid by', order.payment);
  p.center().line(flourish(width));
  p.line('Thank you, visit again!');
  p.feed(3).cut();
  return p.bytes();
}

/** Kitchen ticket (KOT): order number, table, items in tall bold text. No prices. */
export function buildKitchenTicket(order, { width = 32, printedAt = new Date() } = {}) {
  const p = new EscPos(width);
  const count = (order.items || []).reduce((n, it) => n + Number(it.qty || 0), 0);
  p.init().center();
  p.bold(true).size(2).line('KOT #' + shortNo(order.id)).size(1);
  p.line([order.type, order.table].filter(Boolean).join(' | ')).bold(false);
  p.line(when(printedAt));
  if (order.status === 'CANCELLED') p.bold(true).size(1, 2).line('** CANCELLED **').size(1).bold(false);
  p.left().rule('=');
  p.bold(true).size(1, 2);
  for (const it of order.items || []) {
    wrap(`${it.qty} x ${it.name}`, width).forEach((l, i) => p.line(i ? '    ' + l : l));
  }
  p.size(1).bold(false).rule('=');
  p.line(centerPad(count + (count === 1 ? ' item' : ' items'), width));
  p.feed(3).cut();
  return p.bytes();
}

/**
 * Prints on the Bluetooth printer. kind: 'customer' | 'kitchen' | 'both'. Throws if it can't.
 * The kitchen ticket prints first so the kitchen can start while the bill is handed over.
 */
export async function printOrder(order, store, kind = 'both') {
  const width = Number(prefs.width) || 32;
  if (kind === 'kitchen' || kind === 'both') await write(buildKitchenTicket(order, { width }));
  if (kind === 'both') await sleep(GAP_MS); // time to tear off the kitchen ticket
  if (kind === 'customer' || kind === 'both') {
    let logo = null;
    if (prefs.logo) { try { logo = await logoRaster(width); } catch (e) { console.warn('logo', e); } }
    await write(buildCustomerBill(order, { store, width, logo }));
  }
}

export async function testPrint(store) {
  const sample = { id: 'TEST-001', type: 'Dine-in', table: 'T1', payment: 'UPI', status: 'PREPARING', total: 155,
    items: [{ name: 'Masala Dosa', price: 70, qty: 2 }, { name: 'Tea', price: 15, qty: 1 }] };
  await printOrder(sample, store, 'customer');
}
