import { escapeHtml as esc, icon, labeledInput, updateTopbar } from './core.js?v=64';
import { businessScope, googleProfileApi } from './google-profile-api.mjs?v=1';
import {
  csvColumns, fieldsFromPost, importSizeLimit, postActions, postTypes, prepareGooglePost, preparePostImport, safeWebUrl,
} from './google-posts.mjs?v=2';

const root = document.getElementById('app');
const dialog = document.createElement('dialog');
dialog.className = 'modal-card google-dialog';
document.getElementById('modalRoot').append(dialog);
updateTopbar({ firms: [], ui: {} }, 'google-profiles');

const clientKey = 'ijanicki_firma_google_oauth_client';
const clientIdPattern = /^[a-z\d][a-z\d-]*\.apps\.googleusercontent\.com$/i;
const productionOrigin = 'https://i-janicki.pl';
const productionClientId = '523870954948-t8r5bvtqmsflgvdc32pivoacf3mgko6k.apps.googleusercontent.com';
const settingsUrl = 'https://console.cloud.google.com/auth/clients?project=project-27801844-7e29-49ef-af6';
const sections = { posts: 'Wpisy', reviews: 'Opinie', import: 'Import CSV' };
const postStates = {
  LIVE: 'Opublikowany', PROCESSING: 'W przetwarzaniu', REJECTED: 'Odrzucony',
  SCHEDULED: 'Zaplanowany', RECURRING: 'Cykliczny',
};
const ratings = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
const dateFormat = new Intl.DateTimeFormat('pl-PL', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Warsaw',
});

const savedClientId = localStorage.getItem(clientKey) || '';
let clientId = clientIdPattern.test(savedClientId)
  ? savedClientId
  : (window.location.origin === productionOrigin ? productionClientId : '');
let accessToken = '';
let expiresAt = 0;
let oauthReady = false;
let oauthFailed = false;
let connecting = false;
let locations = [];
let warnings = [];
let selectedId;
let section = 'posts';
let data = { items: [] };
let listRequest = 0;
let onlyUnanswered = true;
let notice;
let batch;
let importing = false;
let readingFile = false;
let saving = false;
let submitDialog;
const submittedEntries = new Map();
const api = googleProfileApi(() => Date.now() < expiresAt ? accessToken : '');

function formattedDate(value) {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? dateFormat.format(ms) : '';
}

function locationName(location) {
  return [location.title, location.address].filter(Boolean).join(' — ');
}

function actionButton(action, label, { primary = false, disabled = false, index } = {}) {
  return `<button type="button" class="${primary ? 'primary-button' : 'ghost-button'} compact-button"
    data-google-action="${action}" ${index === undefined ? '' : `data-index="${index}"`} ${disabled ? 'disabled' : ''}>${label}</button>`;
}

function textArea(name, label, value = '', options = '') {
  return `<label class="field"><span>${label}</span><textarea rows="4" name="${name}" ${options}>${esc(value)}</textarea></label>`;
}

function selectField(name, label, labels, value, emptyLabel) {
  return `<label class="field"><span>${label}</span><select name="${name}">
    ${emptyLabel ? `<option value="">${emptyLabel}</option>` : ''}
    ${Object.entries(labels).map(([key, title]) =>
      `<option value="${esc(key)}" ${key === value ? 'selected' : ''}>${title}</option>`).join('')}
  </select></label>`;
}

function statusBox(message, bad = false) {
  return `<p class="google-message${bad ? ' is-error' : ''}" role="${bad ? 'alert' : 'status'}">${esc(message)}</p>`;
}

function renderSetup() {
  const connectLabel = connecting ? 'Łączenie…' : oauthReady ? 'Połącz konto Google' : 'Ładowanie logowania…';
  return `<section class="section-band google-setup" aria-labelledby="google-setup-title">
    <h2 id="google-setup-title">${clientId ? 'Połącz konto Google' : 'Konfiguracja dostępu'}</h2>
    ${clientId ? `
      <p class="table-note">Wybierz konto, którym zarządzasz wizytówkami.</p>
      <div class="google-actions">
        ${actionButton('connect', oauthFailed ? 'Spróbuj wczytać logowanie' : connectLabel, { primary: true, disabled: connecting || (!oauthReady && !oauthFailed) })}
        ${actionButton('settings', 'Ustawienia dostępu', { disabled: connecting })}
      </div>` : `
      <form class="google-settings" data-google-settings>
        <p class="table-note">Użyj publicznego identyfikatora klienta OAuth typu „Aplikacja internetowa” z projektu z dostępem do Business Profile. W autoryzowanych źródłach JavaScript dodaj <code>${esc(window.location.origin)}</code>.</p>
        ${labeledInput({ name: 'client', label: 'Google OAuth Client ID', required: true, placeholder: '….apps.googleusercontent.com' })}
        <div class="google-actions">
          <button type="submit" class="primary-button compact-button">Zapisz konfigurację</button>
          <a class="ghost-button compact-button" href="${settingsUrl}" target="_blank" rel="noopener noreferrer">Klienci OAuth w Google Cloud</a>
        </div>
      </form>`}
  </section>`;
}

