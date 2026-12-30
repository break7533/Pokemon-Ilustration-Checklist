import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js';
import { getAuth, signInWithPopup, signOut, onAuthStateChanged, GoogleAuthProvider } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js';
import { getFirestore, doc, getDoc, setDoc, deleteDoc, collection, query, where, getDocs, runTransaction, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';

const firebaseConfig = {
  apiKey: "__FIREBASE_API_KEY__",
  authDomain: "__FIREBASE_AUTH_DOMAIN__",
  projectId: "__FIREBASE_PROJECT_ID__",
  storageBucket: "__FIREBASE_STORAGE_BUCKET__",
  messagingSenderId: "__FIREBASE_MESSAGING_SENDER_ID__",
  appId: "__FIREBASE_APP_ID__"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const provider = new GoogleAuthProvider();

let currentUser = null;

// Exposed for app.js to call after toggleObtained
window.syncObtainedToCloud = async function(pageId, obtained) {
  if (!currentUser) return { ok: false, reason: 'not-signed-in' };
  try {
    const ref = doc(db, 'users', currentUser.uid);
    const value = pageId === 'collectr-missing'
      ? { catalogUpdatedAt: window.collectrCatalogUpdatedAt || 0, found: obtained }
      : obtained;
    if (pageId === 'collectr-missing') {
      return await writeCollectrFields(ref, { [pageId]: value });
    }
    await setDoc(ref, { [pageId]: value }, { mergeFields: [pageId] });
    return { ok: true };
  } catch (e) {
    console.warn('Firestore write failed (ad blocker?), data saved locally only.', e.message);
    return { ok: false, reason: 'cloud-error' };
  }
};

async function writeCollectrFields(ref, fields) {
  const storage = window.collectrCatalogStorage;
  return runTransaction(db, async transaction => {
    const snapshot = await transaction.get(ref);
    const next = { ...(snapshot.exists() ? snapshot.data() : {}), ...fields };
    if (storage.documentBytes(next) > storage.MAX_DOCUMENT_BYTES) {
      return { ok: false, reason: 'too-large' };
    }
    transaction.set(ref, fields, { mergeFields: Object.keys(fields) });
    return { ok: true };
  });
}

window.syncCatalogToCloud = async function(pageId, catalog) {
  if (!currentUser) return { ok: false, reason: 'not-signed-in' };
  const field = `${pageId}_catalog`;
  try {
    const ref = doc(db, 'users', currentUser.uid);
    if (pageId === 'collectr-missing') {
      return await writeCollectrFields(ref, {
        [field]: window.collectrCatalogStorage.encode(catalog),
        [pageId]: { catalogUpdatedAt: catalog.updatedAt, found: window.obtained || {} }
      });
    }
    await setDoc(ref, { [field]: catalog }, { mergeFields: [field] });
    return { ok: true };
  } catch (e) {
    console.warn('Firestore catalog write failed; catalog remains saved locally.', e.message);
    return { ok: false, reason: 'cloud-error' };
  }
};

window.loadCatalogFromCloud = async function(pageId) {
  if (!currentUser) return { ok: false, reason: 'not-signed-in' };
  try {
    const ref = doc(db, 'users', currentUser.uid);
    const snap = await getDoc(ref);
    const field = `${pageId}_catalog`;
    const stored = snap.exists() ? snap.data()[field] || null : null;
    return {
      ok: true,
      catalog: pageId === 'collectr-missing' ? window.collectrCatalogStorage.decode(stored) : stored
    };
  } catch (e) {
    console.warn('Firestore catalog read failed; using the locally saved catalog.', e.message);
    return { ok: false, reason: 'cloud-error' };
  }
};

// Load this page's obtained state from Firestore
async function loadFromCloud(pageId) {
  if (!currentUser) return null;
  try {
    const ref = doc(db, 'users', currentUser.uid);
    const snap = await getDoc(ref);
    if (snap.exists() && snap.data()[pageId]) {
      return snap.data()[pageId];
    }
  } catch (e) {
    console.warn('Firestore read failed (ad blocker?), using local data.', e.message);
    if (window.artistTrackers?.[pageId] || pageId === 'promo-artwork') return undefined;
  }
  return null;
};

const SHARE_ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

function randomShareId() {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  return Array.from(bytes, byte => SHARE_ID_ALPHABET[byte % SHARE_ID_ALPHABET.length]).join('');
}

// Share snapshots live in their own collection so recipients never read or write the owner's user document.
window.collectrShares = {
  async create(payload) {
    if (!currentUser) return { ok: false, reason: 'not-signed-in' };
    try {
      const id = randomShareId();
      await setDoc(doc(db, 'shares', id), { ownerUid: currentUser.uid, createdAt: serverTimestamp(), payload });
      return { ok: true, id };
    } catch (e) {
      console.warn('Firestore share write failed; falling back to a long link.', e.message);
      return { ok: false, reason: 'cloud-error' };
    }
  },
  async load(id) {
    try {
      const snap = await getDoc(doc(db, 'shares', id));
      if (!snap.exists() || typeof snap.data().payload !== 'string') return { ok: false, reason: 'not-found' };
      return { ok: true, payload: snap.data().payload, ownerUid: snap.data().ownerUid };
    } catch (e) {
      console.warn('Firestore share read failed.', e.message);
      return { ok: false, reason: 'cloud-error' };
    }
  },
  // Recipients report cards they found; only the share owner can read or delete these reports.
  async sendFinds({ findId, shareId, ownerUid, name, cards }) {
    try {
      await setDoc(doc(db, 'shareFinds', findId), { shareId, ownerUid, name, cards, updatedAt: serverTimestamp() });
      return { ok: true };
    } catch (e) {
      console.warn('Firestore finds write failed.', e.message);
      return { ok: false, reason: 'cloud-error' };
    }
  },
  async listFinds() {
    if (!currentUser) return { ok: false, reason: 'not-signed-in' };
    try {
      const snap = await getDocs(query(collection(db, 'shareFinds'), where('ownerUid', '==', currentUser.uid)));
      const finds = snap.docs.map(item => {
        const data = item.data();
        return {
          id: item.id,
          shareId: data.shareId,
          name: typeof data.name === 'string' ? data.name : '',
          cards: Array.isArray(data.cards) ? data.cards.filter(id => typeof id === 'string') : [],
          updatedAt: data.updatedAt && typeof data.updatedAt.toMillis === 'function' ? data.updatedAt.toMillis() : 0
        };
      });
      return { ok: true, finds };
    } catch (e) {
      console.warn('Firestore finds read failed.', e.message);
      return { ok: false, reason: 'cloud-error' };
    }
  },
  async deleteFind(id) {
    if (!currentUser) return { ok: false, reason: 'not-signed-in' };
    try {
      await deleteDoc(doc(db, 'shareFinds', id));
      return { ok: true };
    } catch (e) {
      console.warn('Firestore finds delete failed.', e.message);
      return { ok: false, reason: 'cloud-error' };
    }
  }
};
function notify(name) {
  if (typeof window.dispatchEvent === 'function' && typeof Event === 'function') {
    window.dispatchEvent(new Event(name));
  }
}
notify('collectr-shares-ready');

function renderAuthButton(user) {
  const btn = document.getElementById('authBtn');
  if (!btn) return;
  if (user) {
    btn.title = `Signed in as ${user.displayName || user.email} — click to sign out`;
    btn.innerHTML = `<img src="${user.photoURL}" alt="" width="22" height="22" style="border-radius:50%;display:block;">`;
    btn.classList.add('signed-in');
  } else {
    btn.title = 'Sign in with Google to sync across devices';
    btn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`;
    btn.classList.remove('signed-in');
  }
}

onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  renderAuthButton(user);

  if (user && window.PAGE_ID && window.PAGE_ID !== 'index') {
    if (typeof window.applyCloudCatalog === 'function' && typeof window.loadCatalogFromCloud === 'function') {
      const catalogRevision = window.catalogRevision || 0;
      const cloudCatalog = await window.loadCatalogFromCloud(window.PAGE_ID);
      if (cloudCatalog.ok) {
        await window.applyCloudCatalog(cloudCatalog.catalog, catalogRevision);
      }
    }

    const stateRevision = window.stateRevision || 0;
    const cloudData = await loadFromCloud(window.PAGE_ID);
    if (cloudData === undefined) return;
    if ((window.stateRevision || 0) !== stateRevision) {
      if (typeof window.syncObtainedToCloud === 'function') {
        window.syncObtainedToCloud(window.PAGE_ID, window.obtained || {});
      }
    } else if (window.PAGE_ID === 'collectr-missing') {
      const catalogUpdatedAt = window.collectrCatalogUpdatedAt || 0;
      if (cloudData && cloudData.catalogUpdatedAt === catalogUpdatedAt) {
        const merged = Object.assign({}, window.obtained || {}, cloudData.found || {});
        window.applyCloudState(merged);
      } else if (typeof window.syncObtainedToCloud === 'function') {
        window.syncObtainedToCloud(window.PAGE_ID, window.obtained || {});
      }
    } else if (cloudData && typeof window.applyCloudState === 'function') {
      // Merge: union of local + cloud so neither device loses data
      const merged = Object.assign({}, window.obtained || {}, cloudData);
      window.applyCloudState(merged);
      if ((window.artistTrackers?.[window.PAGE_ID] || window.PAGE_ID === 'promo-artwork') &&
          JSON.stringify(window.obtained) !== JSON.stringify(cloudData)) {
        await window.syncObtainedToCloud(window.PAGE_ID, window.obtained);
      }
    } else if (typeof window.syncObtainedToCloud === 'function') {
      // No cloud data yet — push local state up
      window.syncObtainedToCloud(window.PAGE_ID, window.obtained || {});
    }
  }
  notify('collectr-auth-ready');
});

document.addEventListener('click', (e) => {
  const btn = e.target.closest('#authBtn');
  if (!btn) return;
  if (currentUser) {
    signOut(auth);
  } else {
    signInWithPopup(auth, provider).catch(console.error);
  }
});
