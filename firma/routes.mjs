export const LOGIN_PATH = '/firma/logowanie/';
export const PANEL_HOME_PATH = '/firma/';
export const CLIENT_PATH = '/firma/klienci/klient/';
export const OWN_INVOICES_PATH = '/firma/moje-faktury/';

const sectionSlugs = new Map([
  ['posts', 'posty'],
  ['invoices', 'faktury'],
  ['balance', 'rozrachunek'],
  ['compensation', 'wynagrodzenia'],
]);

export function clientPath(id, section = 'budget') {
  const query = new URLSearchParams({ id });
  if (sectionSlugs.has(section)) query.set('zakladka', sectionSlugs.get(section));
  return CLIENT_PATH + '?' + query;
}

export function readPanelRoute(url) {
  const pathname = url.pathname.replace(/\/index\.html$/, '/');
  if (pathname === OWN_INVOICES_PATH) {
    return { path: OWN_INVOICES_PATH, firmId: null, section: 'my-invoices' };
  }
  const firmId = url.searchParams.get('id');
  if (pathname === CLIENT_PATH && firmId) {
    const slug = url.searchParams.get('zakladka');
    const section = [...sectionSlugs].find(([, value]) => value === slug)?.[0] || 'budget';
    return { path: clientPath(firmId, section), firmId, section };
  }
  return { path: PANEL_HOME_PATH, firmId: null, section: 'firms' };
}

export function loginPath(returnPath) {
  if (returnPath === PANEL_HOME_PATH) return LOGIN_PATH;
  return LOGIN_PATH + '?' + new URLSearchParams({ wroc: returnPath });
}

export function loginDestination(url) {
  const returnPath = url.searchParams.get('wroc');
  if (!returnPath) return PANEL_HOME_PATH;
  try {
    const destination = new URL(returnPath, url.origin);
    if (destination.origin === url.origin) return readPanelRoute(destination).path;
  } catch {
    // An invalid return address leads to the client list.
  }
  return PANEL_HOME_PATH;
}

export function legacyPanelDestination(pathname, firmId) {
  if (pathname === '/firma/faktury.html') {
    return firmId ? clientPath(firmId, 'invoices') : OWN_INVOICES_PATH;
  }
  if (pathname === '/firma/portfel.html' && firmId) return clientPath(firmId, 'balance');
  return PANEL_HOME_PATH;
}
