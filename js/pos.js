// Billing, kitchen and admin screens.
import { $, esc, money, toast, errText, isToday } from './util.js';
import {
  STATUS, createOrder, markReady, acknowledge, markCollected, cancelOrder,
  addMenuItem, deleteMenuItem, saveStoreName, seedMenu, replaceMenu, isSampleMenu, CATEGORY_ORDER, RAASTA_MENU
} from './store.js';
import * as printer from './printer.js';
import { FEATURES } from './features.js';

const state = { menu: [], orders: [], store: 'Restaurant', cart: new Map(), role: 'staff', filter: 'active', seeded: false, cat: 'All' };
let wired = false;

export function initPos({ role }) {
  state.role = role;
  document.querySelectorAll('[data-owner-only]').forEach((el) => el.classList.toggle('hidden', role !== 'owner'));
  if (FEATURES.kitchen) document.querySelectorAll('button[data-feature="kitchen"], label[data-feature="kitchen"]').forEach((el) => el.classList.remove('hidden'));
  if (!wired) { wire(); wired = true; }
  renderAll();
}

export function setMenu(menu, meta) {
  state.menu = menu;
  // Prune cart lines for items that no longer exist.
  for (const name of state.cart.keys()) if (!menu.some((m) => m.name === name)) state.cart.delete(name);
  if (state.role === 'owner' && !meta.fromCache && !state.seeded) {
    if (!menu.length) {
      state.seeded = true;
      seedMenu().catch((e) => console.error('seed', e));
    } else if (isSampleMenu(menu)) {
      // Swap the old placeholder items for the real Raasta menu card, once.
      state.seeded = true;
      replaceMenu(menu, RAASTA_MENU).then(() => toast('Raasta menu loaded (' + RAASTA_MENU.length + ' items)', 'ok'))
        .catch((e) => console.error('replace menu', e));
    }
  }
  renderMenu(); renderCart();
}

export function setOrders(orders) { state.orders = orders; renderOrders(); }

export function setStore({ name }) {
  state.store = name;
  if (document.activeElement !== $('storeName')) $('storeName').value = name;
}

// ---------- Rendering ----------

function renderAll() { renderMenu(); renderCart(); renderOrders(); }

const catOf = (m) => m.category || 'Other';
const catRank = (c) => { const i = CATEGORY_ORDER.indexOf(c); return i < 0 ? CATEGORY_ORDER.length : i; };

/** Menu in card order: section, then price, then name. */
function sortedMenu() {
  return state.menu.slice().sort((a, b) => catRank(catOf(a)) - catRank(catOf(b)) || catOf(a).localeCompare(catOf(b)) || a.price - b.price || a.name.localeCompare(b.name));
}

function categories() {
  return [...new Set(sortedMenu().map(catOf))];
}

const tile = (x) => `<button class="item" data-add="${esc(x.name)}"><b>${esc(x.name)}</b><span class="muted">${money(x.price)}</span></button>`;

function renderMenu() {
  const menu = sortedMenu();
  const cats = categories();
  if (state.cat !== 'All' && !cats.includes(state.cat)) state.cat = 'All';
  $('menuCats').innerHTML = cats.length > 1
    ? ['All', ...cats].map((c) => `<button class="chip ${c === state.cat ? 'active' : ''}" data-cat="${esc(c)}" role="tab" aria-selected="${c === state.cat}">${esc(c)}</button>`).join('')
    : '';

  if (!menu.length) {
    $('menuGrid').innerHTML = '<p class="muted">No menu items yet.' + (state.role === 'owner' ? ' Add some in Menu setup.' : ' Ask the owner to add items.') + '</p>';
  } else if (state.cat === 'All' && cats.length > 1) {
    $('menuGrid').innerHTML = cats.map((c) => `<h4 class="cat-head">${esc(c)}</h4>` + menu.filter((m) => catOf(m) === c).map(tile).join('')).join('');
  } else {
    $('menuGrid').innerHTML = menu.filter((m) => state.cat === 'All' || catOf(m) === state.cat).map(tile).join('');
  }

  $('catList').innerHTML = [...new Set([...CATEGORY_ORDER, ...cats.filter((c) => c !== 'Other')])].map((c) => `<option value="${esc(c)}">`).join('');
  $('menuManage').innerHTML = cats.map((c) => `<h4 class="cat-head">${esc(c)}</h4>` + menu.filter((m) => catOf(m) === c).map((x) =>
    `<div class="line"><span>${esc(x.name)} · ${money(x.price)}</span><button class="danger" data-del="${esc(x.id)}" data-name="${esc(x.name)}">Delete</button></div>`
  ).join('')).join('');
}

