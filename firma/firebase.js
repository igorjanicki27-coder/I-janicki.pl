import { initializeApp, getApps } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  browserSessionPersistence,
  getIdTokenResult,
  initializeAuth
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  initializeFirestore,
  getFirestore,
  doc,
  collection,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  setDoc,
  deleteDoc,
  writeBatch,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

/* ── Firebase config ─────────────────────────────────────────── */
const firebaseConfig = {
  apiKey: 'AIzaSyDnBGZh-HSHx2gqFm78S7p86coHk25u0xc',
  authDomain: 'i-janicki.firebaseapp.com',
  projectId: 'i-janicki',
  storageBucket: 'i-janicki.firebasestorage.app',
  messagingSenderId: '745361888690',
  appId: '1:745361888690:web:1af2df4ddf8fe7b4d600ab'
};

/* ── Singleton ───────────────────────────────────────────────── */
const app = getApps().find(({ name }) => name === 'firma') ?? initializeApp(firebaseConfig, 'firma');
const auth = initializeAuth(app, { persistence: browserSessionPersistence });
const db = (() => {
  try {
    return initializeFirestore(app, {
      experimentalForceLongPolling: true,
      useFetchStreams: false,
    });
  } catch (error) {
    console.warn('Firestore long polling init fallback:', error);
    return getFirestore(app);
  }
})();

/* ── Auth helpers ──────────────────────────────────────────── */

const panelAdminUid = 'niB4sSHEUwhGXSoA3h79QqXWnsT2';

export async function getPanelUser() {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user || user.uid !== panelAdminUid) return null;

  const { claims, signInProvider } = await getIdTokenResult(user);
  if (auth.currentUser !== user || signInProvider !== 'password') return null;
  if (claims.email_verified !== true) {
    throw Object.assign(new Error('Potwierdź adres e-mail konta Firebase.'), { code: 'firma/email-not-verified' });
  }
  return user;
}

export async function requirePanelUser() {
  const user = await getPanelUser();
  if (!user) throw new Error('Zaloguj się na konto administratora panelu Firma.');
  return user;
}

/** Pobiera dokument z Firestore. */
export async function getSetting(docPath) {
  const snap = await getDoc(doc(db, docPath));
  return snap.exists() ? snap.data() : null;
}

/** Zapisuje dokument w Firestore. */
export async function setSetting(docPath, data) {
  await setDoc(doc(db, docPath), data);
}

export { app, auth, db, serverTimestamp, doc, collection, setDoc, getDoc, getDocFromServer, getDocs, getDocsFromServer, deleteDoc, writeBatch };