function renderWarnings() {
  return warnings.length ? `<details class="section-band google-warnings">
    <summary>Google nie udostępnił części listy wizytówek</summary>
    <ul>${warnings.map((warning) => `<li>${esc(warning)}</li>`).join('')}</ul>
  </details>` : '';
}

function renderWorkspace() {
  if (!locations.length) {
    return `<section class="section-band"><p>To konto Google nie zwróciło żadnych dostępnych wizytówek.</p>
      ${actionButton('refresh-locations', 'Wczytaj ponownie')}</section>`;
  }
  return `
    <div class="section-band google-workspace-bar">
      <label class="field"><span>Wizytówka</span>
        <select id="google-location" ${importing || readingFile ? 'disabled' : ''}>${locations.map((location) =>
          `<option value="${esc(location.id)}" ${location.id === selectedId ? 'selected' : ''}>${esc(locationName(location))}</option>`).join('')}</select>
      </label>
      <nav class="tab-row" aria-label="Wizytówki Google">${Object.entries(sections).map(([key, label]) => `
        <button type="button" class="tab-button ${key === section ? 'is-active' : ''}" data-google-action="show-${key}"
          aria-pressed="${key === section}" ${importing ? 'disabled' : ''}>${label}</button>`).join('')}</nav>
    </div>
    ${section === 'import' ? renderImport() : renderList()}`;
}

function render() {
  const hasToken = Boolean(accessToken);
  const titleAction = hasToken ? actionButton('disconnect', 'Rozłącz Google', { disabled: connecting || importing }) : '';
  root.innerHTML = `<div class="firm-list-page google-page">
    <div class="list-page-head google-heading"><h1>Wizytówki Google</h1>${titleAction}</div>
    ${notice ? statusBox(notice.text, notice.bad) : ''}
    ${hasToken ? renderWarnings() + (connecting ? statusBox('Pobieranie wizytówek…') : renderWorkspace()) : renderSetup()}
    ${!hasToken && batch ? renderImport() : ''}
  </div>`;
}

function renderPost(post, index) {
  const link = safeWebUrl(post.searchUrl);
  const date = formattedDate(post.state === 'SCHEDULED' ? post.scheduledTime : post.updateTime || post.createTime);
  return `<article class="section-band google-entry">
    <div class="google-entry-head">
      <strong>${esc(post.event?.title || postTypes[post.topicType] || 'Wpis')}</strong>
      <span class="google-meta">${[postStates[post.state], date].filter(Boolean).map(esc).join(' · ')}</span>
    </div>
    ${post.summary ? `<p class="google-content">${esc(post.summary)}</p>` : ''}
    ${renderPhotoPreviews(post.media)}
    <div class="google-actions">
      ${actionButton('edit-post', 'Edytuj', { index })}
      ${actionButton('delete-post', 'Usuń', { index })}
      ${link ? `<a class="ghost-button compact-button" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Zobacz w Google</a>` : ''}
    </div>
  </article>`;
}

function renderPhotoPreviews(media = []) {
  const urls = media.filter(({ mediaFormat }) => mediaFormat !== 'VIDEO')
    .map(({ thumbnailUrl, googleUrl, sourceUrl }) => safeWebUrl(thumbnailUrl || googleUrl || sourceUrl))
    .filter(Boolean);
  if (!urls.length) return '';
  return `<div class="google-photos">${urls.map((url, index) =>
    `<img src="${esc(url)}" alt="Grafika wpisu ${index + 1}" loading="lazy" decoding="async" referrerpolicy="no-referrer">`
  ).join('')}</div>`;
}

function renderReview(review, index) {
  const reply = review.reviewReply;
  const state = { PENDING: 'W moderacji', REJECTED: 'Odrzucona' }[reply?.reviewReplyState];
  const rating = ratings[review.starRating];
  return `<article class="section-band google-entry">
    <div class="google-entry-head">
      <strong>${esc(review.reviewer?.displayName || 'Użytkownik Google')}</strong>
      <span class="google-meta">${rating ? `<span class="google-stars" role="img" aria-label="${rating} z 5 gwiazdek">${'★'.repeat(rating)}${'☆'.repeat(5 - rating)}</span> · ` : ''}
        ${esc(formattedDate(review.createTime || review.updateTime))}</span>
    </div>
    ${review.comment ? `<p class="google-content">${esc(review.comment)}</p>` : ''}
    ${reply?.comment ? `<div class="google-reply"><strong>Odpowiedź firmy</strong>
      ${state ? `<span class="google-meta"> · ${state}</span>` : ''}
      <p class="google-content">${esc(reply.comment)}</p></div>` : ''}
    <div class="google-actions">
      ${actionButton('reply', reply?.comment ? 'Edytuj odpowiedź' : 'Odpowiedz', { index })}
      ${reply?.comment ? actionButton('delete-reply', 'Usuń odpowiedź', { index }) : ''}
    </div>
  </article>`;
}

