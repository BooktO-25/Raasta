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

if (configured) {
  app = initializeApp(firebaseConfig);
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
