import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';

const source = await readFile(new URL('../firma/auth.js', import.meta.url), 'utf8');

async function loadAuth(uid) {
  const account = { uid, verified: false };
  const auth = { currentUser: null };
  const sent = [];
  const context = createContext();
  const cloud = {
    signInWithEmailAndPassword: async () => { auth.currentUser = account; },
    signOut: async () => { auth.currentUser = null; },
    sendEmailVerification: async (user) => { sent.push(user.uid); },
    onIdTokenChanged() {},
  };
  const project = {
    auth,
    async getPanelUser() {
      const user = auth.currentUser;
      if (user?.uid !== 'administrator') return null;
      if (!user.verified) throw Object.assign(new Error('Verify email'), { code: 'firma/email-not-verified' });
      return user;
    },
  };
  const mock = (values) => new SyntheticModule(Object.keys(values), function () {
    for (const [name, value] of Object.entries(values)) this.setExport(name, value);
  }, { context });
  const module = new SourceTextModule(source, { context });
  await module.link((specifier) => mock(
    specifier.startsWith('https://www.gstatic.com/firebasejs/') ? cloud : project,
  ));
  await module.evaluate();
  return { ...module.namespace, account, auth, sent };
}

test('the unverified administrator stays signed in only for verification and sends on request', async () => {
  const { account, auth, login, getPanelUser, sendPanelVerification, sent } = await loadAuth('administrator');
  await assert.rejects(login('admin@example.test', 'fixture'), { code: 'firma/email-not-verified' });
  assert.equal(auth.currentUser, account);
  await assert.rejects(getPanelUser(), { code: 'firma/email-not-verified' });
  assert.deepEqual(sent, []);

  await sendPanelVerification();
  assert.deepEqual(sent, ['administrator']);

  account.verified = true;
  await login('admin@example.test', 'fixture');
  assert.equal(await getPanelUser(), account);
  await assert.rejects(sendPanelVerification(), { code: 'firma/verification-session-ended' });
  assert.deepEqual(sent, ['administrator']);
});

test('a different account is signed out and cannot request verification from the panel', async () => {
  const { auth, login, sendPanelVerification, sent } = await loadAuth('other-user');
  await assert.rejects(login('other@example.test', 'fixture'), { code: 'firma/access-denied' });
  assert.equal(auth.currentUser, null);
  await assert.rejects(sendPanelVerification(), { code: 'firma/verification-session-ended' });
  assert.deepEqual(sent, []);
});
