const id = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const libraryPath = new RegExp(`^/libraries/(\\d{1,32})(?:/(${id})(?:/photos/(${id}))?)?$`);
const photoNamePattern = /^[^<>:"/\\|?*\p{Cc}]+\.(?:jpe?g|png|webp)$/iu;
const draftLifetime = 24 * 60 * 60 * 1000;
const maxPhotos = 100;
const nameKey = (name) => name.normalize('NFC').toLowerCase();
const draftKey = (pack) => `draft:${pack}`;
const packKey = (pack) => `pack:${pack}`;
const photoKey = (pack, photo) => `image:${pack}:${photo}`;
const failure = (status, error) => Response.json({ error }, { status });
const empty = (status = 204) => new Response(null, { status });

export function libraryRoute(url) {
  const match = libraryPath.exec(url.pathname);
  if (!match) return null;
  const [, location, pack, photo] = match;
  const methods = photo ? ['GET', 'PUT', 'POST'] : pack ? ['PUT', 'DELETE'] : ['GET'];
  return { location, pack, photo, methods };
}

export class PhotoLibrary {
  constructor(state) {
    this.storage = state.storage;
  }

  async fetch(request) {
    const route = libraryRoute(new URL(request.url));
    if (!route?.methods.includes(request.method)) return empty(404);
    const { pack, photo } = route;
    if (!pack) {
      const packs = await this.storage.list({ prefix: 'pack:' });
      return Response.json({ packs: [...packs.values()].sort((a, b) => b.createdAt - a.createdAt) });
    }
    if (request.method === 'DELETE') {
      await this.remove(pack);
      return empty();
    }
    if (request.method === 'GET' && photo) {
      const key = photoKey(pack, photo);
      const values = await this.storage.get([packKey(pack), key]);
      if (!values.has(packKey(pack)) || !values.has(key)) return failure(404, 'Zdjęcia nie ma już w bibliotece wybranej firmy.');
      return new Response(values.get(key), { headers: { 'Content-Type': 'image/jpeg' } });
    }
    if (request.method === 'PUT' && photo) return this.stage(request, pack, photo);
    if (request.method === 'PUT') return this.commit(request, pack);
    return empty(404);
  }

  async stage(request, pack, photo) {
    let name;
    try {
      name = decodeURIComponent(request.headers.get('X-Photo-Name') || '').trim().normalize('NFC');
    } catch {
      return failure(400, 'Nieprawidłowa nazwa zdjęcia.');
    }
    if (name.length > 255 || !photoNamePattern.test(name)) return failure(400, 'Nieprawidłowa nazwa zdjęcia.');
    const content = await request.arrayBuffer();
    const error = await this.storage.transaction(async (txn) => {
      if (await txn.get(packKey(pack))) return 'Ta paczka została już zapisana.';
      const draft = await txn.get(draftKey(pack)) || { createdAt: Date.now(), photos: [] };
      const photos = draft.photos.filter(({ id }) => id !== photo);
      if (photos.length >= maxPhotos) return 'Jedna paczka może zawierać do 100 zdjęć.';
      if (photos.some((item) => nameKey(item.name) === nameKey(name))) return `Paczka zawiera już plik „${name}”.`;
      await txn.put(draftKey(pack), { ...draft, photos: [...photos, { id: photo, name }] });
      await txn.put(photoKey(pack, photo), content);
      return '';
    });
    if (error) return failure(409, error);
    if (await this.storage.getAlarm() === null) await this.storage.setAlarm(Date.now() + draftLifetime);
    return empty();
  }

  async commit(request, pack) {
    const input = await request.json().catch(() => null);
    const name = typeof input?.name === 'string' ? input.name.trim() : '';
    const count = input?.count;
    if (!name || name.length > 120 || !Number.isInteger(count) || count < 1 || count > maxPhotos) {
      return failure(400, 'Podaj nazwę paczki i wybierz od 1 do 100 zdjęć.');
    }
    const result = await this.storage.transaction(async (txn) => {
      const saved = await txn.get(packKey(pack));
      if (saved) return { value: saved };
      const draft = await txn.get(draftKey(pack));
      if (draft?.photos.length !== count) return { error: 'Nie dotarły wszystkie zdjęcia z paczki.' };
      const existing = await txn.list({ prefix: 'pack:' });
      const used = new Set([...existing.values()].flatMap(({ photos }) => photos.map((photo) => nameKey(photo.name))));
      const duplicate = draft.photos.find((photo) => used.has(nameKey(photo.name)));
      if (duplicate) return { error: `Zdjęcie „${duplicate.name}” jest już w bibliotece tej firmy.` };
      const value = { id: pack, name, createdAt: Date.now(), photos: draft.photos };
      await txn.put(packKey(pack), value);
      await txn.delete(draftKey(pack));
      return { value };
    });
    return result.error ? failure(409, result.error) : Response.json(result.value);
  }

  async remove(pack, { onlyExpired = false } = {}) {
    await this.storage.transaction(async (txn) => {
      const draft = await txn.get(draftKey(pack));
      const saved = onlyExpired ? null : await txn.get(packKey(pack));
      if (onlyExpired && (!draft || draft.createdAt + draftLifetime > Date.now())) return;
      const photos = (saved || draft)?.photos || [];
      await txn.delete([draftKey(pack), ...(onlyExpired ? [] : [packKey(pack)]), ...photos.map(({ id }) => photoKey(pack, id))]);
    });
  }

  async alarm() {
    const drafts = await this.storage.list({ prefix: 'draft:' });
    let next = Infinity;
    for (const [key, draft] of drafts) {
      const expiresAt = draft.createdAt + draftLifetime;
      if (expiresAt <= Date.now()) await this.remove(key.slice('draft:'.length), { onlyExpired: true });
      else next = Math.min(next, expiresAt);
    }
    if (Number.isFinite(next)) await this.storage.setAlarm(next);
  }
}