function renderList() {
  const reviews = section === 'reviews';
  const items = data.items.map((item, index) => ({ item, index }))
    .filter(({ item }) => !reviews || !onlyUnanswered || !item.reviewReply?.comment);
  return `<section class="google-list" aria-labelledby="google-list-title">
    <div class="google-list-head">
      <div><h2 id="google-list-title">${sections[section]}</h2>
        ${reviews && data.total !== undefined ? `<p class="google-meta">${esc(data.total)} opinii · ${esc(data.average ?? '–')} / 5</p>` : ''}</div>
      <div class="google-actions">
        ${reviews ? `<label class="google-filter"><input type="checkbox" id="google-unanswered" ${onlyUnanswered ? 'checked' : ''}> Bez odpowiedzi</label>` : ''}
        ${actionButton('refresh-list', 'Odśwież', { disabled: data.loading })}
        ${reviews ? '' : actionButton('new-post', `${icon('plus')}Nowy wpis`, { primary: true })}
      </div>
    </div>
    ${data.error ? statusBox(data.error, true) : ''}
    ${items.map(({ item, index }) => reviews ? renderReview(item, index) : renderPost(item, index)).join('')}
    ${data.loading ? statusBox('Pobieranie z Google…') : ''}
    ${!data.loading && !data.error && !items.length ? `<p class="section-band">
      ${reviews && onlyUnanswered ? 'Brak opinii bez odpowiedzi w pobranych wynikach.' : reviews ? 'Brak opinii.' : 'Brak wpisów.'}</p>` : ''}
    ${data.next ? actionButton('more', 'Wczytaj kolejne', { disabled: data.loading }) : ''}
  </section>`;
}

function importPending(entry) {
  return entry.status === 'ready' || entry.status === 'failed';
}

function renderImportStatus(entry) {
  const labels = {
    ready: 'Do wysłania', sent: postStates[entry.googleState] || 'Przyjęty przez Google',
    failed: 'Błąd', uncertain: 'Sprawdź w Google', sending: 'Wysyłanie…',
  };
  return `<span class="google-import-state is-${entry.status}">${labels[entry.status]}</span>${entry.error ? `<p class="google-meta">${esc(entry.error)}</p>` : ''}`;
}

function renderImport() {
  const pending = batch?.entries.filter(importPending).length ?? 0;
  const selectedBatch = batch?.location.id === selectedId;
  return `<section class="section-band google-import" aria-labelledby="google-import-title">
    <div class="google-list-head"><h2 id="google-import-title">Import CSV</h2>
      <div class="google-actions">
        ${actionButton('template', 'Pobierz wzór CSV', { disabled: !locations.length || importing })}
        ${actionButton('prompt', 'Skopiuj instrukcję dla ChatGPT', { disabled: !locations.length || importing })}
      </div>
    </div>
    <p class="table-note">Wybierz wizytówkę powyżej. Cały plik trafi do tej firmy. Puste pole <code>publikacja</code> oznacza publikację od razu.</p>
    <label class="field"><span>Wybierz plik CSV (UTF-8)</span><input id="google-csv" type="file" accept=".csv,text/csv"
      ${importing || readingFile || !accessToken || !locations.length ? 'disabled' : ''}></label>
    ${readingFile ? statusBox('Sprawdzanie pliku…') : ''}
    ${batch ? `
      <div class="google-list-head google-batch-head">
        <div>
          <h3>${esc(batch.name)} · Liczba wpisów: ${batch.entries.length}</h3>
          <p class="google-meta">Wizytówka: <strong>${esc(locationName(batch.location))}</strong></p>
        </div>
        ${actionButton('clear-batch', 'Wyczyść podgląd', { disabled: importing || readingFile })}
      </div>
      ${batch.errors.length ? `<div class="google-message is-error" role="alert">
        <strong>Popraw plik i wczytaj go ponownie.</strong>
        <ul>${batch.errors.map(({ line, message }) => `<li>${line ? `Wiersz ${line} · ` : ''}${esc(message)}</li>`).join('')}</ul>
      </div>` : ''}
      ${batch.entries.length ? `<ol class="google-import-preview">${batch.entries.map((entry, index) => `
        <li class="google-import-row">
          <p class="google-meta">Wiersz ${entry.line} · ${postTypes[entry.body.topicType]} · ${entry.body.scheduledTime ? esc(formattedDate(entry.body.scheduledTime)) + ' (Warszawa)' : 'Od razu'}</p>
          ${entry.body.event ? `<strong>${esc(entry.body.event.title)}</strong>` : ''}
          <p class="google-content">${esc(entry.body.summary)}</p>
          ${renderPhotoPreviews(entry.body.media)}
          ${renderImportDetails(entry.body)}
          <div id="google-import-status-${index}">${renderImportStatus(entry)}</div>
        </li>`).join('')}</ol>` : ''}
      <div class="google-actions">
        ${actionButton('submit-batch', importing ? 'Wysyłanie do Google…' : `Potwierdź i wyślij (${pending})`, {
          primary: true, disabled: importing || readingFile || !accessToken || !selectedBatch || !pending || batch.errors.length > 0,
        })}
        <span id="google-import-progress" role="status">${importing ? 'Przesyłanie wpisów do Google' : ''}</span>
      </div>` : ''}
  </section>`;
}

