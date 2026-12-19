import { escapeHtml as esc, icon, labeledInput, updateTopbar } from './core.js?v=64';
import { businessScope, googleProfileApi } from './google-profile-api.mjs?v=2';
import {
  csvColumns, fieldsFromPost, importSizeLimit, photoFileKey,
  postActions, postTypes, prepareGooglePost, preparePostImport, safeWebUrl,
} from './google-posts.mjs?v=5';
import {
  deletePhotoPack, listPhotoPacks, maxPackPhotos, photoAccept, prepareProfilePhoto, previewLibraryPhoto,
  publishLibraryPhoto, uploadPhotoPack, uploadPostPhoto, validatePhotoFile,
} from './google-post-images.mjs?v=4';

const root = document.getElementById('app');
const dialog = document.createElement('dialog');
dialog.className = 'modal-card google-dialog';
document.getElementById('modalRoot').append(dialog);
updateTopbar({ firms: [], ui: {} }, 'google-profiles');

const googleClientId = '523870954948-t8r5bvtqmsflgvdc32pivoacf3mgko6k.apps.googleusercontent.com';
const sections = { posts: 'Wpisy', reviews: 'Opinie', photos: 'Zdjęcia', library: 'Biblioteka zdjęć', import: 'Import CSV' };
const postStates = {
  LIVE: 'Opublikowany', PROCESSING: 'W przetwarzaniu', REJECTED: 'Odrzucony',
  SCHEDULED: 'Zaplanowany', RECURRING: 'Cykliczny',
};
const ratings = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
const dateFormat = new Intl.DateTimeFormat('pl-PL', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Warsaw',
});

