import { isPostDate } from './post-schedule.mjs';

export const postTypes = { STANDARD: 'Aktualność', EVENT: 'Wydarzenie', OFFER: 'Oferta' };
export const postActions = {
  LEARN_MORE: 'Dowiedz się więcej', BOOK: 'Zarezerwuj', ORDER: 'Zamów',
  SHOP: 'Kup', SIGN_UP: 'Zarejestruj się', CALL: 'Zadzwoń',
};
export const csvColumns = ['tresc', 'publikacja', 'zdjecie'];
const supportedCsvColumns = new Set([
  ...csvColumns, 'zdjecie_url', 'wizytowki', 'typ', 'przycisk', 'przycisk_url',
  'tytul', 'od', 'do', 'kod_kuponu', 'oferta_url', 'warunki',
]);
export const photoFilePattern = /^[^<>:"/\\|?*\p{Cc}]+\.(?:jpe?g|png|webp)$/iu;

export function photoFileKey(name) {
  return name.normalize('NFC').toLowerCase();
}

export const importSizeLimit = 1024 * 1024;
const importRowLimit = 100;
const warsawDateTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Warsaw', dateStyle: 'short', timeStyle: 'medium',
});
const dateTimePattern = /^(\d{4}-\d{2}-\d{2})[T ]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?(Z|[+-]\d{2}:\d{2})?$/;

export function warsawInputTime(value) {
  const ms = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(ms) ? warsawDateTime.format(ms).replace(' ', 'T') : '';
}

function dateTimeFields(value) {
  const match = dateTimePattern.exec(value);
  if (!match || !isPostDate(match[1])) throw new Error('Podaj poprawną datę i godzinę.');
  const [, date, hours, minutes, seconds = '00', offset] = match;
  const [year, month, day] = date.split('-').map(Number);
  return {
    date: { year, month, day },
    time: { hours: +hours, minutes: +minutes, seconds: +seconds },
    iso: `${date}T${hours}:${minutes}:${seconds}`,
    offset,
  };
}

export function googlePublishTime(value, now = Date.now()) {
  const { iso, offset } = dateTimeFields(value);
  const localAsUtc = Date.parse(iso + 'Z');
  let ms;
  if (offset) {
    ms = Date.parse(iso + offset);
  } else {
    // Test the offsets on both sides of a possible Warsaw daylight-saving transition.
    const probes = [localAsUtc - 86400000, localAsUtc + 86400000];
    const offsets = new Set(probes.map((probe) => Date.parse(warsawInputTime(probe) + 'Z') - probe));
    const matches = [...offsets].map((delta) => localAsUtc - delta).filter((time) => warsawInputTime(time) === iso);
    if (matches.length !== 1) {
      throw new Error('Ta godzina w Warszawie jest pominięta lub występuje dwa razy. Wybierz inną godzinę albo podaj przesunięcie UTC w CSV.');
    }
    [ms] = matches;
  }
  if (!Number.isFinite(ms) || ms <= now) throw new Error('Termin publikacji musi przypadać w przyszłości.');
  return new Date(ms).toISOString();
}

