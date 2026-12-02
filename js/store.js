// Data layer: every Firestore read/write goes through here.
import { db, auth } from './firebase.js';
import {
  collection, doc, onSnapshot, setDoc, addDoc, updateDoc, deleteDoc, getDoc, getDocs,
  runTransaction, query, orderBy, where, writeBatch, Timestamp
} from './sdk.js';
import { dayKey, withTimeout } from './util.js';

export const ORDER_TYPES = ['Dine-in', 'Takeaway', 'Delivery'];
export const PAYMENTS = ['UPI', 'Cash', 'Card', 'Unpaid'];
export const STATUS = { PREPARING: 'PREPARING', READY: 'READY', COLLECTED: 'COLLECTED', CANCELLED: 'CANCELLED' };

const DEFAULT_MENU = [
  { name: 'Veg Fried Rice', price: 120 }, { name: 'Chicken Fried Rice', price: 160 },
  { name: 'Masala Dosa', price: 70 }, { name: 'Tea', price: 15 },
  { name: 'Coffee', price: 25 }, { name: 'Veg Manchuria', price: 100 }
];

const me = () => (auth.currentUser?.email || '').toLowerCase();

/** Returns { email, role } if the user is on the staff list, null if not. Throws on network errors. */
export async function getStaff(email) {
  const snap = await getDoc(doc(db, 'staff', email));
  if (!snap.exists()) return null;
  return { email, role: snap.data().role === 'owner' ? 'owner' : 'staff' };
}

// ---------- Live subscriptions (each returns an unsubscribe function) ----------

export function watchMenu(onData, onError) {
  return onSnapshot(query(collection(db, 'menu'), orderBy('name')), (snap) => {
    onData(snap.docs.map((d) => ({ id: d.id, ...d.data() })), snap.metadata);
  }, onError);
}

function toOrder(d) {
  const o = d.data();
  return { ...o, id: d.id, createdAt: o.createdAt?.toDate ? o.createdAt.toDate() : new Date() };
}

export function watchOrders(hours, onData, onError) {
  const since = Timestamp.fromMillis(Date.now() - hours * 3600e3);
  const q = query(collection(db, 'orders'), where('createdAt', '>=', since), orderBy('createdAt'));
  return onSnapshot(q, { includeMetadataChanges: true }, (snap) => {
    onData(snap.docs.map(toOrder), snap.metadata);
  }, onError);
}

/** One-off fetch of orders created in [from, to). Used by reports. */
export async function fetchOrders(from, to) {
  const q = query(collection(db, 'orders'),
    where('createdAt', '>=', Timestamp.fromDate(from)),
    where('createdAt', '<', Timestamp.fromDate(to)),
    orderBy('createdAt'));
  const snap = await getDocs(q);
  return snap.docs.map(toOrder);
}

export function watchSettings(onData, onError) {
  return onSnapshot(doc(db, 'settings', 'store'), (snap) => {
    onData({ name: (snap.exists() && snap.data().name) || 'Restaurant' });
  }, onError);
}

// ---------- Menu & settings (owner only, enforced by rules) ----------

export function seedMenu() {
  const batch = writeBatch(db);
  DEFAULT_MENU.forEach((item) => batch.set(doc(collection(db, 'menu')), item));
  return batch.commit();
}

export function addMenuItem(name, price) {
  name = String(name || '').trim().slice(0, 80);
  price = Number(price);
  if (!name) throw new Error('Enter an item name');
  if (!Number.isFinite(price) || price < 0 || price > 100000) throw new Error('Enter a valid price');
  return addDoc(collection(db, 'menu'), { name, price: Math.round(price * 100) / 100 });
}

export const deleteMenuItem = (id) => deleteDoc(doc(db, 'menu', id));

export function saveStoreName(name) {
  name = String(name || '').trim().slice(0, 60) || 'Restaurant';
  return setDoc(doc(db, 'settings', 'store'), { name });
}

// ---------- Orders ----------

/**
 * Next order number for today, e.g. Q261202-007, shared across devices.
 * Falls back to a time-based number (Q261202-T143005A) when offline.
 */
async function nextOrderId() {
  const now = new Date();
  const day = dayKey(now);
  const ref = doc(db, 'counters', day);
  try {
    const seq = await withTimeout(runTransaction(db, async (t) => {
      const snap = await t.get(ref);
      const n = (snap.exists() ? snap.data().seq : 0) + 1;
      t.set(ref, { seq: n });
      return n;
    }), 5000, 'counter-timeout');
    return 'Q' + day + '-' + String(seq).padStart(3, '0');
  } catch (e) {
    console.warn('Order counter unavailable, using time-based number', e);
    const hhmmss = [now.getHours(), now.getMinutes(), now.getSeconds()].map((n) => String(n).padStart(2, '0')).join('');
    const tag = String.fromCharCode(65 + Math.floor(Math.random() * 26));
    return 'Q' + day + '-T' + hhmmss + tag;
  }
}

/**
 * Creates an order. Resolves as soon as the order number is assigned; `saved`
 * resolves when the server confirms (it stays pending while offline).
 */
export async function createOrder({ type, table, payment, items }) {
  if (!ORDER_TYPES.includes(type)) throw new Error('Invalid order type');
  if (!PAYMENTS.includes(payment)) throw new Error('Invalid payment mode');
  const clean = (items || [])
    .map((x) => ({ name: String(x.name).slice(0, 80), price: Number(x.price), qty: Math.floor(Number(x.qty)) }))
    .filter((x) => x.qty > 0 && Number.isFinite(x.price) && x.price >= 0);
  if (!clean.length) throw new Error('Add at least one item');
  const total = clean.reduce((s, x) => s + x.price * x.qty, 0);

  const id = await nextOrderId();
  const order = {
    type,
    table: String(table || '').trim().slice(0, 40),
    items: clean,
    total,
    payment,
    status: STATUS.PREPARING,
    acknowledged: false,
    createdAt: Timestamp.now(),
    createdBy: me()
  };
  const saved = setDoc(doc(db, 'orders', id), order);
  return { id, order, saved };
}

function patchOrder(id, patch) {
  return updateDoc(doc(db, 'orders', id), { ...patch, updatedAt: Timestamp.now(), updatedBy: me() });
}

export const markReady = (id) => patchOrder(id, { status: STATUS.READY, acknowledged: false });
export const acknowledge = (id) => patchOrder(id, { acknowledged: true });
export const markCollected = (id) => patchOrder(id, { status: STATUS.COLLECTED, acknowledged: true });
export const cancelOrder = (id) => patchOrder(id, { status: STATUS.CANCELLED, acknowledged: true });
