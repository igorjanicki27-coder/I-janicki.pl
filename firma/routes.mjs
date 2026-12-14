export const LOGIN_PATH = '/firma/logowanie/';
export const PANEL_HOME_PATH = '/firma/';
export const STATS_PATH = '/stats/';
export const CLIENT_PATH = '/firma/klienci/klient/';
export const OWN_INVOICES_PATH = '/firma/moje-faktury/';
export const PUBLICATIONS_PATH = '/firma/publikacje/';
export const GOOGLE_PROFILES_PATH = '/firma/wizytowki-google/';
const publicationSlugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const sectionSlugs = new Map([
  ['operations', 'operacje'],
  ['invoices', 'faktury'],
  ['compensation', 'wynagrodzenia'],
]);

export function publicationPath(slug) {
  return slug ? `${PUBLICATIONS_PATH}${slug}/` : PUBLICATIONS_PATH;
}

export function publicationSlug(name) {
  return String(name || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/ł/g, 'l').replace(/[^a-z0-9]+/g, '-').slice(0, 80).replace(/^-|-$/g, '') || 'firma';
}

export function publicationSlugFromPath(pathname) {
  if (!pathname.startsWith(PUBLICATIONS_PATH)) return null;
  const slug = pathname.slice(PUBLICATIONS_PATH.length).replace(/\/$/, '');
  return publicationSlugPattern.test(slug) ? slug : null;
}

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
  const publicationSlug = publicationSlugFromPath(pathname);
  if (publicationSlug) {
    return { path: publicationPath(publicationSlug), firmId: null, section: 'publications', publicationSlug };
  }
  if (pathname === PUBLICATIONS_PATH || pathname === '/firma/publikacje') {
    return { path: PUBLICATIONS_PATH, firmId: null, section: 'publications' };
  }
  if (pathname === GOOGLE_PROFILES_PATH || pathname === '/firma/wizytowki-google') {
    return { path: GOOGLE_PROFILES_PATH, firmId: null, section: 'google-profiles' };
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
    if (destination.origin === url.origin) {
      if ([STATS_PATH, '/stats', '/stats/index.html'].includes(destination.pathname)) return STATS_PATH;
      return readPanelRoute(destination).path;
    }
  } catch {
    // An invalid return address leads to the client list.
  }
  return PANEL_HOME_PATH;
}

export function legacyPanelDestination(pathname, firmId) {
  if (pathname === '/firma/faktury.html') {
    return firmId ? clientPath(firmId, 'invoices') : OWN_INVOICES_PATH;
  }
  if (pathname === '/firma/portfel.html' && firmId) return clientPath(firmId);
  return PANEL_HOME_PATH;
}
