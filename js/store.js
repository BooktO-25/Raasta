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

/** Section order on the menu card; items within a section are listed by price. */
export const CATEGORY_ORDER = ['Beverages', 'Snacks', 'Maggi', 'Momos', 'Fries', 'Starters', 'Rice', 'Noodles', 'Pasta'];

/** Raasta Cafe menu card (Dec 2026), including the handwritten additions. */
export const RAASTA_MENU = [
  ...[['Irani Chai', 15], ['Special Tea', 25], ['Ginger Tea', 25], ['Lemon Tea', 25], ['Ginger Lemon Tea', 25], ['Green Tea', 25],
    ['Coffee', 25], ['Black Coffee', 25], ['Milk', 25], ['Boost / Horlicks', 30], ['Badam Milk', 30], ['Ragi Special', 40]].map(([name, price]) => ({ name, price, category: 'Beverages' })),
  ...[['Samosa (3 pcs)', 20], ['Malai Bun', 30], ['Cheese Corn Nuggets', 80]].map(([name, price]) => ({ name, price, category: 'Snacks' })),
  ...[['Classic Maggi', 50], ['Veg Maggi', 65], ['Cheese Loaded Maggi', 85]].map(([name, price]) => ({ name, price, category: 'Maggi' })),
  ...[['Mix Veg Fried Momos (6 pcs)', 90], ['Paneer Fried Momos (6 pcs)', 100], ['Corn & Cheese Momos (6 pcs)', 100]].map(([name, price]) => ({ name, price, category: 'Momos' })),
  ...[['French Fries', 80], ['Peri Peri Fries', 90], ['Cheese Loaded Fries', 100]].map(([name, price]) => ({ name, price, category: 'Fries' })),
  ...[['Crispy Corn', 100], ['Gobi Manchuria', 120], ['Pepper Mushroom', 140], ['Paneer Chilli', 150]].map(([name, price]) => ({ name, price, category: 'Starters' })),
  ...[['Veg Fried Rice', 90], ['Gobi Fried Rice', 120], ['Paneer Fried Rice', 140], ['Mushroom Fried Rice', 140], ['Kaju Fried Rice', 150]].map(([name, price]) => ({ name, price, category: 'Rice' })),
  ...[['Veg Noodles', 80], ['Gobi Noodles', 110], ['Paneer Noodles', 130], ['Kaju Noodles', 140], ['Mushroom Noodles', 140]].map(([name, price]) => ({ name, price, category: 'Noodles' })),
  ...[['Classic White Sauce Pasta', 100], ['Italian Red Sauce Pasta', 100], ['Cheese Loaded Pasta', 120]].map(([name, price]) => ({ name, price, category: 'Pasta' }))
];

// Items the first versions of the app seeded as a placeholder menu.
const SAMPLE_NAMES = ['Veg Fried Rice', 'Chicken Fried Rice', 'Masala Dosa', 'Tea', 'Coffee', 'Veg Manchuria'];
export const isSampleMenu = (menu) => menu.length > 0 && menu.every((m) => SAMPLE_NAMES.includes(m.name) && !m.category);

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

/** Deletes every current menu item and writes the given list in one atomic batch. */
export function replaceMenu(current, items = RAASTA_MENU) {
  const batch = writeBatch(db);
  current.forEach((m) => batch.delete(doc(db, 'menu', m.id)));
  items.forEach((item) => batch.set(doc(collection(db, 'menu')), item));
  return batch.commit();
}

export const seedMenu = () => replaceMenu([], RAASTA_MENU);

export function addMenuItem(name, price, category) {
  name = String(name || '').trim().slice(0, 80);
  category = String(category || '').trim().slice(0, 40);
  price = Number(price);
  if (!name) throw new Error('Enter an item name');
  if (!Number.isFinite(price) || price < 0 || price > 100000) throw new Error('Enter a valid price');
  const item = { name, price: Math.round(price * 100) / 100 };
  if (category) item.category = category;
  return addDoc(collection(db, 'menu'), item);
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
