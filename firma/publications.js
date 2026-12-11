import {
  closeModal, escapeHtml, firmDisplayName, icon, labeledInput, loadPanelState,
  modalActions, openModal, setModalRoot, updateTopbar,
} from './core.js?v=59';
import { logout } from './auth.js?v=20';
import { formatDate, uid } from './logic.js?v=27';
import { isPostDate, postTodayKey } from './post-schedule.mjs';
import { PUBLICATION_FREQUENCIES, hasOverduePublications, publicationEntriesForYear, setPublicationDone } from './publication-schedule.mjs?v=2';
import { addPublicationCompany, loadPublicationCompanies, loadPublicationSchedules, loadPublicationTabs, updatePublicationTabs } from './publication-storage.js?v=2';
import { LOGIN_PATH, PUBLICATIONS_PATH, publicationPath, readPanelRoute } from './routes.mjs?v=4';

const root = document.getElementById('app');
const modalRoot = document.getElementById('modalRoot');
const { publicationSlug } = readPanelRoute(new URL(window.location.href));
const today = postTodayKey();
let year = Number(today.slice(0, 4));
let selectedTabId;
let saving = false;
let companies = [];
let schedules = new Map();
let firm;
let tabs = [];
const state = await loadPanelState();
setModalRoot(modalRoot);
updateTopbar(state, 'publications');

function nameOf(client) {
  return firmDisplayName(client) || client.name || 'Firma bez nazwy';
}

function availableFirms() {
  const members = new Set(companies.map(({ firmId }) => firmId));
  return state.firms.filter(({ id }) => !members.has(id)).sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'pl'));
}

function addButton(action, label, disabled = false) {
  return `<button class="primary-button compact-button" type="button" data-action="${action}"
    ${disabled ? 'disabled' : ''}>${icon('plus')}${label}</button>`;
}