let accessToken = '';
let expiresAt = 0;
let reuseGoogleLogin = false;
let oauthReady = false;
let oauthFailed = false;
let connecting = false;
let locations = [];
let warnings = [];
let selectedId;
let section = 'posts';
let data = { items: [] };
let photoLibrary;
let profilePhotoBatch;
let listRequest = 0;
let onlyUnanswered = true;
let notice;
let batch;
let importing = false;
let readingFile = false;
let saving = false;
let submitDialog;
let dialogPhotos = [];
let dialogPreviewUrl = '';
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
    <h2 id="google-setup-title">Połącz konto Google</h2>
    <p class="table-note">Użyj konta, którym zarządzasz wizytówkami.</p>
    <div class="google-actions">
      ${actionButton('connect', oauthFailed ? 'Spróbuj wczytać logowanie' : connectLabel, { primary: true, disabled: connecting || (!oauthReady && !oauthFailed) })}
    </div>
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
    ${{ library: renderLibrary, import: renderImport, photos: renderProfilePhotos }[section]?.() ?? renderList()}`;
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

function localPhoto(file) {
  return { file, preview: URL.createObjectURL(file) };
}

function renderLocalPhoto({ file, preview }) {
  return `<figure class="google-local-photo">
    <img src="${esc(preview)}" alt="" loading="lazy" decoding="async">
    <figcaption>${esc(file.name)}</figcaption>
  </figure>`;
}

function clearBatchPreview() {
  batch = undefined;
}

function renderLibrary() {
  const { loading, error, packs = [] } = photoLibrary || {};
  return `<section class="section-band google-import" aria-labelledby="google-library-title">
    <div class="google-list-head"><h2 id="google-library-title">Paczki zdjęć</h2>
      <div class="google-actions">
        ${actionButton('refresh-list', 'Odśwież', { disabled: loading })}
        ${actionButton('add-photo-pack', 'Dodaj paczkę', { primary: true, disabled: loading || Boolean(error) })}
      </div>
    </div>
    <p class="table-note">Zdjęcia z tej biblioteki możesz wskazywać w CSV po nazwie pliku.</p>
    ${loading ? statusBox('Wczytywanie paczek…') : ''}
    ${error ? statusBox(error, true) : ''}
    ${!loading && !error && !packs.length ? '<p class="google-meta">Ta wizytówka nie ma jeszcze paczek zdjęć.</p>' : ''}
    ${packs.map((pack, index) => `<article class="google-import-row">
      <div class="google-entry-head">
        <h3>${esc(pack.name)}</h3>
        ${actionButton('delete-photo-pack', 'Usuń paczkę', { index })}
      </div>
      <details class="google-photo-links">
        <summary>Pliki (${pack.photos.length})</summary>
        <ul class="google-pack-files">${pack.photos.map(({ name }) => `<li>${esc(name)}</li>`).join('')}</ul>
      </details>
    </article>`).join('')}
  </section>`;
}

function renderProfilePhotos() {
  const photos = data.items.filter(({ mediaFormat }) => mediaFormat === 'PHOTO');
  return `<section class="google-list" aria-labelledby="google-profile-photos-title">
    <div class="google-list-head">
      <h2 id="google-profile-photos-title">Zdjęcia profilu w Google</h2>
      <div class="google-actions">
        ${actionButton('refresh-list', 'Odśwież', { disabled: data.loading })}
        ${actionButton('add-profile-photos', `${icon('plus')}Dodaj paczkę do Google`, { primary: true })}
      </div>
    </div>
    ${renderProfilePhotoBatch()}
    ${data.error ? statusBox(data.error, true) : ''}
    ${photos.length ? `<div class="google-profile-gallery">${photos.map((photo) => {
      const url = safeWebUrl(photo.googleUrl || photo.thumbnailUrl);
      const preview = safeWebUrl(photo.thumbnailUrl) || url;
      const label = esc(photo.description || 'Zdjęcie profilu firmy');
      return `<figure class="google-profile-image section-band">
        ${preview ? `<a href="${esc(url || preview)}" target="_blank" rel="noopener noreferrer">
          <img src="${esc(preview)}" alt="${label}" loading="lazy" decoding="async" referrerpolicy="no-referrer">
        </a>` : `<span class="google-meta">Zdjęcie oczekuje na podgląd.</span>`}
        ${photo.description ? `<figcaption>${label}</figcaption>` : ''}
      </figure>`;
    }).join('')}</div>` : ''}
    ${data.loading ? statusBox('Pobieranie zdjęć z Google…') : ''}
    ${!data.loading && !data.error && !data.next && !photos.length ? '<p class="section-band">Google nie zwrócił żadnych zdjęć dla tego profilu.</p>' : ''}
    ${data.next ? actionButton('more', 'Wczytaj kolejne', { disabled: data.loading }) : ''}
  </section>`;
}

function currentProfilePhotoBatch(location) {
  if (location && profilePhotoBatch?.location.id === location.id
      && profilePhotoBatch.location.accountId === location.accountId) return profilePhotoBatch;
}

function renderProfilePhotoBatch() {
  const result = currentProfilePhotoBatch(locations.find(({ id }) => id === selectedId));
  if (!result) return '';
  const { entries } = result;
  const sent = entries.filter(({ status }) => status === 'sent').length;
  const pending = entries.filter(({ status }) => status === 'ready').length;
  const uncertain = entries.filter(({ status }) => status === 'uncertain').length;
  const failed = entries.length - sent - pending - uncertain;
  const summary = [`Przyjęte przez Google: ${sent} z ${entries.length}`, pending && `do wysłania: ${pending}`,
    failed && `odrzucone: ${failed}`, uncertain && `do sprawdzenia w Google: ${uncertain}`].filter(Boolean).join(' · ');
  return `<div class="section-band google-form">
    ${statusBox(summary, Boolean(pending || failed || uncertain))}
    ${sent ? '<p class="google-meta">Zdjęcia mogą pojawić się w Mapach i wyszukiwarce po sprawdzeniu przez Google.</p>' : ''}
    ${entries.some(({ error }) => error) ? `<ul class="google-pack-files">${entries.filter(({ error }) => error)
      .map(({ name, error }) => `<li>${esc(name)} — ${esc(error)}</li>`).join('')}</ul>` : ''}
    ${pending ? `<div class="google-actions">${actionButton('resume-profile-photos', `Wznów wysyłanie (${pending})`)}</div>` : ''}
  </div>`;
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

function expectedImportPhotos() {
  return new Set(batch?.entries.filter((entry) => importPending(entry) && entry.photoName)
    .map(({ photoName }) => photoFileKey(photoName)));
}

function importPhoto(name) {
  if (!name || photoLibrary?.id !== batch?.location.id) return;
  return photoLibrary?.photos.get(photoFileKey(name));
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
  const expected = expectedImportPhotos();
  const missing = [...expected].filter((key) => !importPhoto(key)).length;
  const selectedBatch = batch?.location.id === selectedId;
  return `<section class="section-band google-import" aria-labelledby="google-import-title">
    <div class="google-list-head"><h2 id="google-import-title">Import CSV</h2>
      <div class="google-actions">
        ${actionButton('template', 'Pobierz wzór CSV', { disabled: !locations.length || importing })}
        ${actionButton('prompt', 'Skopiuj instrukcję dla ChatGPT', { disabled: !locations.length || importing })}
      </div>
    </div>
    <p class="table-note">Wybierz wizytówkę powyżej. Cały plik trafi do tej firmy. Puste pole <code>publikacja</code> oznacza publikację od razu.</p>
    <p class="table-note">W kolumnie <code>zdjecie</code> wpisz nazwę pliku z zakładki „Zdjęcia” tej firmy, np. <code>elmet-01.webp</code>. Puste pole oznacza wpis bez zdjęcia.</p>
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
      ${expected.size ? `
        ${photoLibrary?.loading ? statusBox('Sprawdzanie biblioteki zdjęć…') : ''}
        ${photoLibrary?.error ? statusBox(photoLibrary.error, true) : ''}
        ${!photoLibrary?.loading ? statusBox(`Dopasowane zdjęcia z biblioteki: ${expected.size - missing} z ${expected.size}.`) : ''}
        ${missing && accessToken && !photoLibrary?.loading ? `<div class="google-actions">
          ${actionButton('show-photos', 'Otwórz bibliotekę zdjęć', { disabled: importing })}
          ${actionButton('refresh-list', 'Sprawdź ponownie', { disabled: importing })}
        </div>` : ''}
      ` : ''}
      ${batch.entries.length ? `<ol class="google-import-preview">${batch.entries.map((entry, index) => `
        <li class="google-import-row">
          <p class="google-meta">Wiersz ${entry.line} · ${postTypes[entry.body.topicType]} · ${entry.body.scheduledTime ? esc(formattedDate(entry.body.scheduledTime)) + ' (Warszawa)' : 'Od razu'}</p>
          ${entry.body.event ? `<strong>${esc(entry.body.event.title)}</strong>` : ''}
          <p class="google-content">${esc(entry.body.summary)}</p>
          ${renderPhotoPreviews(entry.body.media)}
          ${renderImportPhoto(entry, index)}
          ${renderImportDetails(entry.body)}
          <div id="google-import-status-${index}">${renderImportStatus(entry)}</div>
        </li>`).join('')}</ol>` : ''}
      <div class="google-actions">
        ${actionButton('submit-batch', importing ? 'Wysyłanie do Google…' : `Potwierdź i wyślij (${pending})`, {
          primary: true, disabled: importing || readingFile || !accessToken || !selectedBatch || !pending || missing > 0 || batch.errors.length > 0,
        })}
        <span id="google-import-progress" role="status">${importing ? 'Przesyłanie wpisów do Google' : ''}</span>
      </div>` : ''}
  </section>`;
}

