import assert from 'node:assert/strict';
import test from 'node:test';
import { googlePublishTime, prepareGooglePost, preparePostImport } from '../firma/google-posts.mjs';
import { googleProfileApi } from '../firma/google-profile-api.mjs';

const locations = [{ id: '98765432109876543210', accountId: '4' }, { id: '22', accountId: '3' }];
const now = Date.parse('2026-12-01T10:00:00Z');

test('CSV preserves text, leading digits, target profiles and individual publication dates', () => {
  const csv = '\uFEFFwizytowki;typ;tresc;publikacja;przycisk\r\n'
    + '98765432109876543210|22;STANDARD;"Nowość; ""duża""\nDostępna od dziś";2026-12-15T17:00;CALL\r\n'
    + '22;STANDARD;Aktualność;;\r\n';
  const { entries, errors } = preparePostImport(csv, locations, now);
  assert.deepEqual(errors, []);
  assert.deepEqual(entries.map(({ location, line }) => [location.id, line]), [
    ['98765432109876543210', 2], ['22', 2], ['22', 4],
  ]);
  assert.deepEqual(entries[0].body, {
    summary: 'Nowość; "duża"\nDostępna od dziś',
    topicType: 'STANDARD', languageCode: 'pl',
    scheduledTime: '2026-12-15T16:00:00.000Z',
    callToAction: { actionType: 'CALL' },
  });
  assert.equal(entries[2].body.scheduledTime, undefined);
});

test('CSV flags ambiguous rows, unknown destinations, exact duplicates and unsafe links', () => {
  const csv = [
    'wizytowki,tresc,publikacja,zdjecie_url',
    '22,Nowość,,',
    '111,Nowość,,',
    '22,Nowość,,',
    '22,Zdjęcie,,javascript:alert(1)',
    '22,Za późno,2026-11-30T09:00,',
    '22,Za dużo,pól,w tej,kolumnie',
  ].join('\n');
  const { entries, errors } = preparePostImport(csv, locations, now);
  assert.equal(entries.length, 1);
  assert.deepEqual(errors.map(({ line }) => line), [3, 4, 5, 6, 7]);
  assert.throws(() => preparePostImport('wizytowki;tresc\n22;"bez zamknięcia', locations, now), /niedomknięty/);
});

test('Warsaw publication times handle seasonal and explicitly disambiguated offsets', () => {
  assert.equal(googlePublishTime('2027-01-15T10:00', now), '2027-01-15T09:00:00.000Z');
  assert.equal(googlePublishTime('2027-07-15T10:00', now), '2027-07-15T08:00:00.000Z');
  assert.throws(() => googlePublishTime('2027-03-28T02:30', now), /pominięta/);
  assert.throws(() => googlePublishTime('2027-10-31T02:30', now), /dwa razy/);
  assert.throws(() => googlePublishTime('2027-02-29T10:00', now), /poprawną datę/);
  assert.equal(googlePublishTime('2027-10-31T02:30+02:00', now), '2027-10-31T00:30:00.000Z');
});

test('editing existing posts sends only modified fields and can remove a link or picture', () => {
  const post = {
    topicType: 'STANDARD', summary: 'Poprzednia treść', state: 'SCHEDULED',
    scheduledTime: '2027-10-31T00:30:00Z', media: [{ googleUrl: 'https://example.com/zdjecie.jpg' }],
    callToAction: { actionType: 'LEARN_MORE', url: 'https://example.com/' },
  };
  const fields = {
    tresc: 'Nowa treść', publikacja: '2027-10-31T02:30',
    zdjecie_url: 'https://example.com/zdjecie.jpg', przycisk: 'LEARN_MORE', przycisk_url: 'https://example.com/',
  };
  assert.deepEqual(prepareGooglePost(fields, { existing: post, now }), { summary: 'Nowa treść' });
  assert.deepEqual(
    prepareGooglePost({ ...fields, przycisk: '', przycisk_url: '', zdjecie_url: '' }, { existing: post, now }),
    { summary: 'Nowa treść', media: [], callToAction: null },
  );
});

