import assert from 'node:assert/strict';
import test from 'node:test';
import worker, { PhotoLibrary, PostPhotoStorage } from '../workers/google-post-photos/index.mjs';

const endpoint = 'https://photos.example.test/photos';
const origin = 'https://panel.example.test';
const jpeg = Uint8Array.of(0xff, 0xd8, 0xff, 0xff, 0xd9);
const token = (uid = 'admin', provider = 'password') => 'header.' + Buffer.from(JSON.stringify({
  sub: uid, aud: 'project', iss: 'https://securetoken.google.com/project',
  exp: Date.now() / 1000 + 300, firebase: { sign_in_provider: provider },
})).toString('base64url') + '.signature';

test('the photo worker requires the panel admin and lets Google fetch saved images without a session', async (t) => {
  const storage = new Map();
  const bucket = new PostPhotoStorage({ storage: { get: storage.get.bind(storage), put: storage.set.bind(storage) } });
  const env = {
    PANEL_ORIGIN: origin,
    PANEL_ADMIN_UID: 'admin',
    FIREBASE_PROJECT_ID: 'project',
    FIREBASE_WEB_API_KEY: 'test-key',
    POST_PHOTOS: {
      getByName: () => ({ fetch: (input, init) => bucket.fetch(new Request(input, init)) }),
    },
  };
  const send = (input, init) => worker.fetch(new Request(input, init), env);
  let user = null;
  const lookup = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url.host, 'identitytoolkit.googleapis.com');
    assert.ok(JSON.parse(init.body).idToken);
    return user ? Response.json({ users: [user] }) : new Response(null, { status: 400 });
  });
  const upload = (authorization, { body = jpeg, type = 'image/jpeg', requestOrigin = origin } = {}) => send(endpoint, {
    method: 'POST',
    headers: { Origin: requestOrigin, Authorization: authorization, 'Content-Type': type },
    body,
  });

  const preflight = await send(endpoint, { method: 'OPTIONS', headers: { Origin: origin } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin);
  assert.equal((await upload(`Bearer ${token()}`, { requestOrigin: 'https://other.example.test' })).status, 403);
  assert.equal((await upload('')).status, 401);
  assert.equal((await upload(`Bearer ${token('other')}`)).status, 401);
  assert.equal((await upload(`Bearer ${token('admin', 'google.com')}`)).status, 401);
  assert.equal(lookup.mock.callCount(), 0);
  const authorization = `Bearer ${token()}`;
  assert.equal((await upload(authorization)).status, 401);
  user = { localId: 'admin', disabled: true };
  assert.equal((await upload(authorization)).status, 401);
  user = { localId: 'admin' };
  assert.equal((await upload(authorization, { body: Uint8Array.of(0, 1, 2) })).status, 415);
  assert.equal((await upload(authorization, { type: 'text/html' })).status, 415);
  assert.equal((await upload(authorization, { body: new Uint8Array(1536 * 1024 + 1) })).status, 413);
  assert.equal(storage.size, 0);

  const saved = await upload(authorization);
  assert.equal(saved.status, 201);
  const { url } = await saved.json();
  assert.match(url, /\/photos\/[a-f0-9]{64}\.jpg$/);
  assert.equal((await (await upload(authorization)).json()).url, url);
  assert.equal(storage.size, 1);
  const publicPhoto = await send(url);
  assert.equal(publicPhoto.headers.get('Content-Type'), 'image/jpeg');
  assert.deepEqual(new Uint8Array(await publicPhoto.arrayBuffer()), jpeg);
  const head = await send(url, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('Content-Length'), String(jpeg.length));
  assert.equal(await head.text(), '');
  assert.equal((await send(url, { method: 'PUT' })).status, 404);
  assert.equal((await send(endpoint)).status, 404);
});

