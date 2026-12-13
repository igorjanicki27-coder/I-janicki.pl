import { onIdTokenChanged, signInWithEmailAndPassword, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { auth, getPanelUser } from './firebase.js?v=21';

export { getPanelUser };

export async function login(email, password) {
  await signInWithEmailAndPassword(auth, email.trim(), password);
  try {
    if (!await getPanelUser()) {
      throw Object.assign(new Error('Konto nie ma dostępu do panelu Firma.'), { code: 'firma/access-denied' });
    }
  } catch (error) {
    await signOut(auth);
    throw error;
  }
}

export function onPanelSessionChanged(callback) {
  return onIdTokenChanged(auth, callback);
}

export async function logout() {
  await signOut(auth);
  for (const key of ['loggedIn', 'lock', 'activeFirm', 'activeMonth', 'previewInvoice']) {
    sessionStorage.removeItem(`ijanicki_firma_${key}`);
  }
}