function publicationMembers() {
  const clients = new Map(state.firms.map((client) => [client.id, client]));
  return companies.filter(({ firmId }) => clients.has(firmId))
    .map(({ firmId, slug }) => ({ slug, name: nameOf(clients.get(firmId)), tabs: schedules.get(firmId) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'pl'));
}

function renderPublicationCompany({ slug, name }) {
  return `<a class="firm-card tile-card publication-company" href="${escapeHtml(publicationPath(slug))}">
    ${icon('firm')}<span class="firm-title">${escapeHtml(name)}</span>
  </a>`;
}

function renderCompanyList() {
  const overdue = [];
  const current = [];
  const unavailable = [];
  const date = postTodayKey();
  for (const member of publicationMembers()) {
    if (!Array.isArray(member.tabs)) unavailable.push(member);
    else if (hasOverduePublications(member.tabs, date)) overdue.push(member);
    else current.push(member);
  }
  const sections = [
    { id: 'publications-overdue', title: 'Zaległe', members: overdue, empty: 'Brak zaległych publikacji.' },
    { id: 'publications-current', title: 'Na bieżąco', members: current, empty: 'Brak firm na bieżąco.' },
  ];
  return `
    <div class="firm-list-page">
      <div class="list-page-head publications-toolbar">
        <h1>Publikacje</h1>
        ${addButton('publication-company-add', 'Dodaj firmę', !availableFirms().length)}
      </div>
      ${state.firms.length ? '' : '<p class="table-note">Najpierw dodaj klienta w panelu głównym.</p>'}
      ${unavailable.length ? `<div class="empty-block">
        <p role="status">Nie udało się sprawdzić harmonogramu dla: ${unavailable.map(({ name }) => escapeHtml(name)).join(', ')}.</p>
        <button type="button" class="ghost-button" data-action="publication-retry">Spróbuj ponownie</button>
      </div>` : ''}
      ${sections.map(({ id, title, members, empty }) => `
        <section class="client-list-section" aria-labelledby="${id}">
          <h2 id="${id}">${title}</h2>
          ${members.length
            ? `<div class="firm-grid">${members.map(renderPublicationCompany).join('')}</div>`
            : `<p class="table-note">${unavailable.length ? 'Brak firm z potwierdzonym statusem w tej sekcji.' : empty}</p>`}
        </section>`).join('')}
    </div>`;
}

function renderChecklist(tab) {
  const entries = publicationEntriesForYear(tab, year);
  const completed = entries.filter(({ done }) => done).length;
  return `
    <section class="section-band publication-checklist" aria-labelledby="publication-tab-title">
      <div class="publications-toolbar">
        <div>
          <h2 id="publication-tab-title">${escapeHtml(tab.name)}</h2>
          <p class="table-note">${PUBLICATION_FREQUENCIES.find(({ value }) => value === tab.frequency).label}${tab.startDate ? ` od ${formatDate(tab.startDate)}` : ''}</p>
        </div>
        <div class="publication-controls">
          <button class="ghost-button" type="button" data-action="publication-tab-edit">${icon('edit')}Ustawienia harmonogramu</button>
          ${tab.frequency === 'irregular' ? addButton('publication-date-add', 'Dodaj termin') : ''}
        </div>
      </div>
      <div class="publications-toolbar publication-year">
        <label class="field"><span>Rok harmonogramu</span>
          <input type="number" min="1000" max="9999" step="1" value="${year}" data-publication-year>
        </label>
        ${entries.length ? `<span class="table-note">Wykonano ${completed} z ${entries.length}</span>` : ''}
      </div>
      <p class="publication-error" role="alert"></p>
      ${entries.length ? `
        <ul class="publication-dates">
          ${entries.map((entry) => `
            <li class="publication-date">
              <label>
                <input type="checkbox" data-entry-id="${escapeHtml(entry.id)}" data-date="${entry.date}"
                  ${entry.done ? 'checked' : ''} ${saving ? 'disabled' : ''}>
                <span>${entry.date ? `<time datetime="${entry.date}">${formatDate(entry.date)}</time>` : 'Bez daty'}</span>
                <span class="publication-status ${entry.done ? 'is-done' : ''}">${entry.done ? 'Wykonane' : 'Niewykonane'}</span>
              </label>
              ${entry.manual ? `<button class="icon-button tone-danger" type="button" data-action="publication-date-remove"
                data-id="${escapeHtml(entry.id)}" ${saving ? 'disabled' : ''}
                aria-label="Usuń termin ${formatDate(entry.date)}">${icon('trash')}</button>` : ''}
            </li>
          `).join('')}
        </ul>` : '<div class="empty-block"><p>Brak terminów w wybranym roku.</p></div>'
      }
    </section>`;
}

function renderCompany() {
  const tab = tabs.find(({ id }) => id === selectedTabId) || tabs[0];
  selectedTabId = tab?.id;
  return `
    <div class="firm-list-page">
      <a class="publication-back" href="${PUBLICATIONS_PATH}">${icon('arrowLeft')}Wszystkie firmy</a>
      <div class="list-page-head publications-toolbar">
        <h1>${escapeHtml(nameOf(firm))}</h1>
        ${addButton('publication-tab-add', 'Dodaj zakładkę')}
      </div>
      ${tab ? `
        <div class="tab-row publication-tabs" role="group" aria-label="Zakładki publikacji">
          ${tabs.map(({ id, name }) => `
            <button type="button" class="tab-button ${id === selectedTabId ? 'is-active' : ''}"
              aria-pressed="${id === selectedTabId}" data-action="publication-tab-select"
              data-id="${escapeHtml(id)}">${escapeHtml(name)}</button>
          `).join('')}
        </div>
        ${renderChecklist(tab)}` : '<div class="empty-block"><p>Dodaj zakładkę, żeby ustalić harmonogram.</p></div>'}
    </div>`;
}

function render() {
  document.title = [firm && nameOf(firm), 'Publikacje', 'Firma'].filter(Boolean).join(' — ');
  if (!publicationSlug) root.innerHTML = renderCompanyList();
  else if (firm) root.innerHTML = renderCompany();
  else root.innerHTML = `<div class="empty-block"><h1>Firma poza listą publikacji</h1>
    <a class="ghost-button" href="${PUBLICATIONS_PATH}">Wróć do listy</a></div>`;
}

function publicationDialog(title, fields, label, submit) {
  const opener = document.activeElement?.dataset.action;
  openModal(title, `
    <form class="form-grid">
      ${fields}
      <p class="publication-error field-span-2" role="alert"></p>
      ${modalActions(label)}
    </form>`);
  const form = modalRoot.querySelector('form');
  form.querySelector('input, select')?.focus();
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (saving) return;
    const button = form.querySelector('[type="submit"]');
    const error = form.querySelector('[role="alert"]');
    button.disabled = true;
    saving = true;
    let saved = false;
    try {
      error.textContent = '';
      await submit(new FormData(form));
      closeModal();
      saved = true;
    } catch (problem) {
      console.error(problem);
      error.textContent = problem.code ? 'Nie udało się zapisać zmian. Spróbuj ponownie.' : problem.message;
    } finally {
      saving = false;
      button.disabled = false;
      if (saved) {
        render();
        if (opener) root.querySelector(`[data-action="${opener}"]`)?.focus();
      }
    }
  });
  return form;
}

