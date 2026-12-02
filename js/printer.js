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
const encoder = new TextEncoder();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadPrefs() {
  const defaults = { width: 48, copies: 1, fallback: 'dialog', chunk: 100, deviceId: null, deviceName: '' };
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(PREF_KEY) || '{}') }; } catch { return defaults; }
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

export function buildTicket(order, { store = 'Restaurant', width = 48, copyLabel = '', printedAt = new Date() } = {}) {
  const p = new EscPos(width);
  const shortNo = String(order.id).split('-').pop();
  p.init().center();
  p.bold(true).size(2).line(store).size(1).bold(false);
  if (copyLabel) p.line(copyLabel);
  p.line(order.status === 'CANCELLED' ? '*** CANCELLED ***' : 'KITCHEN ORDER / BILL');
  p.feed(1).bold(true).size(2).line('Order #' + shortNo).size(1).bold(false);
  p.line(order.id);
  p.line(printedAt.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }));
  p.line(order.type + (order.table ? ' - ' + order.table : ''));
  p.left().rule();
  for (const it of order.items || []) p.lr(`${it.name} x${it.qty}`, rs(it.price * it.qty));
  p.rule();
  p.bold(true).size(1, 2).lr('TOTAL', rs(order.total)).size(1).bold(false);
  p.lr('Payment', order.payment);
  p.rule();
  p.center().line('Thank you! Visit again.');
  p.feed(4).cut();
  return p.bytes();
}

/** Prints the order on the Bluetooth printer (1 or 2 copies). Throws if it can't. */
export async function printOrder(order, store) {
  const copies = Number(prefs.copies) === 2 ? ['KITCHEN COPY', 'CUSTOMER COPY'] : [''];
  for (const label of copies) {
    await write(buildTicket(order, { store, width: Number(prefs.width) || 48, copyLabel: label }));
  }
}

export async function testPrint(store) {
  const p = new EscPos(Number(prefs.width) || 48);
  p.init().center().bold(true).size(2).line(store || 'SpaceQ POS').size(1).bold(false)
    .line('Printer test').line(new Date().toLocaleString('en-IN')).left().rule()
    .lr('Masala Dosa x2', 'Rs.140').lr('Tea x1', 'Rs.15').rule()
    .bold(true).lr('TOTAL', 'Rs.155').bold(false)
    .center().line('If this looks right, you are set.').feed(4).cut();
  await write(p.bytes());
}
