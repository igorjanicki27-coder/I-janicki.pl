import { getPanelUser, login } from './auth.js?v=22';
import { STATS_PATH, loginDestination } from './routes.mjs?v=6';

const destination = loginDestination(new URL(window.location.href));
const form = document.getElementById('loginForm');
const { email, password } = form.elements;
const submit = form.querySelector('button[type="submit"]');
const submitLabel = submit.querySelector('span');
const errorBox = document.getElementById('loginError');

if (destination === STATS_PATH) {
  document.title = 'Statystyki — logowanie';
  document.querySelector('.login-brand .brand-mark').textContent = 'Statystyki';
  document.querySelector('.login-brand .brand-sub').textContent = 'i-JANICKI';
}

function showError(error) {
  const messages = {
    'auth/invalid-email': 'Sprawdź adres e-mail.',
    'auth/invalid-credential': 'Nieprawidłowy e-mail lub hasło.',
    'auth/user-not-found': 'Nieprawidłowy e-mail lub hasło.',
    'auth/wrong-password': 'Nieprawidłowy e-mail lub hasło.',
    'auth/too-many-requests': 'Zbyt wiele prób logowania. Spróbuj ponownie później.',
    'auth/network-request-failed': 'Nie udało się połączyć z Firebase. Sprawdź połączenie i spróbuj ponownie.',
    'auth/user-disabled': 'To konto Firebase jest zablokowane.',
    'auth/operation-not-allowed': 'Logowanie e-mailem i hasłem jest wyłączone w Firebase.',
    'firma/access-denied': 'To konto nie ma dostępu do tego panelu.',
    'firma/email-not-verified': 'Potwierdź adres e-mail konta Firebase i spróbuj ponownie.',
  };
  errorBox.textContent = messages[error.code] || 'Nie udało się zalogować. Spróbuj ponownie.';
  errorBox.hidden = false;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submit.disabled) return;

  const credentials = new FormData(form);
  submit.disabled = true;
  email.disabled = true;
  password.disabled = true;
  submitLabel.textContent = 'Logowanie…';
  errorBox.hidden = true;

  try {
    await login(credentials.get('email'), credentials.get('password'));
    window.location.replace(destination);
  } catch (error) {
    showError(error);
    submit.disabled = false;
    email.disabled = false;
    password.disabled = false;
    password.value = '';
    password.focus();
    submitLabel.textContent = 'Zaloguj się';
  }
});

try {
  if (await getPanelUser()) window.location.replace(destination);
  else submit.disabled = false;
} catch (error) {
  showError(error);
  submit.disabled = false;
}
