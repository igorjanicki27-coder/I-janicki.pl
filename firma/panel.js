import { loginPath, readPanelRoute } from './routes.mjs?v=2';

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
  void import('./faktury.js?v=59');
} else if (section === 'balance') {
  void import('./portfel.js?v=46');
} else {
  void import('./budzet.js?v=91');
}