function renderImportDetails(body) {
  const fields = fieldsFromPost(body);
  const details = [
    ['Okres', fields.od && `${fields.od.replace('T', ' ')} – ${fields.do.replace('T', ' ')}`],
    ['Zdjęcia', fields.zdjecie_url],
    ['Przycisk', fields.przycisk && [postActions[fields.przycisk], fields.przycisk_url].filter(Boolean).join(' · ')],
    ['Kod kuponu', fields.kod_kuponu], ['Link oferty', fields.oferta_url], ['Warunki', fields.warunki],
  ].filter(([, value]) => value);
  return details.length ? `<dl class="google-import-details">${details.map(([title, value]) =>
    `<div><dt>${title}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>` : '';
}

function dialogError(message) {
  const box = dialog.querySelector('[data-dialog-error]');
  box.textContent = message;
  box.hidden = !message;
}

function showDialog(title, body, submitLabel, onSubmit, { dangerous = false } = {}) {
  dialog.innerHTML = `<form>
    <div class="modal-head">
      <h2 id="google-dialog-title">${esc(title)}</h2>
      <button class="icon-button" type="button" data-google-action="cancel-dialog" aria-label="Zamknij"><span class="close-mark">×</span></button>
    </div>
    <div class="modal-body">
      ${body}
      <p class="google-message is-error" data-dialog-error role="alert" hidden></p>
      <div class="google-actions google-dialog-actions">
        ${actionButton('cancel-dialog', 'Anuluj')}
        <button type="submit" class="${dangerous ? 'danger-button' : 'primary-button'}">${esc(submitLabel)}</button>
      </div>
    </div>
  </form>`;
  submitDialog = onSubmit;
  dialog.setAttribute('aria-labelledby', 'google-dialog-title');
  dialog.showModal();
}

function showPostForm(location, post) {
  const values = fieldsFromPost(post || {});
  const actions = Object.hasOwn(postActions, values.przycisk) || !values.przycisk
    ? postActions
    : { ...postActions, [values.przycisk]: 'Dotychczasowy przycisk' };
  const publishInput = labeledInput({ name: 'publikacja', label: 'Termin publikacji (Warszawa)', type: 'datetime-local', value: values.publikacja });
  const canSchedule = !post || (post.state === 'SCHEDULED' && !post.event?.recurrenceInfo);
  const title = post ? 'Edytuj wpis' : 'Nowy wpis';
  showDialog(title, `<div class="google-form">
    <p class="table-note">${esc(locationName(location))}</p>
    ${post ? '' : selectField('typ', 'Typ wpisu', postTypes, values.typ)}
    ${textArea('tresc', 'Treść wpisu', values.tresc, 'maxlength="1500"')}
    ${canSchedule ? `${publishInput}<p class="table-note">${post ? 'Puste pole usuwa zaplanowany termin.' : 'Puste pole oznacza wysyłkę od razu.'}</p>` : ''}
    <div class="google-form" data-post-fields="event" hidden>
      ${labeledInput({ name: 'tytul', label: 'Tytuł', value: values.tytul })}
      <div class="google-field-pair">
        ${labeledInput({ name: 'od', label: 'Początek (czas wizytówki)', type: 'datetime-local', value: values.od })}
        ${labeledInput({ name: 'do', label: 'Koniec (czas wizytówki)', type: 'datetime-local', value: values.do })}
      </div>
    </div>
    <div class="google-form" data-post-fields="offer" hidden>
      ${labeledInput({ name: 'kod_kuponu', label: 'Kod kuponu', value: values.kod_kuponu })}
      ${labeledInput({ name: 'oferta_url', label: 'Link do oferty', type: 'url', value: values.oferta_url })}
      ${textArea('warunki', 'Warunki oferty', values.warunki)}
    </div>
    <div class="google-form" data-post-fields="action">
      ${selectField('przycisk', 'Przycisk', actions, values.przycisk, 'Bez przycisku')}
      <div data-post-fields="action-url">
        ${labeledInput({ name: 'przycisk_url', label: 'Link przycisku', type: 'url', value: values.przycisk_url })}
      </div>
    </div>
    ${post?.topicType === 'ALERT' ? '' : `
      ${textArea('zdjecie_url', 'Adresy zdjęć (po jednym w wierszu)', values.zdjecie_url)}
      <p class="table-note">Wklej bezpośredni adres zdjęcia dostępny bez logowania.</p>
      ${renderPhotoPreviews(post?.media)}
    `}
  </div>`, post ? 'Zapisz w Google' : 'Wyślij do Google', async (fields) => {
    if (fields.przycisk !== undefined && fields.przycisk !== values.przycisk) {
      fields.przycisk_url ??= '';
    }
    const body = prepareGooglePost({ ...values, ...fields }, { existing: post });
    if (post) {
      if (!Object.keys(body).length) return;
      await api.updatePost(location, post, body);
      notice = { text: 'Zapisano zmiany wpisu w Google.' };
    } else {
      try {
        const created = await api.createPost(location, body);
        notice = { text: `Google przyjął wpis${created.state ? ' · ' + (postStates[created.state] || created.state) : ''}.` };
      } catch (error) {
        if (error.uncertain) {
          dialog.querySelector('button[type="submit"]').dataset.uncertain = 'true';
          throw new Error('Google nie potwierdził wyniku. Zamknij formularz i odśwież listę, aby sprawdzić, czy wpis został utworzony.');
        }
        throw error;
      }
    }
  });

  dialog.querySelectorAll('input[type="datetime-local"]').forEach((input) => { input.step = '1'; });
  const syncFields = () => {
    const type = dialog.querySelector('[name="typ"]')?.value || values.typ;
    const action = dialog.querySelector('[name="przycisk"]').value;
    const groups = {
      event: type === 'EVENT' || type === 'OFFER',
      offer: type === 'OFFER',
      action: type !== 'OFFER',
      'action-url': type !== 'OFFER' && action !== '' && action !== 'CALL',
    };
    for (const [group, visible] of Object.entries(groups)) {
      const element = dialog.querySelector(`[data-post-fields="${group}"]`);
      element.hidden = !visible;
      element.querySelectorAll('input, select, textarea').forEach((input) => { input.disabled = !visible; });
    }
  };
  syncFields();
  dialog.querySelector('[name="typ"]')?.addEventListener('change', syncFields);
  dialog.querySelector('[name="przycisk"]').addEventListener('change', syncFields);
  dialog.querySelector('[name="tresc"]').focus();
}

function showReplyForm(location, review) {
  const reply = review.reviewReply;
  showDialog(reply?.comment ? 'Edytuj odpowiedź' : 'Odpowiedz na opinię', `<div class="google-form">
    <p class="table-note">${esc(locationName(location))} · ${esc(review.reviewer?.displayName || 'Użytkownik Google')}</p>
    ${review.comment ? `<blockquote class="google-content google-reply">${esc(review.comment)}</blockquote>` : ''}
    ${textArea('reply', 'Publiczna odpowiedź firmy', reply?.comment, 'required maxlength="4096"')}
  </div>`, 'Wyślij odpowiedź', async ({ reply: message }) => {
    const comment = message.trim();
    if (!comment) throw new Error('Wpisz odpowiedź.');
    if (new TextEncoder().encode(comment).length > 4096) throw new Error('Odpowiedź przekracza limit Google (4096 bajtów).');
    const result = await api.saveReply(location, review, comment);
    notice = { text: result.reviewReplyState === 'PENDING'
      ? 'Google przyjął odpowiedź do moderacji.'
      : 'Zapisano odpowiedź w Google.' };
  });
  dialog.querySelector('[name="reply"]').focus();
}

function showSettings() {
  showDialog('Ustawienia dostępu Google', `<div class="google-form">
    <p class="table-note">Typ klienta OAuth to „Aplikacja internetowa”. Dodaj <code>${esc(window.location.origin)}</code> w autoryzowanych źródłach JavaScript.</p>
    ${labeledInput({ name: 'client', value: clientId, label: 'Google OAuth Client ID', required: true })}
    <a href="${settingsUrl}" target="_blank" rel="noopener noreferrer">Klienci OAuth w Google Cloud</a>
  </div>`, 'Zapisz konfigurację', ({ client }) => saveSettings(client));
}

function saveSettings(value) {
  const id = value.trim();
  if (!clientIdPattern.test(id)) throw new Error('Podaj publiczny Client ID kończący się na .apps.googleusercontent.com.');
  localStorage.setItem(clientKey, id);
  clientId = id;
  notice = null;
  loadIdentityScript();
  render();
}

function loadIdentityScript() {
  if (oauthReady || document.getElementById('google-identity-services')) return;
  if (window.google?.accounts?.oauth2) {
    oauthReady = true;
    oauthFailed = false;
    return;
  }
  oauthFailed = false;
  const script = document.createElement('script');
  script.id = 'google-identity-services';
  script.src = 'https://accounts.google.com/gsi/client';
  script.async = true;
  script.onload = () => {
    oauthReady = Boolean(window.google?.accounts?.oauth2);
    oauthFailed = !oauthReady;
    if (oauthFailed) script.remove();
    render();
  };
  script.onerror = () => {
    script.remove();
    oauthFailed = true;
    notice = { text: 'Nie udało się wczytać logowania Google.', bad: true };
    render();
  };
  document.head.append(script);
}

function disconnect({ clearBatch = false } = {}) {
  accessToken = '';
  expiresAt = 0;
  connecting = false;
  listRequest++;
  data = { items: [] };
  warnings = [];
  if (clearBatch) {
    locations = [];
    selectedId = undefined;
    batch = undefined;
    notice = null;
  }
}

function showFailure(error) {
  if (error.status === 401) disconnect();
  notice = { text: error.message, bad: true };
  render();
}

async function loadLocations() {
  connecting = true;
  render();
  try {
    ({ locations, warnings } = await api.locations());
    selectedId = locations.some(({ id }) => id === selectedId) ? selectedId : locations[0]?.id;
    if (batch) {
      const location = locations.find(({ id }) => id === batch.location.id);
      if (location) batch.location = location;
      else notice = { text: 'Połączone konto Google nie ma dostępu do wizytówki wskazanej w podglądzie.', bad: true };
    }
    connecting = false;
    await loadList();
  } catch (error) {
    // A failed discovery must not expose the results from a previous authorization.
    locations = [];
    connecting = false;
    disconnect();
    showFailure(error);
  }
}

function connect() {
  if (!oauthReady) {
    notice = null;
    loadIdentityScript();
    render();
    return;
  }
  const fail = (message) => {
    connecting = false;
    notice = { text: message, bad: true };
    render();
  };
  connecting = true;
  notice = null;
  render();
  try {
    const oauth = window.google.accounts.oauth2;
    const client = oauth.initTokenClient({
      client_id: clientId,
      scope: businessScope,
      include_granted_scopes: false,
      callback(response) {
        if (response.error || !response.access_token || !oauth.hasGrantedAllScopes(response, businessScope)) {
          fail('Google nie przyznał uprawnień do wizytówek.');
          return;
        }
        accessToken = response.access_token;
        expiresAt = Date.now() + Number(response.expires_in) * 1000;
        void loadLocations();
      },
      error_callback: () => fail('Nie ukończono logowania Google. Sprawdź, czy przeglądarka zezwala na otwarcie okna logowania.'),
    });
    client.requestAccessToken({ prompt: 'select_account' });
  } catch {
    fail('Nie udało się rozpocząć logowania Google. Sprawdź konfigurację klienta OAuth.');
  }
}

async function loadList(more = false) {
  const requestId = ++listRequest;
  const location = locations.find(({ id }) => id === selectedId);
  if (!accessToken || !location || section === 'import') {
    render();
    return;
  }
  const key = section;
  const next = more ? data.next : undefined;
  if (!more) data = { items: [] };
  data.loading = true;
  data.error = '';
  render();
  try {
    const page = await api[key](location, next);
    if (requestId !== listRequest) return;
    const entries = key === 'posts' ? page.localPosts : page.reviews;
    const unique = new Map([...data.items, ...(entries || [])].map((item) => [item.name || item.reviewId, item]));
    data = { items: [...unique.values()], next: page.nextPageToken, total: page.totalReviewCount, average: page.averageRating };
  } catch (error) {
    if (requestId !== listRequest) return;
    if (error.status === 401) {
      showFailure(error);
      return;
    }
    data.loading = false;
    data.error = error.message;
  }
  render();
}

function downloadTemplate() {
  const row = { tresc: 'Zastąp ten tekst treścią wpisu.' };
  const content = [csvColumns.join(';'), csvColumns.map((column) => row[column] || '').join(';')].join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', content, '\r\n'], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'wizytowki-google-wzor.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function chatGptPrompt() {
  return `Utwórz plik CSV w UTF-8 z aktualnościami do jednej wizytówki Google. Użyj średnika jako separatora i dokładnie tego nagłówka:
${csvColumns.join(';')}
Każdy wiersz to jeden wpis. Treść po polsku może mieć maksymalnie 1500 znaków. Otocz cudzysłowami pola ze średnikami lub nowymi liniami, a cudzysłowy w treści zapisz podwójnie.
Pole publikacja jest opcjonalne. Podaj termin jako RRRR-MM-DDTHH:MM w czasie Warszawy albo zostaw pole puste dla publikacji od razu.
Pole zdjecie_url jest opcjonalne. Użyj bezpośredniego, publicznego adresu zdjęcia z materiałów. Brakujący termin lub adres pozostaw pusty.
Przygotuj wpisy według poniższych materiałów i wskazówek:
`;
}

async function copyPrompt() {
  const prompt = chatGptPrompt();
  try {
    await navigator.clipboard.writeText(prompt);
    notice = { text: 'Skopiowano instrukcję dla ChatGPT.' };
    render();
  } catch {
    showDialog('Instrukcja dla ChatGPT', textArea('prompt', 'Skopiuj tekst', prompt, 'readonly'), 'Gotowe', () => {});
    dialog.querySelector('textarea').select();
  }
}

function importKey(location, entry) {
  return JSON.stringify([location.id, entry.body]);
}

async function readFile(file) {
  const location = locations.find(({ id }) => id === selectedId);
  if (!location || !accessToken || readingFile || importing) return;
  readingFile = true;
  batch = undefined;
  notice = null;
  render();
  try {
    if (file.size > importSizeLimit) throw new Error('Plik CSV może mieć najwyżej 1 MB.');
    const csv = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    if (!accessToken || selectedId !== location.id) return;
    const parsed = preparePostImport(csv, location);
    batch = { name: file.name, location, ...parsed };
    for (const entry of batch.entries) Object.assign(entry, submittedEntries.get(importKey(location, entry)));
  } catch (error) {
    const message = error instanceof TypeError ? 'Zapisz plik CSV w kodowaniu UTF-8.' : error.message;
    batch = { name: file.name, location, entries: [], errors: [{ message }] };
  } finally {
    readingFile = false;
    render();
  }
}

async function sendBatch() {
  if (importing || readingFile || !accessToken || !batch || batch.errors.length) return;
  const { location } = batch;
  if (location.id !== selectedId) return;
  const pending = batch.entries.filter(importPending);
  if (!pending.length) return;
  importing = true;
  notice = null;
  render();

  const progress = document.getElementById('google-import-progress');
  const updateRow = (entry) => {
    const index = batch.entries.indexOf(entry);
    document.getElementById(`google-import-status-${index}`).innerHTML = renderImportStatus(entry);
  };

  let processed = 0;
  let disconnected = false;
  try {
    for (const entry of pending) {
      entry.status = 'sending';
      entry.error = '';
      progress.textContent = `Wysyłanie ${processed + 1} z ${pending.length}…`;
      updateRow(entry);
      if (entry.body.scheduledTime && Date.parse(entry.body.scheduledTime) <= Date.now()) {
        entry.status = 'failed';
        entry.error = 'Termin minął. Popraw datę w pliku.';
        updateRow(entry);
        processed++;
        continue;
      }
      try {
        const post = await api.createPost(location, entry.body);
        entry.status = 'sent';
        entry.googleState = post.state;
        submittedEntries.set(importKey(location, entry), { status: entry.status, googleState: entry.googleState });
      } catch (error) {
        if (error.status === 401) {
          entry.status = 'ready';
          disconnected = true;
          break;
        }
        entry.status = error.uncertain ? 'uncertain' : 'failed';
        entry.error = error.uncertain ? 'Brak potwierdzenia. Sprawdź listę wpisów w Google przed ponowną publikacją.' : error.message;
        if (error.uncertain) submittedEntries.set(importKey(location, entry), { status: entry.status, error: entry.error });
        if (error.uncertain || error.status === 429) break;
      }
      processed++;
      updateRow(entry);
    }
  } finally {
    importing = false;
    if (disconnected) disconnect();
    const counts = {
      sent: batch.entries.filter(({ status }) => status === 'sent').length,
      uncertain: batch.entries.filter(({ status }) => status === 'uncertain').length,
      pending: batch.entries.filter(importPending).length,
    };
    const summary = `Przyjęte przez Google: ${counts.sent}. Do wysłania lub poprawy: ${counts.pending}. Do sprawdzenia w Google: ${counts.uncertain}.`;
    notice = {
      text: disconnected ? `Sesja Google wygasła. Połącz konto, aby wznowić import. ${summary}` : summary,
      bad: Boolean(counts.pending || counts.uncertain),
    };
    render();
  }
}

root.addEventListener('change', (event) => {
  const input = event.target;
  if (input.id === 'google-location') {
    if (importing || readingFile) return;
    selectedId = input.value;
    notice = null;
    if (batch && selectedId !== batch.location.id) {
      batch = undefined;
      if (section === 'import') notice = { text: 'Wybrano inną wizytówkę. Wczytaj plik dla tej firmy.' };
    }
    void loadList();
    if (section === 'import') document.getElementById('google-location')?.focus();
  } else if (input.id === 'google-unanswered') {
    onlyUnanswered = input.checked;
    render();
    document.getElementById('google-unanswered')?.focus();
  } else if (input.id === 'google-csv' && input.files[0]) {
    void readFile(input.files[0]);
  }
});

root.addEventListener('submit', (event) => {
  if (!event.target.matches('[data-google-settings]')) return;
  event.preventDefault();
  try {
    saveSettings(new FormData(event.target).get('client'));
  } catch (error) {
    notice = { text: error.message, bad: true };
    render();
  }
});

root.addEventListener('click', (event) => {
  const target = event.target.closest('[data-google-action]');
  if (!target || importing) return;
  const action = target.dataset.googleAction;
  const location = locations.find(({ id }) => id === selectedId);
  const item = data.items[Number(target.dataset.index)];
  if (action.startsWith('show-')) {
    section = action.slice(5);
    notice = null;
    void loadList();
    root.querySelector(`[data-google-action="${action}"]`)?.focus();
  } else if (action === 'settings') {
    showSettings();
  } else if (action === 'connect') {
    connect();
  } else if (action === 'disconnect') {
    disconnect({ clearBatch: true });
    render();
  } else if (action === 'refresh-locations') {
    void loadLocations();
  } else if (action === 'refresh-list' || action === 'more') {
    void loadList(action === 'more');
  } else if (action === 'new-post' || (action === 'edit-post' && item)) {
    showPostForm(location, item);
  } else if (action === 'reply' && item) {
    showReplyForm(location, item);
  } else if (action === 'delete-post' && item) {
    showDialog('Usunąć wpis z Google?', `<p>${esc(locationName(location))}</p><p class="google-content">${esc(item.summary || item.event?.title || 'Wpis')}</p>`, 'Usuń wpis',
      async () => {
        await api.deletePost(location, item);
        notice = { text: 'Usunięto wpis z Google.' };
      }, { dangerous: true });
  } else if (action === 'delete-reply' && item) {
    showDialog('Usunąć odpowiedź firmy?', `<p>${esc(locationName(location))}</p><p class="google-content">${esc(item.reviewReply?.comment)}</p>`, 'Usuń odpowiedź',
      async () => {
        await api.deleteReply(location, item);
        notice = { text: 'Usunięto odpowiedź z Google.' };
      }, { dangerous: true });
  } else if (action === 'template') {
    downloadTemplate();
  } else if (action === 'prompt') {
    void copyPrompt();
  } else if (action === 'clear-batch') {
    batch = undefined;
    notice = null;
    render();
  } else if (action === 'submit-batch') {
    void sendBatch();
  }
});

dialog.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (saving || !submitDialog) return;
  const form = event.target;
  const fields = Object.fromEntries(new FormData(form));
  const buttons = [...form.querySelectorAll('button')];
  saving = true;
  dialogError('');
  buttons.forEach((button) => { button.disabled = true; });
  try {
    await submitDialog(fields);
    dialog.close();
    if (accessToken) void loadList();
  } catch (error) {
    if (error.status === 401) {
      dialog.close();
      showFailure(error);
    } else {
      dialogError(error.message);
    }
  } finally {
    saving = false;
    buttons.forEach((button) => { button.disabled = button.dataset.uncertain === 'true'; });
  }
});
dialog.addEventListener('cancel', (event) => {
  if (saving) event.preventDefault();
});
dialog.addEventListener('click', (event) => {
  if (event.target.closest('[data-google-action="cancel-dialog"]') && !saving) dialog.close();
});
dialog.addEventListener('close', () => {
  submitDialog = undefined;
  dialog.innerHTML = '';
});

document.getElementById('topbarContent').addEventListener('click', (event) => {
  if (event.target.closest('[data-action="logout"]') && (importing || saving)) event.preventDefault();
});
window.addEventListener('beforeunload', (event) => {
  if (importing || saving) {
    event.preventDefault();
    event.returnValue = true;
  }
});
window.addEventListener('pageshow', (event) => {
  if (event.persisted) {
    disconnect({ clearBatch: true });
    dialog.close();
    render();
  }
});

if (clientId) loadIdentityScript();
render();
