import { onIdTokenChanged, sendEmailVerification, signInWithEmailAndPassword, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { auth, getPanelUser } from './firebase.js?v=22';

export { getPanelUser };

export async function login(email, password) {
  await signInWithEmailAndPassword(auth, email.trim(), password);
  try {
    if (!await getPanelUser()) {
      throw Object.assign(new Error('Konto nie ma dostępu do panelu.'), { code: 'firma/access-denied' });
    }
  } catch (error) {
    if (error.code !== 'firma/email-not-verified') await signOut(auth);
    throw error;
  }
}

export async function sendPanelVerification() {
  const user = auth.currentUser;
  try {
    await getPanelUser();
  } catch (error) {
    if (error.code !== 'firma/email-not-verified' || !user || auth.currentUser !== user) throw error;
    await sendEmailVerification(user);
    return;
  }
  throw Object.assign(new Error('Zaloguj się ponownie, aby potwierdzić adres e-mail.'), { code: 'firma/verification-session-ended' });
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