export function safeWebUrl(value) {
  try {
    const url = new URL(value);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {
    // A blank, relative, or malformed URL cannot be used as a Google link.
  }
  return '';
}

function requireUrl(value, label) {
  const url = safeWebUrl(value);
  if (!url) throw new Error(`${label} musi być pełnym adresem HTTP lub HTTPS.`);
  return url;
}

function eventDateTime(date, time) {
  if (!date) return '';
  const pad = (value) => String(value ?? 0).padStart(2, '0');
  return `${date.year}-${pad(date.month)}-${pad(date.day)}T${pad(time?.hours)}:${pad(time?.minutes)}:${pad(time?.seconds)}`;
}

export function fieldsFromPost(post) {
  const schedule = post.event?.schedule;
  return {
    typ: post.topicType || 'STANDARD',
    tresc: post.summary || '',
    publikacja: post.state === 'SCHEDULED' ? warsawInputTime(post.scheduledTime) : '',
    zdjecie_url: (post.media || []).map((item) => item.sourceUrl || item.googleUrl).filter(Boolean).join('\n'),
    przycisk: post.callToAction?.actionType || '',
    przycisk_url: post.callToAction?.url || '',
    tytul: post.event?.title || '',
    od: eventDateTime(schedule?.startDate, schedule?.startTime),
    do: eventDateTime(schedule?.endDate, schedule?.endTime),
    kod_kuponu: post.offer?.couponCode || '',
    oferta_url: post.offer?.redeemOnlineUrl || '',
    warunki: post.offer?.termsConditions || '',
  };
}

export function prepareGooglePost(fields, { existing, now = Date.now() } = {}) {
  const field = (name) => {
    const value = String(fields[name] ?? '').trim();
    return ['publikacja', 'od', 'do'].includes(name) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)
      ? value + ':00'
      : value;
  };
  const previous = existing ? fieldsFromPost(existing) : null;
  const changed = (...names) => !previous || names.some((name) => field(name) !== previous[name].trim());
  const body = {};
  const put = (fieldName, value) => {
    if (existing || value !== null) body[fieldName] = value;
  };

  const summary = field('tresc');
  if (changed('tresc')) {
    if (summary.length > 1500) throw new Error('Treść może mieć maksymalnie 1500 znaków.');
    if (!summary) throw new Error('Podaj treść wpisu.');
    put('summary', summary);
  }

  const topicType = existing?.topicType || field('typ').toUpperCase() || 'STANDARD';
  if (!existing) {
    if (!Object.hasOwn(postTypes, topicType)) throw new Error('Typ wpisu musi być STANDARD, EVENT lub OFFER.');
    body.topicType = topicType;
    body.languageCode = 'pl';
  }

  if (changed('publikacja')) {
    const publish = field('publikacja');
    put('scheduledTime', publish ? googlePublishTime(publish, now) : null);
  }

  if (changed('zdjecie_url') && topicType !== 'ALERT') {
    const videoUrls = new Set((existing?.media || []).filter((item) => item.mediaFormat === 'VIDEO')
      .map((item) => safeWebUrl(item.sourceUrl || item.googleUrl)));
    const media = field('zdjecie_url').split(/\r?\n/).map((url) => url.trim()).filter(Boolean)
      .map((url) => {
        const sourceUrl = requireUrl(url, 'Link do zdjęcia');
        return { mediaFormat: videoUrls.has(sourceUrl) ? 'VIDEO' : 'PHOTO', sourceUrl };
      });
    if (existing || media.length) body.media = media;
  }

  if (topicType !== 'OFFER' && changed('przycisk', 'przycisk_url')) {
    const actionType = field('przycisk').toUpperCase();
    const url = field('przycisk_url');
    if (actionType && !Object.hasOwn(postActions, actionType)) throw new Error('Wybierz poprawny przycisk.');
    if ((!actionType || actionType === 'CALL') && url) throw new Error('Ten przycisk nie przyjmuje linku.');
    put('callToAction', actionType
      ? { actionType, ...(actionType === 'CALL' ? {} : { url: requireUrl(url, 'Link przycisku') }) }
      : null);
  } else if (!existing && topicType === 'OFFER' && (field('przycisk') || field('przycisk_url'))) {
    throw new Error('W ofercie użyj pola oferta_url.');
  }

  if (topicType === 'EVENT' || topicType === 'OFFER') {
    if (changed('tytul', 'od', 'do')) {
      const title = field('tytul');
      if (!title) throw new Error('Podaj tytuł wydarzenia lub oferty.');
      const start = dateTimeFields(field('od'));
      const end = dateTimeFields(field('do'));
      if (start.offset || end.offset) throw new Error('Daty od i do podaj w czasie lokalnym wizytówki.');
      if (end.iso < start.iso) throw new Error('Koniec nie może poprzedzać początku.');
      put('event', {
        title,
        schedule: { startDate: start.date, startTime: start.time, endDate: end.date, endTime: end.time },
        ...(existing?.event?.recurrenceInfo ? { recurrenceInfo: existing.event.recurrenceInfo } : {}),
      });
    }
  } else if (!existing && ['tytul', 'od', 'do'].some(field)) {
    throw new Error('Tytuł i daty od/do są dostępne dla wydarzeń i ofert.');
  }

  if (topicType === 'OFFER' && changed('kod_kuponu', 'oferta_url', 'warunki')) {
    const offer = {};
    if (field('kod_kuponu')) offer.couponCode = field('kod_kuponu');
    if (field('oferta_url')) offer.redeemOnlineUrl = requireUrl(field('oferta_url'), 'Link do oferty');
    if (field('warunki')) offer.termsConditions = field('warunki');
    put('offer', Object.keys(offer).length ? offer : null);
  } else if (!existing && topicType !== 'OFFER' && ['kod_kuponu', 'oferta_url', 'warunki'].some(field)) {
    throw new Error('Kod kuponu, link do oferty i warunki dotyczą tylko ofert.');
  }

  return body;
}

