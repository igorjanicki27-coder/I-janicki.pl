import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';

const [authSource, firebaseSource] = await Promise.all(['auth.js', 'firebase.js']
  .map((file) => readFile(new URL(`../firma/${file}`, import.meta.url), 'utf8')));
const administratorUid = 'niB4sSHEUwhGXSoA3h79QqXWnsT2';

async function loadAuth(uid, signInProvider = 'password') {
  const account = { uid, email: 'kontakt@i-janicki.pl' };
  const auth = { currentUser: null, authStateReady: async () => {} };
  const context = createContext();
  const app = { name: 'firma' };
  const noop = () => {};
  const firestoreExports = [
    'getFirestore', 'doc', 'collection', 'getDoc', 'getDocFromServer', 'getDocs', 'getDocsFromServer',
    'setDoc', 'deleteDoc', 'writeBatch', 'serverTimestamp',
  ];
  const mock = (values) => new SyntheticModule(Object.keys(values), function () {
    for (const [name, value] of Object.entries(values)) this.setExport(name, value);
  }, { context });
  const firebase = new SourceTextModule(firebaseSource, { context });
  const sdk = new Map([
    ['firebase-app.js', mock({ getApps: () => [app], initializeApp: () => app })],
    ['firebase-auth.js', mock({
      browserSessionPersistence: {},
      initializeAuth: () => auth,
      signInWithEmailAndPassword: async () => { auth.currentUser = account; },
      signOut: async () => { auth.currentUser = null; },
      getIdTokenResult: async () => ({ signInProvider, claims: { email_verified: false } }),
      onIdTokenChanged: noop,
    })],
    ['firebase-firestore.js', mock({
      initializeFirestore: () => ({}),
      ...Object.fromEntries(firestoreExports.map((name) => [name, noop])),
    })],
  ]);
  const module = new SourceTextModule(authSource, { context });
  await module.link((specifier) => specifier.startsWith('./firebase.js?')
    ? firebase
    : sdk.get(specifier.split('/').at(-1)));
  await module.evaluate();
  return { ...module.namespace, account, auth };
}

test('the allowlisted password account can sign in before email verification', async () => {
  const { account, auth, login, getPanelUser } = await loadAuth(administratorUid);
  await login('admin@example.test', 'fixture');
  assert.equal(auth.currentUser, account);
  assert.equal(await getPanelUser(), account);
});

test('a different UID cannot sign in even with the contact email', async () => {
  const { auth, login, getPanelUser } = await loadAuth('other-user');
  await assert.rejects(login('admin@example.test', 'fixture'), { code: 'firma/access-denied' });
  assert.equal(auth.currentUser, null);
  assert.equal(await getPanelUser(), null);
});

test('an allowed UID still needs a password session', async () => {
  const { account, auth, getPanelUser } = await loadAuth(administratorUid, 'google.com');
  auth.currentUser = account;
  assert.equal(await getPanelUser(), null);
});
