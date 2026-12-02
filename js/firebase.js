import {
  initializeApp, getAuth, GoogleAuthProvider,
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, memoryLocalCache
} from './sdk.js';
import { firebaseConfig } from './firebase-config.js';

export const configured = Boolean(firebaseConfig.apiKey) && !String(firebaseConfig.apiKey).startsWith('REPLACE');

export let app = null;
export let auth = null;
export let db = null;
export let provider = null;

const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/**
 * iOS browsers that add Web Bluetooth (e.g. Bluefy) can't open sign-in pop-ups, and iOS blocks the
 * redirect flow when the sign-in page lives on another domain. For them, sign-in goes through this
 * site's own /__/auth/* (proxied to Firebase by vercel.json) so everything stays on one domain.
 */
export const useRedirectSignIn = isIOS && 'bluetooth' in navigator;

if (configured) {
  const config = { ...firebaseConfig };
  if (useRedirectSignIn && location.protocol === 'https:') config.authDomain = location.host;
  app = initializeApp(config);
  auth = getAuth(app);
  try {
    // Offline cache: orders keep working when the internet drops and sync later.
    db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  } catch (e) {
    console.warn('Persistent cache unavailable, using memory cache', e);
    db = initializeFirestore(app, { localCache: memoryLocalCache() });
  }
  provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
}
