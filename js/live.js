// TV order display (?view=live): numbers, voice announcements, screen kept awake.
import { $ } from './util.js';
import { STATUS } from './store.js';

let orders = [];
let voicesEnabled = false;
let lastSpoken = '';
let started = false;
let wakeLock = null;

const shortNo = (id) => id.split('-').pop();

export function initLive() {
  if (started) return;
  started = true;

  $('enableVoice').onclick = () => {
    voicesEnabled = true;
    speechSynthesis.getVoices();
    $('enableVoice').textContent = 'Voice enabled';
    $('enableVoice').disabled = true;
    render();
  };
  $('testVoice').onclick = () => {
    voicesEnabled = true;
    speechSynthesis.cancel();
    speak('Voice announcement test.', 'en-IN');
    setTimeout(() => speak('వాయిస్ ప్రకటన పరీక్ష.', 'te-IN'), 1800);
  };

  // Repeat the announcement every 15s until staff acknowledge the order.
  setInterval(() => {
    const p = orders.find((x) => x.status === STATUS.READY && !x.acknowledged);
    if (p && voicesEnabled) { lastSpoken = ''; announce(p); }
  }, 15000);

  keepAwake();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); });

  // Reload every 6 hours to stay fresh on long-running TVs (only when nothing is pending).
  setInterval(() => {
    if (!orders.some((x) => x.status === STATUS.READY && !x.acknowledged)) location.reload();
  }, 6 * 3600e3);
}

export function setLiveOrders(list) { orders = list; render(); }

export function setLiveStore({ name }) { $('liveTitle').textContent = name.toUpperCase() + ' · ORDER STATUS'; }

function render() {
  const prep = orders.filter((x) => x.status === STATUS.PREPARING).slice(-6);
  const ready = orders.filter((x) => x.status === STATUS.READY).slice(-6);
  $('preparingNums').textContent = prep.map((x) => shortNo(x.id)).join('   ') || '—';
  $('readyNums').textContent = ready.map((x) => shortNo(x.id)).join('   ') || '—';
  const next = ready.find((x) => !x.acknowledged);
  if (next) {
    $('liveMessage').textContent = 'ORDER ' + shortNo(next.id) + ' — PLEASE COLLECT';
    announce(next);
  } else {
    $('liveMessage').textContent = voicesEnabled ? 'Please wait for your order number' : 'Tap “Enable voice announcements” once to turn on sound';
  }
}

function speak(text, lang) {
  if (!('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang;
  const v = speechSynthesis.getVoices().find((x) => x.lang.toLowerCase().startsWith(lang.toLowerCase()));
  if (v) u.voice = v;
  speechSynthesis.speak(u);
}

function announce(o) {
  if (!voicesEnabled || !o || o.acknowledged || o.status !== STATUS.READY) return;
  const stamp = o.id + ':' + o.status;
  if (lastSpoken === stamp) return;
  lastSpoken = stamp;
  const n = shortNo(o.id);
  speechSynthesis.cancel();
  speak('Order number ' + n + ' is ready. Please collect your order.', 'en-IN');
  setTimeout(() => speak('ఆర్డర్ నంబర్ ' + n + ' సిద్ధంగా ఉంది. దయచేసి మీ ఆర్డర్ తీసుకోండి.', 'te-IN'), 3500);
}

async function keepAwake() {
  try {
    if ('wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch (e) {
    console.warn('Wake lock unavailable', e);
  }
}
