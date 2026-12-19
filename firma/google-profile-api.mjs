const accountApi = 'https://mybusinessaccountmanagement.googleapis.com/v1';
const locationApi = 'https://mybusinessbusinessinformation.googleapis.com/v1';
const managementApi = 'https://mybusiness.googleapis.com/v4';
const mediaUploadApi = 'https://mybusiness.googleapis.com/upload/v1/media';

export const businessScope = 'https://www.googleapis.com/auth/business.manage';

export class GoogleProfileError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }

  get uncertain() {
    return this.status === 0 || this.status === 408 || this.status >= 500;
  }
}

function locationPath(location) {
  return `accounts/${encodeURIComponent(location.accountId)}/locations/${encodeURIComponent(location.id)}`;
}

function itemPath(location, kind, nameOrId) {
  const id = nameOrId?.split('/').at(-1);
  if (!id || id === '.' || id === '..') throw new Error('Google nie zwrócił identyfikatora.');
  return `${locationPath(location)}/${kind}/${encodeURIComponent(id)}`;
}

async function allPages(getPage, key) {
  const items = [];
  let pageToken;
  do {
    const page = await getPage(pageToken);
    items.push(...(page[key] || []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return items;
}

export function googleProfileApi(getAccessToken, fetchImpl = fetch) {
  async function request(root, path, { method = 'GET', query = {}, body, image } = {}) {
    const token = getAccessToken();
    if (!token) throw new GoogleProfileError('Sesja Google wygasła. Połącz konto ponownie.', 401);
    const url = new URL(`${root}/${path}`);
    for (const [key, value] of Object.entries(query)) {
      if (value) url.searchParams.set(key, value);
    }
    let response;
    try {
      response = await fetchImpl(url, {
        method, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30000),
        headers: {
          Authorization: `Bearer ${token}`,
          ...(image ? { 'Content-Type': image.type } : body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: image || (body === undefined ? undefined : JSON.stringify(body)),
      });
    } catch {
      throw new GoogleProfileError('Nie otrzymano odpowiedzi z Google. Sprawdź połączenie.');
    }
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const messages = {
        401: 'Sesja Google wygasła. Połącz konto ponownie.',
        403: 'Google odmówił dostępu. Sprawdź włączone API i uprawnienia konta do wizytówki.',
        404: 'Google nie znalazł tego elementu lub wizytówki.',
        429: 'Google ograniczył liczbę żądań. Spróbuj ponownie za chwilę.',
      };
      const detail = response.status === 401 ? '' : data?.error?.message;
      throw new GoogleProfileError(
        [messages[response.status] || `Błąd Google (HTTP ${response.status}).`, detail].filter(Boolean).join(' '),
        response.status,
      );
    }
    if (!data && method !== 'DELETE' && !image) {
      throw new GoogleProfileError('Google zwrócił odpowiedź bez danych.');
    }
    return data || {};
  }

  return {
    async locations() {
      const accounts = await allPages((pageToken) => request(accountApi, 'accounts', {
        query: { pageSize: 20, pageToken },
      }), 'accounts');
      const locationGroups = new Map();
      for (const account of accounts.filter(({ type }) => type === 'LOCATION_GROUP')) {
        locationGroups.set(account.name, account);
      }
      const warnings = [];
      const otherAccounts = [];
      for (const account of accounts.filter(({ name }) => /^accounts\/\d+$/.test(name))) {
        if (account.type !== 'LOCATION_GROUP') otherAccounts.push(account);
        if (!['ORGANIZATION', 'USER_GROUP'].includes(account.type)) continue;
        try {
          const children = await allPages((pageToken) => request(accountApi, 'accounts', {
            query: { parentAccount: account.name, pageSize: 20, pageToken },
          }), 'accounts');
          for (const group of children.filter(({ type }) => type === 'LOCATION_GROUP')) {
            locationGroups.set(group.name, group);
          }
        } catch (error) {
          if (error.status === 401) throw error;
          warnings.push(`${account.accountName || account.name} — ${error.message}`);
        }
      }

      const locations = new Map();
      let loaded = 0;
      for (const account of [...locationGroups.values(), ...otherAccounts]) {
        if (!/^accounts\/\d+$/.test(account.name)) continue;
        try {
          const items = await allPages((pageToken) => request(locationApi, `${account.name}/locations`, {
            query: { readMask: 'name,title,storefrontAddress', pageSize: 100, pageToken },
          }), 'locations');
          loaded++;
          for (const item of items) {
            const id = /^locations\/(\d+)$/.exec(item.name)?.[1];
            if (!id || locations.has(id)) continue;
            const address = item.storefrontAddress;
            locations.set(id, {
              id, accountId: account.name.split('/')[1], title: item.title || 'Wizytówka Google',
              address: [...(address?.addressLines || []), address?.locality].filter(Boolean).join(', '),
            });
          }
        } catch (error) {
          if (error.status === 401) throw error;
          warnings.push(`${account.accountName || account.name} — ${error.message}`);
        }
      }
      if (!loaded && warnings.length) throw new GoogleProfileError(warnings[0], 403);
      return {
        locations: [...locations.values()].sort((a, b) => a.title.localeCompare(b.title, 'pl') || a.address.localeCompare(b.address, 'pl')),
        warnings,
      };
    },

    posts(location, pageToken) {
      return request(managementApi, `${locationPath(location)}/localPosts`, {
        query: { pageSize: 30, pageToken },
      });
    },

    createPost(location, body) {
      return request(managementApi, `${locationPath(location)}/localPosts`, { method: 'POST', body });
    },

    updatePost(location, post, body) {
      return request(managementApi, itemPath(location, 'localPosts', post.name), {
        method: 'PATCH', query: { updateMask: Object.keys(body).join(',') }, body,
      });
    },

    deletePost(location, post) {
      return request(managementApi, itemPath(location, 'localPosts', post.name), { method: 'DELETE' });
    },

    photos(location, pageToken) {
      return request(managementApi, `${locationPath(location)}/media`, {
        query: { pageSize: 30, pageToken },
      });
    },

    async uploadPhoto(location, image) {
      const path = `${locationPath(location)}/media`;
      const { resourceName } = await request(managementApi, `${path}:startUpload`, { method: 'POST' });
      if (typeof resourceName !== 'string' || !resourceName || resourceName === '.' || resourceName === '..') {
        throw new GoogleProfileError('Google nie zwrócił identyfikatora przesyłania.');
      }
      await request(mediaUploadApi, encodeURIComponent(resourceName), {
        method: 'POST', query: { upload_type: 'media' }, image,
      });
      try {
        return await request(managementApi, path, {
          method: 'POST', body: {
            mediaFormat: 'PHOTO', locationAssociation: { category: 'ADDITIONAL' }, dataRef: { resourceName },
          },
        });
      } catch (error) {
        if (error.uncertain) error.photoUploadUncertain = true;
        throw error;
      }
    },

    reviews(location, pageToken) {
      return request(managementApi, `${locationPath(location)}/reviews`, {
        query: { pageSize: 30, orderBy: 'updateTime desc', pageToken },
      });
    },

    saveReply(location, review, comment) {
      return request(managementApi, itemPath(location, 'reviews', review.name || review.reviewId) + '/reply', {
        method: 'PUT', body: { comment },
      });
    },

    deleteReply(location, review) {
      return request(managementApi, itemPath(location, 'reviews', review.name || review.reviewId) + '/reply', { method: 'DELETE' });
    },
  };
}