function cartLines() {
  return state.menu.filter((x) => state.cart.get(x.name) > 0).map((x) => ({ ...x, qty: state.cart.get(x.name) }));
}

function renderCart() {
  const lines = cartLines();
  $('cart').innerHTML = lines.length
    ? lines.map((x) => `<div class="line"><div><b>${esc(x.name)}</b><div class="muted">${money(x.price)} each</div></div>
        <div class="qty"><button class="secondary" data-minus="${esc(x.name)}" aria-label="Remove one">−</button><b>${x.qty}</b><button data-plus="${esc(x.name)}" aria-label="Add one">+</button></div></div>`).join('')
    : '<p class="muted">Select menu items to start.</p>';
  $('total').textContent = money(lines.reduce((s, x) => s + x.price * x.qty, 0));
  $('placeOrder').disabled = !lines.length;
}

function orderActions(o) {
  const b = [];
  if (o.status === STATUS.PREPARING) {
    b.push(`<button data-act="ready" data-id="${esc(o.id)}">Mark ready & announce</button>`);
    b.push(`<button data-act="cancel" data-id="${esc(o.id)}" class="secondary">Cancel</button>`);
  }
  if (o.status === STATUS.READY && !o.acknowledged) b.push(`<button data-act="ack" data-id="${esc(o.id)}" class="secondary">Acknowledge</button>`);
  if (o.status === STATUS.READY) b.push(`<button data-act="collected" data-id="${esc(o.id)}" class="secondary">Collected</button>`);
  b.push(`<button data-act="print-kitchen" data-id="${esc(o.id)}" class="secondary">Print KOT</button>`);
  b.push(`<button data-act="print-customer" data-id="${esc(o.id)}" class="secondary">Print bill</button>`);
  return b.join('');
}

const PILL = { READY: 'ready', PREPARING: 'prep', COLLECTED: 'done', CANCELLED: 'cancelled' };

function renderOrders() {
  const active = (o) => o.status === STATUS.PREPARING || o.status === STATUS.READY;
  const list = state.orders.filter((o) => state.filter === 'all' || active(o)).slice().reverse();
  $('ordersList').innerHTML = list.map((o) => `<div class="order">
      <div class="order-head"><b>${esc(o.id)}</b><span class="pill ${PILL[o.status] || ''}">${esc(o.status)}</span></div>
      <div class="muted">${o.createdAt.toLocaleString()} · ${esc(o.type)}${o.table ? ' · ' + esc(o.table) : ''} · ${money(o.total)} · ${esc(o.payment)}</div>
      <p>${(o.items || []).map((x) => esc(x.name) + ' × ' + Number(x.qty)).join(', ')}</p>
      <div class="actions">${orderActions(o)}</div></div>`).join('')
    || `<p class="muted">${state.filter === 'all' ? 'No orders in the last 48 hours.' : 'No active orders.'}</p>`;

  const today = state.orders.filter((o) => isToday(o.createdAt) && o.status !== STATUS.CANCELLED);
  const byPay = {};
  today.forEach((o) => { byPay[o.payment] = (byPay[o.payment] || 0) + o.total; });
  $('todaySummary').innerHTML = `<b>Today:</b> ${today.length} orders · ${money(today.reduce((s, o) => s + o.total, 0))}`
    + (Object.keys(byPay).length ? ' <span class="muted">(' + Object.entries(byPay).map(([k, v]) => esc(k) + ' ' + money(v)).join(' · ') + ')</span>' : '');
}

const LOGO = new Image();
LOGO.src = printer.LOGO_URL; // preload so it is ready when the print dialog opens

