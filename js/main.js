// Entry point: sign-in, staff check, routing between POS and TV views.
import { $, toast, errText } from './util.js';
import { configured, auth, provider, useRedirectSignIn } from './firebase.js';
import { signInWithPopup, signInWithRedirect, getRedirectResult, onAuthStateChanged, signOut } from './sdk.js';
import { getStaff, watchMenu, watchOrders, watchSettings } from './store.js';
import { initPos, setMenu, setOrders, setStore } from './pos.js';
import { initLive, setLiveOrders, setLiveStore } from './live.js';
import { initReports } from './reports.js';
import { FEATURES } from './features.js';


const isLive = FEATURES.kitchen && new URLSearchParams(location.search).get('view') === 'live';
let unsubs = [];

function show(view) {
  $('loginApp').classList.toggle('hidden', view !== 'login');
  $('posApp').classList.toggle('hidden', view !== 'pos');
  $('liveApp').classList.toggle('hidden', view !== 'live');
  $('userBox').classList.toggle('hidden', view === 'login');
  $('topBar').classList.toggle('hidden', view === 'live');
}

function loginMessage(text) { $('loginMsg').textContent = text; }

function stopSync() { unsubs.forEach((u) => u()); unsubs = []; }

function setSyncState(meta) {
  const el = $('syncState');
  if (!navigator.onLine) { el.textContent = 'Offline — saving on this device'; el.className = 'sync warn'; return; }
  if (meta?.hasPendingWrites) { el.textContent = 'Saving…'; el.className = 'sync'; return; }
  el.textContent = meta?.fromCache ? 'Connecting…' : 'Synced';
  el.className = meta?.fromCache ? 'sync warn' : 'sync ok';
}

function startSync() {
  const onErr = (what) => (e) => {
    console.error(what, e);
    if (e.code === 'permission-denied') toast('Access denied while loading ' + what + '. Check the staff list.', 'error', 8000);
    else toast('Problem loading ' + what + ': ' + errText(e), 'error', 6000);
  };
  unsubs.push(watchOrders(48, (orders, meta) => {
    setSyncState(meta);
    if (isLive) setLiveOrders(orders); else setOrders(orders);
  }, onErr('orders')));
  unsubs.push(watchSettings((s) => { if (isLive) setLiveStore(s); else setStore(s); }, onErr('settings')));
  if (!isLive) unsubs.push(watchMenu(setMenu, onErr('menu')));
}

async function boot() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('SW', e));
  window.addEventListener('online', () => setSyncState());
  window.addEventListener('offline', () => setSyncState());

  if (!configured) {
    $('googleSignIn').disabled = true;
    loginMessage('Firebase is not configured yet. Paste your Firebase web config into js/firebase-config.js.');
    show('login');
    return;
  }

  loginMessage('');
  getRedirectResult(auth).catch((e) => loginMessage('Sign-in failed: ' + errText(e)));

  $('googleSignIn').onclick = async () => {
    loginMessage('');
    if (useRedirectSignIn) {
      loginMessage('Opening Google sign-in…');
      try { await signInWithRedirect(auth, provider); } catch (e) { loginMessage('Sign-in failed: ' + errText(e)); }
      return;
    }
    try {
      await signInWithPopup(auth, provider);
    } catch (e) {
      if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(e.code)) {
        await signInWithRedirect(auth, provider);
      } else if (!['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(e.code)) {
        loginMessage('Sign-in failed: ' + errText(e));
      }
    }
  };
  $('signOutBtn').onclick = () => signOut(auth);
  $('liveSignOut').onclick = () => { if (confirm('Sign out this TV?')) signOut(auth); };

  onAuthStateChanged(auth, async (user) => {
    stopSync();
    if (!user) { show('login'); return; }

    const email = (user.email || '').toLowerCase();
    let staff;
    try {
      staff = await getStaff(email);
      if (!staff) {
        loginMessage(email + ' is not on the staff list. Ask the owner to add it in Firebase.');
        await signOut(auth);
        return;
      }
    } catch (e) {
      if (e.code === 'permission-denied') {
        loginMessage(email + ' is not allowed to use this POS.');
        await signOut(auth);
        return;
      }
      // Offline with nothing cached: let them in; the server rules still guard every write.
      console.warn('Staff check skipped', e);
      staff = { email, role: 'staff' };
    }

    $('userEmail').textContent = email + (staff.role === 'owner' ? ' · owner' : '');
    startSync();
    if (isLive) { initLive(); show('live'); } else { initPos(staff); if (staff.role === 'owner') initReports(); show('pos'); }
  });
}

boot().catch((e) => {
  console.error(e);
  loginMessage('App failed to start: ' + errText(e));
});