function openAddCompany() {
  const available = availableFirms();
  if (!available.length) return;
  publicationDialog('Dodaj firmę do publikacji', labeledInput({
    name: 'firmId', label: 'Firma', type: 'select', required: true,
    options: available.map((client) => ({ value: escapeHtml(client.id), label: escapeHtml(nameOf(client)) })),
  }), 'Dodaj firmę', async (data) => {
    const client = available.find(({ id }) => id === data.get('firmId'));
    if (!client) return;
    const slug = await addPublicationCompany(client, nameOf(client));
    window.location.assign(publicationPath(slug));
  });
}

function updateTab(id, change) {
  return updatePublicationTabs(firm.id, (current) => {
    if (!current.some((tab) => tab.id === id)) throw new Error('Nie znaleziono zakładki.');
    return current.map((tab) => tab.id === id ? change(tab) : tab);
  });
}

function openTabForm(existing) {
  const form = publicationDialog(existing ? 'Ustawienia harmonogramu' : 'Dodaj zakładkę', `
    <label class="field field-span-2"><span>Nazwa zakładki</span>
      <input name="name" maxlength="100" required placeholder="np. Google" value="${escapeHtml(existing?.name)}">
    </label>
    ${labeledInput({
      name: 'frequency', label: 'Częstotliwość', type: 'select',
      value: existing?.frequency || 'monthly', options: PUBLICATION_FREQUENCIES,
    })}
    ${labeledInput({ name: 'startDate', label: 'Pierwszy termin', type: 'date', value: existing?.startDate || today })}
  `, existing ? 'Zapisz harmonogram' : 'Dodaj zakładkę', async (data) => {
    const name = data.get('name').trim();
    const frequency = data.get('frequency');
    const startDate = frequency === 'irregular' ? '' : data.get('startDate');
    if (!name) throw new Error('Wpisz nazwę zakładki.');
    if (frequency !== 'irregular' && !isPostDate(startDate)) throw new Error('Podaj poprawną datę pierwszego terminu.');
    const settings = { name, frequency, startDate };
    const id = existing?.id || uid();
    tabs = existing
      ? await updateTab(id, (tab) => ({ ...tab, ...settings }))
      : await updatePublicationTabs(firm.id, (current) => [...current, { id, ...settings, entries: [] }]);
    selectedTabId = id;
    if (!existing && startDate) year = Number(startDate.slice(0, 4));
  });
  const switchDate = () => {
    const manual = form.elements.frequency.value === 'irregular';
    form.elements.startDate.disabled = manual;
    form.elements.startDate.required = !manual;
    form.elements.startDate.closest('label').hidden = manual;
  };
  form.elements.frequency.addEventListener('change', switchDate);
  switchDate();
}

