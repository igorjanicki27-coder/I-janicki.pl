const id = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const libraryPath = new RegExp(`^/libraries/(\\d{1,32})(?:/(${id})(?:/photos/(${id}))?)?$`);
const photoNamePattern = /^[^<>:"/\\|?*\p{Cc}]+\.(?:jpe?g|png|webp)$/iu;
const day = 24 * 60 * 60 * 1000;
const draftLifetime = day;
const packLifetime = 30 * day;
const maxPhotos = 100;
const libraryLimitBytes = 500_000_000;
const nameKey = (name) => name.normalize('NFC').toLowerCase();
const draftKey = (pack) => `draft:${pack}`;
const packKey = (pack) => `pack:${pack}`;
const photoKey = (pack, photo) => `image:${pack}:${photo}`;
const failure = (status, error) => Response.json({ error }, { status });
const empty = (status = 204) => new Response(null, { status });

async function photoBytes(storage, pack, record) {
  if (Number.isSafeInteger(record.bytes)) return record.bytes;
  let bytes = 0;
  for (const { id } of record.photos) {
    const photo = await storage.get(photoKey(pack, id), { noCache: true });
    bytes += photo?.byteLength ?? 0;
  }
  return bytes;
}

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
      const packs = await this.cleanUp();
      return Response.json({ packs: packs.sort((a, b) => b.createdAt - a.createdAt) });
    }
    if (request.method === 'DELETE') {
      await this.remove(pack);
      return empty();
    }
    if (request.method === 'GET' && photo) {
      const key = photoKey(pack, photo);
      const values = await this.storage.get([packKey(pack), key]);
      const saved = values.get(packKey(pack));
      if (!saved || saved.createdAt + packLifetime <= Date.now() || !values.has(key)) {
        return failure(404, 'Zdjęcia nie ma już w bibliotece wybranej firmy.');
      }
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
      const key = photoKey(pack, photo);
      const previous = photos.length < draft.photos.length ? await txn.get(key, { noCache: true }) : undefined;
      const bytes = await photoBytes(txn, pack, draft) - (previous?.byteLength ?? 0) + content.byteLength;
      await txn.put(draftKey(pack), { ...draft, bytes, photos: [...photos, { id: photo, name }] });
      await txn.put(key, content);
      await this.scheduleCleanup(draft.createdAt + draftLifetime);
      return '';
    });
    if (error) return failure(409, error);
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
      const now = Date.now();
      const saved = await txn.get(packKey(pack));
      if (saved && saved.createdAt + packLifetime > now) return { value: saved };
      const draft = await txn.get(draftKey(pack));
      if (!draft || draft.photos.length !== count || draft.createdAt + draftLifetime <= now) {
        return { error: 'Nie dotarły wszystkie zdjęcia z paczki.' };
      }
      const bytes = await photoBytes(txn, pack, draft);
      const existing = await txn.list({ prefix: 'pack:' });
      const active = [];
      let totalBytes = bytes;
      for (const [key, record] of existing) {
        if (record.createdAt + packLifetime <= now) continue;
        const size = await photoBytes(txn, record.id, record);
        active.push({ key, record, size });
        totalBytes += size;
      }
      active.sort((a, b) => a.record.createdAt - b.record.createdAt);
      let evictCount = 0;
      while (totalBytes > libraryLimitBytes && evictCount < active.length) {
        totalBytes -= active[evictCount].size;
        evictCount++;
      }
      const retained = active.slice(evictCount);
      const used = new Set(retained.flatMap(({ record }) => record.photos.map(({ name }) => nameKey(name))));
      const duplicate = draft.photos.find((photo) => used.has(nameKey(photo.name)));
      if (duplicate) return { error: `Zdjęcie „${duplicate.name}” jest już w bibliotece tej firmy.` };

      for (const { key, record } of active.slice(0, evictCount)) {
        await txn.delete([key, ...record.photos.map(({ id }) => photoKey(record.id, id))]);
      }
      for (const { key, record, size } of retained) {
        if (record.bytes === undefined) await txn.put(key, { ...record, bytes: size });
      }
      const value = { id: pack, name, createdAt: now, bytes, photos: draft.photos };
      await txn.put(packKey(pack), value);
      await txn.delete(draftKey(pack));
      await this.scheduleCleanup(now + packLifetime);
      return { value };
    });
    return result.error ? failure(409, result.error) : Response.json(result.value);
  }

  async remove(pack) {
    await this.storage.transaction(async (txn) => {
      const values = await txn.get([packKey(pack), draftKey(pack)]);
      const saved = values.get(packKey(pack));
      const draft = values.get(draftKey(pack));
      const photos = (saved || draft)?.photos || [];
      await txn.delete([draftKey(pack), packKey(pack), ...photos.map(({ id }) => photoKey(pack, id))]);
    });
  }

  async scheduleCleanup(expiresAt) {
    // SQLite-backed Durable Objects include alarm operations in the current transaction.
    const alarmAt = await this.storage.getAlarm();
    if (alarmAt === null || expiresAt < alarmAt) await this.storage.setAlarm(expiresAt);
  }

  async cleanUp() {
    return this.storage.transaction(async (txn) => {
      const now = Date.now();
      const packs = [];
      let next = Infinity;
      for (const [prefix, lifetime] of [['pack:', packLifetime], ['draft:', draftLifetime]]) {
        const records = await txn.list({ prefix });
        for (const [key, record] of records) {
          const expiresAt = record.createdAt + lifetime;
          if (expiresAt <= now) {
            const pack = key.slice(prefix.length);
            await txn.delete([key, ...record.photos.map(({ id }) => photoKey(pack, id))]);
          } else {
            if (prefix === 'pack:') packs.push(record);
            next = Math.min(next, expiresAt);
          }
        }
      }
      if (Number.isFinite(next)) await this.scheduleCleanup(next);
      return packs;
    });
  }

  async alarm() {
    await this.cleanUp();
  }
}
