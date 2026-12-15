import { getPanelUser, logout, onPanelSessionChanged } from './auth.js?v=24';
import { LOGIN_PATH, PUBLICATIONS_PATH, loginPath, publicationSlugFromPath, readPanelRoute } from './routes.mjs?v=6';

const url = new URL(window.location.href);
// GitHub Pages serves the static index after a redirect from its custom 404 page.
if (url.pathname === PUBLICATIONS_PATH) {
  const slug = publicationSlugFromPath(PUBLICATIONS_PATH + (url.searchParams.get('firma') || ''));
  if (slug) {
    const { path } = readPanelRoute(new URL(PUBLICATIONS_PATH + slug, url.origin));
    window.history.replaceState(null, '', path);
  }
}

const { path, section } = readPanelRoute(new URL(window.location.href));
const returnToLogin = loginPath(path);

function redirectToLogin(destination = returnToLogin) {
  document.body.style.visibility = 'hidden';
  window.location.replace(destination);
}

async function checkSession() {
  try {
    if (await getPanelUser()) return true;
  } catch (error) {
    console.warn('Nie udało się potwierdzić sesji panelu Firma:', error.code);
  }
  redirectToLogin();
  return false;
}

if (await checkSession()) {
  if (window.location.pathname + window.location.search !== path) {
    window.location.replace(path);
  } else {
    let signingOut = false;
    onPanelSessionChanged(() => {
      if (!signingOut) void checkSession();
    });
    window.addEventListener('pagehide', (event) => {
      if (event.persisted) document.body.style.visibility = 'hidden';
    });
    window.addEventListener('pageshow', async (event) => {
      if (event.persisted && await checkSession()) document.body.style.visibility = '';
    });
    document.addEventListener('click', async (event) => {
      const button = event.target.closest('button[data-action="logout"]');
      if (!button || event.defaultPrevented || signingOut) return;
      signingOut = true;
      button.disabled = true;
      try {
        await logout();
        redirectToLogin(LOGIN_PATH);
      } catch {
        signingOut = false;
        button.disabled = false;
        window.alert('Nie udało się wylogować. Spróbuj ponownie.');
      }
    });

    if (section === 'invoices' || section === 'my-invoices') {
      void import('./faktury.js?v=78').then(({ startInvoicePage }) => startInvoicePage());
    } else if (section === 'publications') {
      void import('./publications.js?v=11');
    } else if (section === 'google-profiles') {
      void import('./google-profiles.js?v=10');
    } else {
      void import('./budzet.js?v=114');
    }
  }
}