function openDateForm() {
  const tabId = selectedTabId;
  publicationDialog('Dodaj termin', labeledInput({
    name: 'date', label: 'Termin publikacji', type: 'date', required: true,
    value: today.startsWith(String(year)) ? today : `${year}-01-01`,
  }), 'Dodaj termin', async (data) => {
    const date = data.get('date');
    if (!isPostDate(date)) throw new Error('Podaj poprawną datę terminu.');
    tabs = await updateTab(tabId, (tab) => {
      if (tab.frequency !== 'irregular') throw new Error('Harmonogram tej zakładki nie jest ręczny.');
      if (tab.entries.some((entry) => entry.date === date)) throw new Error('Ten termin jest już na liście.');
      return { ...tab, entries: [...tab.entries, { id: date, date, done: false, manual: true }] };
    });
    year = Number(date.slice(0, 4));
  });
}

async function changeChecklist(change, focusId) {
  if (saving) return;
  saving = true;
  root.querySelectorAll('[data-entry-id], [data-action="publication-date-remove"]').forEach((input) => { input.disabled = true; });
  let message = '';
  try {
    tabs = await updateTab(selectedTabId, change);
  } catch (error) {
    console.error(error);
    message = error.code ? 'Nie udało się zapisać terminu. Spróbuj ponownie.' : error.message;
  } finally {
    saving = false;
    render();
    const alert = root.querySelector('[role="alert"]');
    if (alert) alert.textContent = message;
    root.querySelector(`[data-entry-id="${CSS.escape(focusId)}"]`)?.focus();
  }
}

async function load() {
  root.innerHTML = '<div class="empty-block"><p>Wczytywanie publikacji…</p></div>';
  try {
    companies = await loadPublicationCompanies();
    const membership = companies.find(({ slug }) => slug === publicationSlug);
    firm = state.firms.find(({ id }) => id === membership?.firmId);
    if (firm) tabs = await loadPublicationTabs(firm.id);
    else if (!publicationSlug && companies.length) schedules = await loadPublicationSchedules();
    render();
  } catch (error) {
    console.error(error);
    const message = error?.code === 'permission-denied'
      ? 'Brak dostępu do publikacji w Firestore.'
      : 'Nie udało się wczytać publikacji.';
    root.innerHTML = `<div class="empty-block"><p role="alert">${message}</p>
      <button type="button" class="ghost-button" data-action="publication-retry">Spróbuj ponownie</button></div>`;
  }
}

document.body.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  const action = button?.dataset.action;
  if (action === 'logout') {
    logout();
    window.location.replace(LOGIN_PATH);
    return;
  }
  if (saving) return;
  if (action === 'close-modal') closeModal();
  if (action === 'publication-company-add') openAddCompany();
  if (action === 'publication-tab-add') openTabForm();
  if (action === 'publication-tab-edit') openTabForm(tabs.find(({ id }) => id === selectedTabId));
  if (action === 'publication-date-add') openDateForm();
  if (action === 'publication-retry') void load();
  if (action === 'publication-tab-select') {
    selectedTabId = button.dataset.id;
    render();
    root.querySelector('[aria-pressed="true"]')?.focus();
  }
  if (action === 'publication-date-remove' && window.confirm('Usunąć ten termin z harmonogramu?')) {
    const { id } = button.dataset;
    void changeChecklist((tab) => ({ ...tab, entries: tab.entries.filter((entry) => entry.id !== id || !entry.manual) }), id);
  }
});

root.addEventListener('change', (event) => {
  const input = event.target;
  if (input.hasAttribute('data-publication-year')) {
    if (saving || !input.value || !input.validity.valid) {
      input.value = year;
      return;
    }
    year = input.valueAsNumber;
    render();
    root.querySelector('[data-publication-year]')?.focus();
  }
  const { entryId, date } = input.dataset;
  if (entryId) {
    const done = input.checked;
    void changeChecklist((tab) => setPublicationDone(tab, entryId, date, done), entryId);
  }
});

document.body.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !saving) closeModal();
});

window.addEventListener('pageshow', (event) => {
  if (event.persisted && !publicationSlug && sessionStorage.getItem('ijanicki_firma_loggedIn') === 'true') void load();
});

void load();
