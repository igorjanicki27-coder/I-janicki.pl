import { PUBLICATIONS_PATH, loginPath, publicationSlugFromPath, readPanelRoute } from './routes.mjs?v=4';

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
const hasSession = () => sessionStorage.getItem('ijanicki_firma_loggedIn') === 'true';
window.addEventListener('pageshow', (event) => {
  if (event.persisted && !hasSession()) window.location.replace(loginPath(path));
});

if (!hasSession()) {
  window.location.replace(loginPath(path));
} else if (window.location.pathname + window.location.search !== path) {
  window.location.replace(path);
} else if (section === 'invoices' || section === 'my-invoices') {
  void import('./faktury.js?v=67').then(({ startInvoicePage }) => startInvoicePage());
} else if (section === 'publications') {
  void import('./publications.js?v=6');
} else {
  void import('./budzet.js?v=101');
}