function customerHtml(o) {
  const head = printer.prefs.logo && LOGO.complete && LOGO.naturalWidth
    ? `<img class="tk-logo" src="${printer.LOGO_URL}" alt="">`
    : `<h2>${esc(state.store || 'RESTAURANT')}</h2>`;
  return `<div class="tk">${head}${o.status === STATUS.CANCELLED ? '<p><b>*** CANCELLED ***</b></p>' : ''}<p>BILL</p>
    <p class="tk-no">Order #${esc(o.id.split('-').pop())}</p><p>${esc(o.id)}<br>${new Date().toLocaleString('en-IN')}<br>${esc(o.type)} ${esc(o.table || '')}</p><hr>`
    + o.items.map((x) => `<div class="trow"><span>${esc(x.name)} x ${x.qty}</span><b>${money(x.price * x.qty)}</b></div>`).join('')
    + `<hr><div class="trow tk-total"><b>TOTAL</b><b>${money(o.total)}</b></div><div class="trow"><span>Payment</span><span>${esc(o.payment)}</span></div><hr><p>Thank you! Visit again.</p></div>`;
}

function kitchenHtml(o) {
  const count = o.items.reduce((n, x) => n + Number(x.qty || 0), 0);
  return `<div class="tk tk-kitchen"><p><b>KITCHEN ORDER TICKET</b></p>${o.status === STATUS.CANCELLED ? '<p class="tk-big">CANCELLED</p>' : ''}
    <p class="tk-big">#${esc(o.id.split('-').pop())}</p><p class="tk-mid">${esc(o.type)} ${esc(o.table || '')}</p>
    <p>${new Date().toLocaleString('en-IN')} · ${esc(o.id)}</p><hr>`
    + o.items.map((x) => `<p class="tk-item">${Number(x.qty)} x ${esc(x.name)}</p>`).join('')
    + `<hr><div class="trow"><span>Items</span><b>${count}</b></div></div>`;
}

function dialogPrint(o, kind) {
  const parts = [];
  if (kind === 'kitchen' || kind === 'both') parts.push(kitchenHtml(o));
  if (kind === 'customer' || kind === 'both') parts.push(customerHtml(o));
  $('printArea').innerHTML = parts.join('<div class="tk-break"></div>');
  $('printArea').classList.remove('hidden');
  window.print();
  $('printArea').classList.add('hidden');
}

/** Bluetooth printer first (no pop-up); otherwise the print dialog, depending on settings. */
async function printOrder(o, kind = FEATURES.kitchen ? printer.prefs.onSave : 'customer') {
  if (kind === 'none') return;
  const st = printer.status();
  if (st.supported && (st.connected || st.remembered)) {
    try { await printer.printOrder(o, state.store, kind); return; }
    catch (e) {
      console.error('bt print', e);
      toast('Bluetooth print failed: ' + errText(e), 'error', 7000);
    }
  }
  if (printer.prefs.fallback === 'dialog') dialogPrint(o, kind);
  else toast('Not printed. Use Print KOT / Print bill in Orders & Kitchen.', 'info', 5000);
}

function renderPrinter(st) {
  const pill = $('prnStatus');
  pill.textContent = !st.supported ? 'Printer: print dialog' : st.connected ? 'Printer: ' + st.name : st.remembered ? 'Printer: ' + st.name + ' (reconnects on print)' : 'Printer: not connected';
  pill.className = 'pill ' + (st.connected ? 'ready' : st.supported ? 'prep' : '');
  $('prnConnect').classList.toggle('hidden', !st.supported || st.connected);
  $('prnForget').disabled = !st.remembered;
  $('prnTest').disabled = !st.supported;
}

function wirePrinter() {
  const p = printer.prefs;
  $('prnWidth').value = String(p.width);
  $('prnOnSave').value = p.onSave;
  $('prnLogo').checked = Boolean(p.logo);
  $('prnFallback').value = p.fallback;
  $('prnHelp').textContent = printer.helpText();
  $('prnWidth').onchange = (e) => { p.width = Number(e.target.value); p.widthSet = true; printer.savePrefs(); };
  $('prnOnSave').onchange = (e) => { p.onSave = e.target.value; printer.savePrefs(); };
  $('prnLogo').onchange = (e) => { p.logo = e.target.checked; printer.savePrefs(); };
  $('prnFallback').onchange = (e) => { p.fallback = e.target.value; printer.savePrefs(); };
  $('prnConnect').onclick = async () => {
    try { await printer.connect(); toast('Printer connected', 'ok'); }
    catch (e) { if (e.name !== 'NotFoundError') toast('Could not connect: ' + errText(e), 'error', 8000); }
  };
  $('prnTest').onclick = () => run(printer.testPrint(state.store), 'Test print failed', 'Test page sent');
  $('prnForget').onclick = () => { printer.forget(); toast('Printer forgotten'); };
  printer.onStatus(renderPrinter);
  if (printer.status().remembered) printer.reconnect();
}

