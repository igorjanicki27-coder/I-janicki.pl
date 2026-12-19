import { requirePanelUser } from './firebase.js?v=23';
import { photoFileKey, photoFilePattern } from './google-posts.mjs?v=5';

const storageOrigin = 'https://i-janicki-google-photos.kontakt-b52.workers.dev';
const maxSourceSize = 15 * 1024 * 1024;
const maxUploadSize = 1536 * 1024;
const minDimension = 250;
const maxDimension = 1600;
const uploaded = new WeakMap();
export const photoAccept = '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp';
export const maxPackPhotos = 100;

export function validatePhotoFile(file) {
  if (!photoFilePattern.test(file.name)) throw new Error(`${file.name} — wybierz plik JPG, PNG lub WebP.`);
  if (!file.size || file.size > maxSourceSize) throw new Error(`${file.name} — wybierz zdjęcie o rozmiarze do 15 MB.`);
}

async function jpegFromFile(file, { forProfile = false } = {}) {
  validatePhotoFile(file);
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(`Nie udało się otworzyć zdjęcia ${file.name}.`);
  }
  try {
    const { width, height } = bitmap;
    if (Math.min(width, height) < minDimension) {
      throw new Error(`${file.name} — zdjęcie musi mieć co najmniej 250 × 250 pikseli.`);
    }
    const minSize = forProfile ? 10 * 1024 : 1;
    if (forProfile && ['image/jpeg', 'image/png'].includes(file.type) && file.size >= minSize && file.size <= 5 * 1024 * 1024) {
      return file;
    }
    const scale = Math.min(1, maxDimension / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(minDimension, Math.round(width * scale));
    canvas.height = Math.max(minDimension, Math.round(height * scale));
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    const scaledWidth = width * scale;
    const scaledHeight = height * scale;
    context.drawImage(bitmap, (canvas.width - scaledWidth) / 2, (canvas.height - scaledHeight) / 2, scaledWidth, scaledHeight);
    for (const quality of forProfile ? [1, 0.9, 0.75, 0.6] : [0.9, 0.75, 0.6]) {
      const jpeg = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (jpeg?.type === 'image/jpeg' && jpeg.size >= minSize && jpeg.size <= maxUploadSize) return jpeg;
    }
    throw new Error(forProfile
      ? `${file.name} — nie udało się przygotować zdjęcia w wymaganym przez Google rozmiarze (10 KB–5 MB).`
      : `Nie udało się przygotować zdjęcia ${file.name} do wysłania.`);
  } finally {
    bitmap.close();
  }
}

export function prepareProfilePhoto(file) {
  return jpegFromFile(file, { forProfile: true });
}

async function requestStorage(path, { method = 'GET', headers = {}, body } = {}) {
  const user = await requirePanelUser();
  const idToken = await user.getIdToken();
  let response;
  try {
    response = await fetch(storageOrigin + path, {
      method,
      headers: { ...headers, Authorization: `Bearer ${idToken}` },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new Error('Nie udało się połączyć z magazynem zdjęć. Spróbuj ponownie.');
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const message = response.status === 401
      ? 'Zaloguj się ponownie do panelu Firma, aby używać biblioteki zdjęć.'
      : data?.error || `Magazyn zdjęć zwrócił błąd HTTP ${response.status}.`;
    throw Object.assign(new Error(message), { storageStatus: response.status });
  }
  return response;
}

async function publicUrl(response) {
  const { url } = await response.json();
  const prefix = storageOrigin + '/photos/';
  if (typeof url !== 'string' || !url.startsWith(prefix) || !/^[a-f0-9]{64}\.jpg$/.test(url.slice(prefix.length))) {
    throw new Error('Magazyn zdjęć nie zwrócił prawidłowego adresu pliku.');
  }
  return url;
}

export async function uploadPostPhoto(file) {
  if (uploaded.has(file)) return uploaded.get(file);
  const image = await jpegFromFile(file);
  const url = await publicUrl(await requestStorage('/photos', {
    method: 'POST', headers: { 'Content-Type': image.type }, body: image,
  }));
  uploaded.set(file, url);
  return url;
}

const libraryPath = (location) => `/libraries/${location.id}`;
const photoPath = (location, photo) => `${libraryPath(location)}/${photo.packId}/photos/${photo.id}`;

export async function listPhotoPacks(location) {
  const { packs } = await (await requestStorage(libraryPath(location))).json();
  return packs;
}

export async function previewLibraryPhoto(location, photo) {
  return (await requestStorage(photoPath(location, photo))).blob();
}

export async function publishLibraryPhoto(location, photo) {
  return publicUrl(await requestStorage(photoPath(location, photo), { method: 'POST' }));
}

export async function deletePhotoPack(location, id) {
  await requestStorage(`${libraryPath(location)}/${id}`, { method: 'DELETE' });
}

export async function uploadPhotoPack(location, name, files, onProgress) {
  if (!name || name.length > 120 || !files.length || files.length > maxPackPhotos) {
    throw new Error(`Podaj nazwę paczki i wybierz od 1 do ${maxPackPhotos} zdjęć.`);
  }
  const names = new Set();
  for (const file of files) {
    validatePhotoFile(file);
    const key = photoFileKey(file.name.trim());
    if (names.has(key)) throw new Error(`Paczka zawiera kilka zdjęć o nazwie „${file.name}”.`);
    names.add(key);
  }
  const id = crypto.randomUUID();
  const path = `${libraryPath(location)}/${id}`;
  let committing = false;
  try {
    for (const [index, file] of files.entries()) {
      onProgress(`Przesyłanie zdjęć · ${index + 1} z ${files.length}`);
      const body = await jpegFromFile(file);
      await requestStorage(`${path}/photos/${crypto.randomUUID()}`, {
        method: 'PUT', body, headers: { 'Content-Type': body.type, 'X-Photo-Name': encodeURIComponent(file.name) },
      });
    }
    committing = true;
    onProgress('Zapisywanie paczki…');
    await requestStorage(path, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, count: files.length }),
    });
  } catch (error) {
    if (committing && (!error.storageStatus || error.storageStatus >= 500)) {
      const packs = await listPhotoPacks(location).catch(() => []);
      if (packs.some((pack) => pack.id === id)) return;
      throw Object.assign(new Error('Brak potwierdzenia zapisu. Zamknij okno i odśwież bibliotekę zdjęć.'), { uncertain: true });
    }
    await deletePhotoPack(location, id).catch(() => {});
    throw error;
  }
}
