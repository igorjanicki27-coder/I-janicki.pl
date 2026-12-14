import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PANEL_HOME_PATH,
  LOGIN_PATH,
  OWN_INVOICES_PATH,
  PUBLICATIONS_PATH,
  GOOGLE_PROFILES_PATH,
  STATS_PATH,
  clientPath,
  legacyPanelDestination,
  loginDestination,
  loginPath,
  readPanelRoute,
  publicationPath,
  publicationSlug,
  publicationSlugFromPath,
} from '../firma/routes.mjs';

const panelUrl = (path) => new URL(path, 'https://i-janicki.pl');

test('company links restore the same firm and section from the address alone', () => {
  for (const section of ['budget', 'invoices', 'operations', 'compensation']) {
    const firmId = 'klient-1';
    const path = clientPath(firmId, section);
    assert.deepEqual(readPanelRoute(panelUrl(path)), { path, firmId, section });
  }
  const firmId = 'id & test/1';
  assert.equal(readPanelRoute(panelUrl(clientPath(firmId))).firmId, firmId);
});

test('the main panel shows the client list and redirects former list addresses', () => {
  assert.equal(PANEL_HOME_PATH, '/firma/');
  assert.deepEqual(readPanelRoute(panelUrl(PANEL_HOME_PATH + '?id=inny')), {
    path: PANEL_HOME_PATH, firmId: null, section: 'firms',
  });
  assert.equal(readPanelRoute(panelUrl('/firma/klienci/')).path, PANEL_HOME_PATH);
});

test('own invoices ignore a firm identifier', () => {
  assert.deepEqual(readPanelRoute(panelUrl(OWN_INVOICES_PATH + '?id=inny')), {
    path: OWN_INVOICES_PATH, firmId: null, section: 'my-invoices',
  });
});

test('login returns to the requested internal page and rejects external destinations', () => {
  const path = clientPath('klient-1', 'invoices');
  assert.equal(loginDestination(panelUrl(loginPath(path))), path);
  assert.equal(loginPath(PANEL_HOME_PATH), '/firma/logowanie/');
  assert.equal(loginDestination(panelUrl(LOGIN_PATH)), PANEL_HOME_PATH);
  assert.equal(loginDestination(panelUrl(loginPath('//example.com/firma/moje-faktury/'))), PANEL_HOME_PATH);
  assert.equal(loginDestination(panelUrl(loginPath('/kontakt/'))), PANEL_HOME_PATH);
  assert.equal(loginDestination(panelUrl(loginPath(STATS_PATH))), STATS_PATH);
  assert.equal(loginDestination(panelUrl(loginPath('/stats/index.html'))), STATS_PATH);
  assert.equal(loginDestination(panelUrl(loginPath('//example.com/stats/'))), PANEL_HOME_PATH);
});

test('legacy bookmarks use the client list or the corresponding invoice and settlement pages', () => {
  assert.equal(legacyPanelDestination('/firma/budzet.html', 'klient-1'), PANEL_HOME_PATH);
  assert.equal(legacyPanelDestination('/firma/faktury.html', null), OWN_INVOICES_PATH);
  assert.equal(legacyPanelDestination('/firma/faktury.html', 'klient-1'), clientPath('klient-1', 'invoices'));
  assert.equal(legacyPanelDestination('/firma/portfel.html', 'klient-1'), clientPath('klient-1'));
  assert.equal(readPanelRoute(panelUrl(clientPath('klient-1') + '&zakladka=rozrachunek')).path, clientPath('klient-1'));
  assert.equal(legacyPanelDestination('/firma/portfel.html', null), PANEL_HOME_PATH);
});

test('publication company links have a named path and survive the login redirect', () => {
  const slug = publicationSlug('Łukasz i Spółka S.A.');
  assert.equal(slug, 'lukasz-i-spolka-s-a');
  const path = publicationPath(slug);
  assert.deepEqual(readPanelRoute(panelUrl(path.slice(0, -1))), {
    path, firmId: null, section: 'publications', publicationSlug: slug,
  });
  assert.equal(loginDestination(panelUrl(loginPath(path))), path);
  assert.equal(readPanelRoute(panelUrl(PUBLICATIONS_PATH)).section, 'publications');
  assert.equal(publicationSlugFromPath(PUBLICATIONS_PATH + 'nested/page'), null);
  assert.equal(readPanelRoute(panelUrl(clientPath('klient-1') + '&zakladka=posty')).section, 'budget');
});

test('the Google profiles tab has a canonical address and survives the login redirect', () => {
  const expected = { path: GOOGLE_PROFILES_PATH, firmId: null, section: 'google-profiles' };
  assert.deepEqual(readPanelRoute(panelUrl(GOOGLE_PROFILES_PATH.slice(0, -1))), expected);
  assert.deepEqual(readPanelRoute(panelUrl(GOOGLE_PROFILES_PATH + 'index.html')), expected);
  assert.equal(loginDestination(panelUrl(loginPath(GOOGLE_PROFILES_PATH))), GOOGLE_PROFILES_PATH);
});