function renderImportPhoto(entry, index) {
  if (!entry.photoName) return '';
  const photo = importPhoto(entry.photoName);
  if (photo) return `<div class="google-actions">
    <span class="google-meta google-photo-reference">${esc(photo.name)} · ${esc(photo.packName)}</span>
    ${actionButton('preview-import-photo', 'Pokaż zdjęcie', { index, disabled: importing })}
  </div>`;
  const issue = importPending(entry) && !photoLibrary?.loading ? 'Brakuje w bibliotece' : 'Zdjęcie';
  return `<p class="google-meta google-photo-reference">${esc(issue)} · ${esc(entry.photoName)}</p>`;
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

function showPhotoPackForm(location) {
  showDialog('Dodaj paczkę zdjęć', `<div class="google-form">
    <p class="table-note">${esc(locationName(location))}</p>
    ${labeledInput({ name: 'packName', label: 'Nazwa paczki', required: true })}
    <label class="field"><span>Wybierz zdjęcia z komputera</span>
      <input id="google-pack-files" type="file" accept="${photoAccept}" required multiple>
    </label>
    <p class="table-note">JPG, PNG lub WebP · do ${maxPackPhotos} zdjęć, maksymalnie 15 MB na plik</p>
    <p class="google-meta" id="google-post-photo-progress" role="status" hidden></p>
  </div>`, 'Zapisz paczkę', async ({ packName }) => {
    const files = Array.from(dialog.querySelector('#google-pack-files').files);
    const progress = dialog.querySelector('#google-post-photo-progress');
    progress.hidden = false;
    await uploadPhotoPack(location, packName.trim(), files, (message) => { progress.textContent = message; });
    notice = { text: `Zapisano paczkę „${packName.trim()}”.` };
  });
  dialog.querySelector('[name="packName"]').maxLength = 120;
}

function showProfilePhotosForm(location, pendingBatch) {
  const pendingCount = pendingBatch?.entries.filter(({ status }) => status === 'ready').length;
  const picker = `<label class="field google-photo-drop" data-profile-photo-drop>
      <span>Wybierz zdjęcia lub przeciągnij je tutaj</span>
      <input id="google-profile-files" type="file" accept="${photoAccept}" required multiple>
      <small class="table-note">JPG, PNG lub WebP · do ${maxPackPhotos} zdjęć, maksymalnie 15 MB na plik</small>
    </label>`;
  showDialog(pendingBatch ? 'Wznów wysyłanie zdjęć' : 'Dodaj zdjęcia do Google', `<div class="google-form">
    <p>Profil firmy <strong>${esc(locationName(location))}</strong></p>
    ${pendingBatch ? `<p class="table-note">Pozostało zdjęć do wysłania (${pendingCount}).</p>` : picker}
    <p class="google-meta" id="google-post-photo-progress" role="status" hidden></p>
  </div>`, 'Wyślij do Google', async () => {
    const files = Array.from(dialog.querySelector('#google-profile-files')?.files || []);
    if (!pendingBatch && (!files.length || files.length > maxPackPhotos)) {
      throw new Error(`Wybierz od 1 do ${maxPackPhotos} zdjęć.`);
    }
    profilePhotoBatch = pendingBatch || {
      location, entries: files.map((file) => ({ name: file.name, file, status: 'ready' })),
    };
    const progress = dialog.querySelector('#google-post-photo-progress');
    progress.hidden = false;
    await sendProfilePhotos(location, profilePhotoBatch.entries, progress);
  });
  const drop = dialog.querySelector('[data-profile-photo-drop]');
  if (!drop) return;
  drop.addEventListener('dragover', (event) => {
    event.preventDefault();
    if (!saving) drop.classList.add('is-dragging');
  });
  drop.addEventListener('dragleave', (event) => {
    if (!drop.contains(event.relatedTarget)) drop.classList.remove('is-dragging');
  });
  drop.addEventListener('drop', (event) => {
    event.preventDefault();
    drop.classList.remove('is-dragging');
    if (saving || !event.dataTransfer.files.length) return;
    drop.querySelector('input').files = event.dataTransfer.files;
    dialogError('');
  });
  drop.querySelector('input').addEventListener('change', () => dialogError(''));
}

async function sendProfilePhotos(location, entries, progress) {
  const pending = entries.filter(({ status }) => status === 'ready');
  notice = null;
  for (const [index, entry] of pending.entries()) {
    progress.textContent = `Wysyłanie do Google · ${index + 1} z ${pending.length} · ${entry.name}`;
    try {
      await api.uploadPhoto(location, await prepareProfilePhoto(entry.file));
      Object.assign(entry, { status: 'sent', error: '', file: undefined });
    } catch (error) {
      if (error.photoUploadUncertain) {
        Object.assign(entry, {
          status: 'uncertain', file: undefined,
          error: 'Brak potwierdzenia. Przed ponownym dodaniem sprawdź galerię w Google.',
        });
        break;
      }
      entry.error = error.message;
      if (error.status === 401) {
        showFailure(error);
        break;
      }
      if (error.uncertain || error.status === 429 || error.status === 403) break;
      Object.assign(entry, { status: 'failed', file: undefined });
    }
  }
}

async function showLibraryPhoto(location, photo) {
  showDialog(photo.name, '<div class="google-photos" data-photo-preview>Wczytywanie zdjęcia…</div>', 'Gotowe', () => {});
  const preview = dialog.querySelector('[data-photo-preview]');
  try {
    const image = await previewLibraryPhoto(location, photo);
    if (!preview.isConnected || !dialog.open) return;
    dialogPreviewUrl = URL.createObjectURL(image);
    preview.innerHTML = renderLocalPhoto({ file: { name: photo.name }, preview: dialogPreviewUrl });
  } catch (error) {
    if (preview.isConnected && dialog.open) {
      preview.textContent = '';
      dialogError(error.message);
    }
  }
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
      <label class="field"><span>Dodaj zdjęcia z komputera</span>
        <input id="google-post-photos" type="file" accept="${photoAccept}" multiple>
      </label>
      <p class="table-note">JPG, PNG lub WebP · do 15 MB na plik</p>
      <div class="google-photos" id="google-post-photo-preview" hidden></div>
      <p class="google-meta" id="google-post-photo-progress" role="status" hidden></p>
      <details class="google-photo-links" ${values.zdjecie_url ? 'open' : ''}>
        <summary>Zdjęcia z linku</summary>
        ${textArea('zdjecie_url', 'Publiczne adresy zdjęć (po jednym w wierszu)', values.zdjecie_url)}
      </details>
      ${renderPhotoPreviews(post?.media)}
    `}
  </div>`, post ? 'Zapisz w Google' : 'Wyślij do Google', async (fields) => {
    if (fields.przycisk !== undefined && fields.przycisk !== values.przycisk) {
      fields.przycisk_url ??= '';
    }
    const formFields = { ...values, ...fields };
    let body = prepareGooglePost(formFields, { existing: post });
    const files = Array.from(dialog.querySelector('#google-post-photos')?.files || []);
    files.forEach(validatePhotoFile);
    if (files.length) {
      const progress = dialog.querySelector('#google-post-photo-progress');
      progress.hidden = false;
      const urls = new Set(formFields.zdjecie_url.split(/\r?\n/).map((value) => safeWebUrl(value.trim())).filter(Boolean));
      try {
        for (const [index, file] of files.entries()) {
          progress.textContent = `Przesyłanie zdjęć · ${index + 1} z ${files.length}`;
          urls.add(await uploadPostPhoto(file));
        }
        progress.textContent = 'Zapisywanie wpisu w Google…';
        body = prepareGooglePost({ ...formFields, zdjecie_url: [...urls].join('\n') }, { existing: post });
      } catch (error) {
        progress.hidden = true;
        throw error;
      }
    }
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
  photoLibrary = undefined;
  warnings = [];
  if (clearBatch) {
    reuseGoogleLogin = false;
    locations = [];
    selectedId = undefined;
    clearBatchPreview();
    profilePhotoBatch = undefined;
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
    reuseGoogleLogin = locations.length > 0;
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
    reuseGoogleLogin = false;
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
    reuseGoogleLogin = false;
    notice = { text: message, bad: true };
    render();
  };
  connecting = true;
  notice = null;
  render();
  try {
    const oauth = window.google.accounts.oauth2;
    const client = oauth.initTokenClient({
      client_id: googleClientId,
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
    client.requestAccessToken({ prompt: reuseGoogleLogin ? '' : 'select_account' });
  } catch {
    fail('Nie udało się rozpocząć logowania Google. Spróbuj ponownie.');
  }
}

async function loadList(more = false) {
  const requestId = ++listRequest;
  const location = locations.find(({ id }) => id === selectedId);
  if (!accessToken || !location) {
    render();
    return;
  }
  if (section === 'library' || section === 'import') {
    const library = { id: location.id, packs: [], photos: new Map(), loading: true };
    photoLibrary = library;
    render();
    try {
      library.packs = await listPhotoPacks(location);
      for (const pack of library.packs) {
        for (const photo of pack.photos) {
          library.photos.set(photoFileKey(photo.name), { ...photo, packId: pack.id, packName: pack.name });
        }
      }
    } catch (error) {
      library.error = error.message;
    } finally {
      library.loading = false;
      if (requestId === listRequest) render();
    }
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
    const entries = { posts: page.localPosts, reviews: page.reviews, photos: page.mediaItems }[key];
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
  const photoNames = photoLibrary && photoLibrary.id === selectedId
    ? [...photoLibrary.photos.values()].map(({ name }) => name).sort((a, b) => a.localeCompare(b, 'pl'))
    : [];
  const photoList = photoNames.length
    ? `\nNazwy plików z biblioteki wybranej firmy\n${photoNames.map((name) => JSON.stringify(name)).join('\n')}\n`
    : '';
  const photoSource = photoNames.length ? 'Wybieraj z listy poniżej.' : 'Użyj dokładnej nazwy pliku podanej w materiałach.';
  return `Przygotuj plik CSV w UTF-8 z aktualnościami do jednej wizytówki Google. Wizytówkę wybiorę w panelu.
Użyj średnika jako separatora i zachowaj dokładnie ten nagłówek.
${csvColumns.join(';')}

Każdy wiersz to jeden wpis. Jeden plik może zawierać do 100 wpisów.
- tresc — napisz tekst po polsku, do 1500 znaków na wpis.
- publikacja — podaj uzgodniony termin w formacie RRRR-MM-DDTHH:MM w czasie Warszawy. Puste pole oznacza publikację od razu.
- zdjecie — wpisz samą nazwę jednego pliku z rozszerzeniem, np. elmet-01.webp. ${photoSource} Jeśli brak zdjęcia pasującego do wpisu, zostaw pole puste.

Zachowaj wszystkie trzy pola w każdym wierszu, również puste. Pola zawierające średnik, cudzysłów lub nową linię otocz cudzysłowami. Każdy cudzysłów wewnątrz pola zapisz podwójnie.
Zwróć sam plik CSV.
${photoList}
Materiały i wskazówki do wpisów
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
  return JSON.stringify([location.id, entry.body, photoFileKey(entry.photoName || '')]);
}

async function readFile(file) {
  const location = locations.find(({ id }) => id === selectedId);
  if (!location || !accessToken || readingFile || importing) return;
  readingFile = true;
  clearBatchPreview();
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
  if (!pending.length || pending.some(({ photoName }) => photoName && !importPhoto(photoName))) return;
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
        const body = { ...entry.body };
        if (entry.photoName) {
          progress.textContent = `Pobieranie zdjęcia z biblioteki · ${processed + 1} z ${pending.length}`;
          const sourceUrl = await publishLibraryPhoto(location, importPhoto(entry.photoName));
          const media = body.media || [];
          if (!media.some((item) => item.sourceUrl === sourceUrl)) {
            body.media = [...media, { mediaFormat: 'PHOTO', sourceUrl }];
          }
          progress.textContent = `Wysyłanie ${processed + 1} z ${pending.length}…`;
        }
        const post = await api.createPost(location, body);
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
      clearBatchPreview();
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
  } else if (action === 'connect') {
    connect();
  } else if (action === 'disconnect') {
    disconnect({ clearBatch: true });
    render();
  } else if (action === 'refresh-locations') {
    void loadLocations();
  } else if (action === 'refresh-list' || action === 'more') {
    void loadList(action === 'more');
  } else if (action === 'add-profile-photos' && location) {
    showProfilePhotosForm(location);
  } else if (action === 'resume-profile-photos' && location) {
    const pendingBatch = currentProfilePhotoBatch(location);
    if (pendingBatch) showProfilePhotosForm(location, pendingBatch);
  } else if (action === 'add-photo-pack' && location) {
    showPhotoPackForm(location);
  } else if (action === 'delete-photo-pack' && location && photoLibrary?.id === location.id) {
    const pack = photoLibrary.packs[Number(target.dataset.index)];
    if (!pack) return;
    showDialog('Usunąć paczkę zdjęć?', `<p>${esc(pack.name)} · ${esc(locationName(location))}</p>
      <p>Pliki znikną z biblioteki. Zdjęcia użyte we wpisach pozostaną dostępne dla Google.</p>`, 'Usuń paczkę',
    async () => {
      await deletePhotoPack(location, pack.id);
      notice = { text: `Usunięto paczkę „${pack.name}”.` };
    }, { dangerous: true });
  } else if (action === 'preview-import-photo' && location && batch?.location.id === location.id) {
    const photo = importPhoto(batch.entries[Number(target.dataset.index)]?.photoName);
    if (photo) void showLibraryPhoto(location, photo);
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
    clearBatchPreview();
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
  const controls = [...form.querySelectorAll('button, input[type="file"]')];
  saving = true;
  dialogError('');
  controls.forEach((control) => { control.disabled = true; });
  try {
    await submitDialog(fields);
    dialog.close();
    if (accessToken) void loadList();
  } catch (error) {
    if (error.uncertain) form.querySelector('button[type="submit"]').dataset.uncertain = 'true';
    if (error.status === 401) {
      dialog.close();
      showFailure(error);
    } else {
      dialogError(error.message);
    }
  } finally {
    saving = false;
    const progress = form.querySelector('#google-post-photo-progress');
    if (progress) progress.hidden = true;
    controls.forEach((control) => { control.disabled = control.dataset.uncertain === 'true'; });
  }
});
dialog.addEventListener('cancel', (event) => {
  if (saving) event.preventDefault();
});
dialog.addEventListener('click', (event) => {
  if (event.target.closest('[data-google-action="cancel-dialog"]') && !saving) dialog.close();
});
dialog.addEventListener('change', (event) => {
  if (event.target.id !== 'google-post-photos') return;
  for (const { preview } of dialogPhotos) URL.revokeObjectURL(preview);
  dialogPhotos = [];
  dialogError('');
  const preview = dialog.querySelector('#google-post-photo-preview');
  try {
    const files = Array.from(event.target.files);
    files.forEach(validatePhotoFile);
    dialogPhotos = files.map(localPhoto);
  } catch (error) {
    dialogError(error.message);
  }
  preview.innerHTML = dialogPhotos.map(renderLocalPhoto).join('');
  preview.hidden = !dialogPhotos.length;
});
dialog.addEventListener('close', () => {
  if (dialogPreviewUrl) URL.revokeObjectURL(dialogPreviewUrl);
  dialogPreviewUrl = '';
  for (const { preview } of dialogPhotos) URL.revokeObjectURL(preview);
  dialogPhotos = [];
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

loadIdentityScript();
render();