test('offers carry the business-local interval and coupon details', () => {
  const offer = prepareGooglePost({
    typ: 'OFFER', tresc: 'Promocja zimowa', tytul: 'Zima', kod_kuponu: 'ZIMA',
    od: '2027-01-10T09:00', do: '2027-01-15T16:00', oferta_url: 'https://example.com/oferta',
  }, { now });
  assert.deepEqual(offer.event.schedule, {
    startDate: { year: 2027, month: 1, day: 10 }, startTime: { hours: 9, minutes: 0, seconds: 0 },
    endDate: { year: 2027, month: 1, day: 15 }, endTime: { hours: 16, minutes: 0, seconds: 0 },
  });
  assert.deepEqual(offer.offer, { couponCode: 'ZIMA', redeemOnlineUrl: 'https://example.com/oferta' });
  assert.equal(offer.callToAction, undefined);
});

test('location discovery paginates and deduplicates entries across organization and personal accounts', async () => {
  const api = googleProfileApi(() => 'token', async (url) => {
    switch (url.pathname + '?' + (url.searchParams.get('parentAccount') || url.searchParams.get('pageToken') || '')) {
      case '/v1/accounts?': return Response.json({
        accounts: [{ name: 'accounts/3', type: 'PERSONAL' }, { name: 'accounts/2', type: 'ORGANIZATION' }],
        nextPageToken: 'next',
      });
      case '/v1/accounts?next': return Response.json({});
      case '/v1/accounts?accounts/2': return Response.json({ accounts: [{ name: 'accounts/4', type: 'LOCATION_GROUP' }] });
      case '/v1/accounts/4/locations?': return Response.json({
        locations: [{ name: 'locations/11', title: 'Firma' }], nextPageToken: 'next',
      });
      case '/v1/accounts/4/locations?next': return Response.json({ locations: [{ name: 'locations/12', title: 'Inna' }] });
      case '/v1/accounts/3/locations?': return Response.json({
        locations: [{ name: 'locations/11', title: 'Firma' }, { name: 'locations/22', title: 'Osobna' }],
      });
      case '/v1/accounts/2/locations?': return Response.json({ error: { message: 'denied' } }, { status: 403 });
      default: assert.fail(String(url));
    }
  });
  const result = await api.locations();
  assert.deepEqual(result.locations.map(({ id, accountId }) => [id, accountId]), [['11', '4'], ['12', '4'], ['22', '3']]);
  assert.equal(result.warnings.length, 1);
});

test('Google writes use the active account and distinguish a lost confirmation from a rejected request', async () => {
  const requests = [];
  const api = googleProfileApi(() => 'token', async (url, options) => {
    requests.push({ url, options });
    if (options.method === 'POST') throw new TypeError('network');
    if (options.method === 'DELETE') return new Response(null, { status: 204 });
    return Response.json({});
  });
  await api.updatePost(locations[1], { name: 'accounts/99/locations/22/localPosts/789' }, { summary: 'Nowe', media: [] });
  assert.equal(requests[0].url.pathname, '/v4/accounts/3/locations/22/localPosts/789');
  assert.equal(requests[0].url.searchParams.get('updateMask'), 'summary,media');
  assert.deepEqual(JSON.parse(requests[0].options.body), { summary: 'Nowe', media: [] });
  await api.saveReply(locations[1], { reviewId: 'abc-def' }, 'Dziękujemy');
  assert.equal(requests[1].options.method, 'PUT');
  assert.equal(requests[1].url.pathname, '/v4/accounts/3/locations/22/reviews/abc-def/reply');
  await api.deleteReply(locations[1], { reviewId: 'abc-def' });
  await assert.rejects(api.createPost(locations[1], {}), { uncertain: true });
  assert.equal(requests.length, 4);
  const apiWithoutToken = googleProfileApi(() => '', () => assert.fail('an expired session makes no request'));
  await assert.rejects(apiWithoutToken.createPost(locations[1], {}), { status: 401, uncertain: false });
});