function namespace(ObjectClass) {
  const objects = new Map();
  return {
    getByName(name) {
      if (!objects.has(name)) {
        const values = new Map();
        let nextAlarm = null;
        const storage = {
          get: (key) => Array.isArray(key)
            ? new Map(key.filter((item) => values.has(item)).map((item) => [item, values.get(item)]))
            : values.get(key),
          put: (key, value) => values.set(key, value),
          delete: (keys) => (Array.isArray(keys) ? keys : [keys]).forEach((key) => values.delete(key)),
          list: ({ prefix }) => new Map([...values].filter(([key]) => key.startsWith(prefix))),
          getAlarm: () => nextAlarm,
          setAlarm: (value) => { nextAlarm = value; },
          transaction: (callback) => callback(storage),
        };
        objects.set(name, new ObjectClass({ storage }));
      }
      return { fetch: (input, init) => objects.get(name).fetch(new Request(input, init)) };
    },
  };
}

test('packs stay private and separate by location, and deleting them preserves Google photo URLs', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ users: [{ localId: 'admin' }] }));
  const env = {
    PANEL_ORIGIN: origin,
    PANEL_ADMIN_UID: 'admin',
    FIREBASE_PROJECT_ID: 'project',
    FIREBASE_WEB_API_KEY: 'test-key',
    POST_PHOTOS: namespace(PostPhotoStorage),
    PHOTO_LIBRARIES: namespace(PhotoLibrary),
  };
  const headers = { Origin: origin, Authorization: `Bearer ${token()}` };
  const send = (path, method = 'GET', overrides = {}) => worker.fetch(new Request(new URL(path, endpoint), {
    method, ...overrides, headers: { ...headers, ...overrides.headers },
  }), env);
  const pack = crypto.randomUUID();
  const otherPack = crypto.randomUUID();
  const image = crypto.randomUUID();
  const libraryA = '/libraries/321';
  const libraryB = '/libraries/987';
  const imagePath = (library, id = pack) => `${library}/${id}/photos/${image}`;
  const stage = (library, id, name) => send(imagePath(library, id), 'PUT', {
    body: jpeg,
    headers: { 'Content-Type': 'image/jpeg', 'X-Photo-Name': encodeURIComponent(name) },
  });
  const commit = (library, id, count = 1) => send(`${library}/${id}`, 'PUT', {
    body: JSON.stringify({ count, name: 'Wiosna' }),
  });

  assert.equal((await send(libraryA, 'GET', { headers: { Authorization: '' } })).status, 401);
  assert.equal((await stage(libraryA, pack, 'Śruba.webp')).status, 204);
  assert.deepEqual(await (await send(libraryA)).json(), { packs: [] });
  assert.equal((await send(imagePath(libraryA))).status, 404);
  assert.equal((await commit(libraryA, pack, 2)).status, 409);
  assert.equal((await commit(libraryA, pack)).status, 200);
  assert.equal((await commit(libraryA, pack)).status, 200);
  const { packs } = await (await send(libraryA)).json();
  assert.equal(packs.length, 1);
  assert.deepEqual(packs[0].photos, [{ id: image, name: 'Śruba.webp' }]);
  assert.deepEqual(await (await send(libraryB)).json(), { packs: [] });
  assert.equal((await send(imagePath(libraryB))).status, 404);
  assert.equal((await stage(libraryA, otherPack, 'ŚRUBA.WEBP'.normalize('NFD'))).status, 204);
  assert.equal((await commit(libraryA, otherPack)).status, 409);
  assert.equal((await stage(libraryB, otherPack, 'Śruba.webp')).status, 204);
  assert.equal((await commit(libraryB, otherPack)).status, 200);

  const privateImage = await send(imagePath(libraryA));
  assert.equal(privateImage.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(new Uint8Array(await privateImage.arrayBuffer()), jpeg);
  const { url } = await (await send(imagePath(libraryA), 'POST')).json();
  assert.equal((await send(`${libraryA}/${pack}`, 'DELETE')).status, 204);
  assert.equal((await send(imagePath(libraryA), 'POST')).status, 404);
  assert.deepEqual(await (await send(libraryA)).json(), { packs: [] });
  assert.equal((await send(libraryB)).status, 200);
  assert.deepEqual(new Uint8Array(await (await worker.fetch(new Request(url), env)).arrayBuffer()), jpeg);
  assert.equal((await commit(libraryA, otherPack)).status, 200);
});