// ---------- Events ----------

function run(promise, failMsg, okMsg) {
  return Promise.resolve(promise)
    .then(() => { if (okMsg) toast(okMsg, 'ok'); })
    .catch((e) => { console.error(failMsg, e); toast(failMsg + ': ' + errText(e), 'error', 6000); });
}

function wire() {
  wirePrinter();

  $('menuGrid').addEventListener('click', (e) => {
    const b = e.target.closest('[data-add]');
    if (!b) return;
    const n = b.dataset.add;
    state.cart.set(n, (state.cart.get(n) || 0) + 1);
    renderCart();
  });

  $('cart').addEventListener('click', (e) => {
    const t = e.target.closest('[data-plus],[data-minus]');
    if (!t) return;
    const n = t.dataset.plus || t.dataset.minus;
    const q = Math.max(0, (state.cart.get(n) || 0) + (t.dataset.plus ? 1 : -1));
    if (q) state.cart.set(n, q); else state.cart.delete(n);
    renderCart();
  });

  $('clearCart').onclick = () => { state.cart.clear(); renderCart(); };

  $('placeOrder').onclick = async () => {
    const btn = $('placeOrder');
    if (btn.disabled) return;
    btn.disabled = true;
    btn.textContent = 'Saving…';
    try {
      const { id, order, saved } = await createOrder({
        type: $('orderType').value, table: $('tableNo').value, payment: $('payment').value, items: cartLines()
      });
      saved.catch((e) => { console.error('save', e); toast('Order ' + id + ' was NOT saved: ' + errText(e), 'error', 10000); });
      state.cart.clear();
      $('tableNo').value = '';
      renderCart();
      toast('Order ' + id + ' saved', 'ok');
      await printOrder({ ...order, id });
    } catch (e) {
      toast('Could not create order: ' + errText(e), 'error', 6000);
    } finally {
      btn.textContent = 'Save & print';
      renderCart();
    }
  };

  $('ordersList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const id = b.dataset.id;
    const act = b.dataset.act;
    if (act === 'print-kitchen' || act === 'print-customer') {
      const o = state.orders.find((x) => x.id === id);
      if (o) printOrder(o, act === 'print-kitchen' ? 'kitchen' : 'customer');
      return;
    }
    if (act === 'cancel' && !confirm('Cancel order ' + id + '?')) return;
    const fn = { ready: markReady, ack: acknowledge, collected: markCollected, cancel: cancelOrder }[act];
    b.disabled = true;
    run(fn(id), 'Could not update ' + id).finally(() => { b.disabled = false; });
  });

  $('orderFilter').onchange = (e) => { state.filter = e.target.value; renderOrders(); };

  $('addItem').onclick = () => {
    try {
      run(addMenuItem($('newName').value, $('newPrice').value, $('newCat').value), 'Could not add item', 'Item added');
      $('newName').value = ''; $('newPrice').value = ''; $('newName').focus();
    } catch (e) { toast(e.message, 'error'); }
  };
  $('newPrice').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('addItem').click(); });

  $('menuManage').addEventListener('click', (e) => {
    const b = e.target.closest('[data-del]');
    if (!b || !confirm('Delete "' + b.dataset.name + '" from the menu?')) return;
    run(deleteMenuItem(b.dataset.del), 'Could not delete item', 'Item deleted');
  });

  $('menuCats').addEventListener('click', (e) => {
    const c = e.target.closest('[data-cat]');
    if (!c) return;
    state.cat = c.dataset.cat;
    renderMenu();
  });

  $('loadRaasta').onclick = () => {
    if (!confirm('Replace ALL ' + state.menu.length + ' menu items with the Raasta menu card (' + RAASTA_MENU.length + ' items)?')) return;
    run(replaceMenu(state.menu, RAASTA_MENU), 'Could not load menu', 'Raasta menu loaded');
  };

  $('saveSettings').onclick = () => run(saveStoreName($('storeName').value), 'Could not save', 'Saved');

  document.querySelectorAll('[data-tab]').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('.tab').forEach((x) => x.classList.add('hidden'));
      $(b.dataset.tab).classList.remove('hidden');
      document.querySelectorAll('[data-tab]').forEach((x) => { x.classList.remove('active'); x.classList.add('secondary'); });
      b.classList.add('active'); b.classList.remove('secondary');
    };
  });
}