function parseCsv(input) {
  const csv = input.replace(/^\uFEFF/, '');
  const header = csv.trimStart().split(/[\r\n]/, 1)[0];
  const delimiter = header.match(/[;,]/)?.[0] ?? null;
  const records = [];
  let record = [];
  let value = '';
  let quoted = false;
  let closed = false;
  let line = 1;
  let rowLine = 1;
  const pushValue = () => {
    record.push(value.trim());
    value = '';
    closed = false;
  };

  for (let i = 0; i <= csv.length; i++) {
    const ch = csv[i];
    if (quoted) {
      if (ch === '"' && csv[i + 1] === '"') {
        value += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
        closed = true;
      } else if (ch === undefined) {
        throw new Error(`Wiersz ${rowLine} ma niedomknięty cudzysłów.`);
      } else {
        value += ch;
        if (ch === '\n') line++;
      }
      continue;
    }
    if (ch === delimiter) {
      pushValue();
    } else if (ch === '\n' || ch === '\r' || ch === undefined) {
      pushValue();
      if (record.some(Boolean)) records.push({ line: rowLine, record });
      record = [];
      if (ch === '\r' && csv[i + 1] === '\n') i++;
      rowLine = ++line;
    } else if (ch === '"' && !value.trim() && !closed) {
      quoted = true;
      value = '';
    } else if ((closed && ch.trim()) || ch === '"') {
      throw new Error(`Wiersz ${rowLine} ma niepoprawne cudzysłowy.`);
    } else if (!closed) {
      value += ch;
    }
  }
  return records;
}

export function preparePostImport(csv, location, now = Date.now()) {
  if (!location?.id) throw new Error('Wybierz wizytówkę do importu.');
  const [header, ...rows] = parseCsv(csv);
  if (!header || !rows.length) throw new Error('Plik CSV musi zawierać nagłówek i co najmniej jeden wpis.');
  const columns = header.record.map((name) => name.toLowerCase());
  if (!columns.includes('tresc')
    || new Set(columns).size !== columns.length
    || columns.some((name) => !supportedCsvColumns.has(name))) {
    throw new Error('Niepoprawny nagłówek CSV. Pobierz wzór z panelu. Obowiązkowa kolumna to tresc.');
  }
  if (rows.length > importRowLimit) {
    throw new Error(`Jeden import może zawierać maksymalnie ${importRowLimit} wpisów.`);
  }
  const entries = [];
  const errors = [];
  const seen = new Set();

  for (const { line, record } of rows) {
    try {
      if (record.length !== columns.length) throw new Error('Liczba pól nie zgadza się z nagłówkiem.');
      const fields = Object.fromEntries(columns.map((column, i) => [column, record[i]]));
      if (fields.wizytowki && fields.wizytowki.split('|').some((id) => id.trim() !== location.id)) {
        throw new Error('Ten wiersz wskazuje inną wizytówkę. Przenieś go do osobnego pliku i wybierz właściwą wizytówkę.');
      }
      const photo = fields.zdjecie;
      const photoName = photo && photoFilePattern.test(photo) ? photo : '';
      if (photo && !photoName) {
        const url = safeWebUrl(photo);
        if (!url) throw new Error('Podaj nazwę zdjęcia z biblioteki tej firmy albo publiczny adres HTTP lub HTTPS.');
        fields.zdjecie_url = [fields.zdjecie_url, url].filter(Boolean).join('\n');
      }
      const body = prepareGooglePost(fields, { now });
      const key = JSON.stringify([body, photoFileKey(photoName)]);
      if (seen.has(key)) throw new Error('Ten sam wpis występuje już w pliku.');
      seen.add(key);
      entries.push({ line, body, status: 'ready', ...(photoName ? { photoName } : {}) });
    } catch (error) {
      errors.push({ line, message: error.message });
    }
  }
  return { entries, errors };
}
