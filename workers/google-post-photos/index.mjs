import { libraryRoute } from './library.mjs';
export { PhotoLibrary } from './library.mjs';

const maxBytes = 1536 * 1024;
const photoPath = /^\/photos\/([a-f0-9]{64})\.jpg$/;

async function isPanelAdmin(request, env) {
  const token = request.headers.get('Authorization')?.match(/^Bearer ([\w.-]{1,4096})$/)?.[1];
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  let claims;
  try {
    claims = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
  } catch {
    return false;
  }
  if (claims?.sub !== env.PANEL_ADMIN_UID || claims.aud !== env.FIREBASE_PROJECT_ID
    || claims.iss !== `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`
    || claims.firebase?.sign_in_provider !== 'password'
    || !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000) return false;

  // The token claims above are only a filter. Firebase must validate the signed token.
  const url = new URL('https://identitytoolkit.googleapis.com/v1/accounts:lookup');
  url.searchParams.set('key', env.FIREBASE_WEB_API_KEY);
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken: token }),
    signal: AbortSignal.timeout(10000),
    redirect: 'manual',
  });
  if (!response.ok) {
    if (response.status === 400 || response.status === 401) return false;
    throw new Error('Firebase lookup failed');
  }
  const { users } = await response.json();
  return users?.some(({ localId, disabled }) => localId === env.PANEL_ADMIN_UID && !disabled) ?? false;
}

async function readBody(request, limit) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function validatedPhoto(request) {
  if (request.headers.get('Content-Type') !== 'image/jpeg') return { status: 415 };
  if (Number(request.headers.get('Content-Length')) > maxBytes) return { status: 413 };
  const bytes = await readBody(request, maxBytes);
  if (!bytes) return { status: 413 };
  return jpegSignature(bytes) ? { bytes } : { status: 415 };
}

function jpegSignature(bytes) {
  return bytes.length >= 5
    && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9;
}

export class PostPhotoStorage {
  constructor(state) {
    this.storage = state.storage;
  }

  async fetch(request) {
    const key = new URL(request.url).pathname;
    if (request.method === 'PUT') {
      await this.storage.put(key, await request.arrayBuffer());
      return new Response(null, { status: 204 });
    }
    const photo = await this.storage.get(key);
    if (!photo) return new Response(null, { status: 404 });
    return new Response(request.method === 'HEAD' ? null : photo, {
      headers: {
        'Content-Type': 'image/jpeg',
        'Content-Length': photo.byteLength.toString(),
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        'X-Robots-Tag': 'noindex',
      },
    });
  }
}

async function publicPhoto(photo, url, env) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', photo));
  const id = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const photoUrl = new URL(`/photos/${id}.jpg`, url.origin);
  const saved = await env.POST_PHOTOS.getByName(id.slice(0, 2)).fetch(photoUrl.toString(), { method: 'PUT', body: photo });
  return saved.ok ? Response.json({ url: photoUrl.href }, { status: 201 }) : new Response(null, { status: 503 });
}

async function handleLibrary(request, url, route, env) {
  const library = env.PHOTO_LIBRARIES.getByName(route.location);
  if (request.method === 'POST' && route.photo) {
    const image = await library.fetch(url.href);
    return image.ok ? publicPhoto(await image.arrayBuffer(), url, env) : image;
  }
  const options = { method: request.method };
  if (request.method === 'PUT' && route.photo) {
    const { status, bytes } = await validatedPhoto(request);
    if (status) return new Response(null, { status });
    options.body = bytes;
    options.headers = { 'X-Photo-Name': request.headers.get('X-Photo-Name') || '' };
  } else if (request.method === 'PUT') {
    const body = await readBody(request, 4096);
    if (!body) return new Response(null, { status: 413 });
    options.body = body;
    options.headers = { 'Content-Type': 'application/json' };
  }
  return library.fetch(url.href, options);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const [, hash] = photoPath.exec(url.pathname) ?? [];
    if (hash && (request.method === 'GET' || request.method === 'HEAD')) {
      return env.POST_PHOTOS.getByName(hash.slice(0, 2)).fetch(request);
    }
    const library = libraryRoute(url);
    const methods = library?.methods || (url.pathname === '/photos' ? ['POST'] : []);
    if (!methods.length || (request.method !== 'OPTIONS' && !methods.includes(request.method))) {
      return new Response(null, { status: 404 });
    }
    if (request.headers.get('Origin') !== env.PANEL_ORIGIN) return new Response(null, { status: 403 });

    const headers = {
      'Access-Control-Allow-Origin': env.PANEL_ORIGIN,
      'Vary': 'Origin',
      'Cache-Control': 'no-store',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: {
      ...headers,
      'Access-Control-Allow-Methods': methods.join(', '),
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Photo-Name',
      'Access-Control-Max-Age': '3600',
    } });

    const empty = (status) => new Response(null, { status, headers });
    try {
      if (!await isPanelAdmin(request, env)) return empty(401);
      let response;
      if (library) {
        response = await handleLibrary(request, url, library, env);
      } else {
        const { status, bytes } = await validatedPhoto(request);
        if (status) return empty(status);
        response = await publicPhoto(bytes, url, env);
      }
      const resultHeaders = new Headers(response.headers);
      for (const [name, value] of Object.entries(headers)) resultHeaders.set(name, value);
      return new Response(response.body, { status: response.status, headers: resultHeaders });
    } catch {
      return empty(503);
    }
  },
};
