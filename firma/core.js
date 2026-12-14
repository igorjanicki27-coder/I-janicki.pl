import {
  calculateFirmLedger,
  categoryLabel,
  currentMonthKey,
  formatCurrency,
  getMonthRow,
  roundCurrency,
  uid,
} from './logic.js?v=27';
import {
  createEmptyState,
  loadState,
  saveState,
  getSyncStatus,
  onSyncChange,
  setSyncFirm,
  flushSync,
  syncFromCloud,
} from './storage.js?v=46';
import { PANEL_HOME_PATH, OWN_INVOICES_PATH, PUBLICATIONS_PATH, GOOGLE_PROFILES_PATH, clientPath, readPanelRoute } from './routes.mjs?v=6';
import { receivables } from './receivables.mjs?v=2';

// --- Icons ---
export function icon(name) {
  const icons = {
    plus: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14" /></svg>',
    wallet: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Zm0 0V6a2 2 0 0 1 2-2h11M16 13h4" /></svg>',
    file: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7Zm0 0v5h5M9 13h6M9 17h6M9 9h1" /></svg>',
    chart: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19V5M10 19v-8M16 19V9M22 19H2" /></svg>',
    eye: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Zm10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" /></svg>',
    trash: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M7 6l1 14h8l1-14M10 10v6M14 10v6" /></svg>',
    edit: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m4 20 4.5-1 9.5-9.5-3.5-3.5L5 15.5 4 20Zm10-12 3.5 3.5" /></svg>',
    upload: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4M7 9l5-5 5 5M5 20h14" /></svg>',
    download: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" /></svg>',
    printer: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 13h.01" /><path d="M6 15h12v6H6z" /></svg>',
    copy: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>',
    check: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5" /></svg>',
    bell: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 21h4" /></svg>',
    link: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.07 0l2.12-2.12a5 5 0 0 0-7.07-7.07L11 4.93" /><path d="M14 11a5 5 0 0 0-7.07 0L4.81 13.12a5 5 0 0 0 7.07 7.07L13 19.07" /></svg>',
    home: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M9 22V12h6v10" /></svg>',
    arrowLeft: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M12 19l-7-7 7-7" /></svg>',
    lock: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></svg>',
    firm: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18M3 10h18M5 6l7-3 7 3M4 10v11M20 10v11M8 14v3M12 14v3M16 14v3" /></svg>',
    'x-circle': '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10" /><path d="m15 9-6 6M9 9l6 6" /></svg>',
    'rotate-ccw': '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M1 4v6h6M3.51 15a9 9 0 1 0 2.13-9.36L1 10" /></svg>',
    cloud: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" /></svg>',
    'cloud-off': '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24M10.73 5.08A10.43 10.43 0 0 1 12 5c2.17 0 3.95.89 5.21 2h1.29a4.5 4.5 0 0 1 1.35 8.76M2 2l20 20" /></svg>',
    'cloud-check': '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" /><path d="m9 12 2 2 4-4" /></svg>',
    'sync-spin': '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="sync-spin"><path d="M21 12a9 9 0 1 1-6.22-8.56M21 3v6h-6" /></svg>',
  };
  return `<span class="icon">${icons[name] || icons.file}</span>`;
}

// --- Escape ---
export function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// --- State helpers ---
export function initializeState() {
  let state = loadState();
  if (!state.ui) {
    state.ui = createEmptyState().ui;
  }
  state.ui.activeTab ||= 'budget';
  state.ui.activeMonthTab ||= 'overview';
  state.ui.activeInvoiceTab ||= 'own';
  state.ui.invoiceStatusFilter ||= 'all';
  return state;
}

export async function loadPanelState() {
  initSyncIndicator();
  await syncFromCloud();
  const state = initializeState();
  restoreContext(state);
  return state;
}

export function persistState(state) {
  return saveState(state);
}

export function getSelectedFirm(state) {
  if (!state.ui.selectedFirmId) return null;
  const firm = state.firms.find((item) => item.id === state.ui.selectedFirmId);
  if (!firm) {
    state.ui.selectedFirmId = null;
    return null;
  }
  return firm;
}

export function appendFirmHistory(firm, input = {}) {
  if (!firm) return;
  const amount = input.amount === undefined || input.amount === null ? null : roundCurrency(input.amount);
  const entry = {
    id: uid(),
    at: new Date().toISOString(),
    area: input.area || 'system',
    action: input.action || 'change',
    title: String(input.title || 'Zmiana').trim(),
    amount,
    meta: input.meta && typeof input.meta === 'object' ? input.meta : {},
  };
  firm.history = [entry, ...(firm.history || [])].slice(0, 120);
}

export function firmDisplayName(firm) {
  return (firm && (firm.displayName || firm.name)) || '';
}

export function safeMonthValue(state) {
  const m = state.ui.selectedMonth;
  if (m === '__all__' || m === '__year__' || m === '__quarter__') return currentMonthKey();
  return m || currentMonthKey();
}

export function ensureSelectedMonth(firm, state) {
  const ledger = calculateFirmLedger(firm);
  let selected = state.ui.selectedMonth;
  if (!selected) {
    selected = '__all__';
    state.ui.selectedMonth = selected;
  }
  if (selected !== '__all__' && selected !== '__year__' && selected !== '__quarter__') {
    if (!selected || !ledger.months.includes(selected)) {
      selected = '__all__';
      state.ui.selectedMonth = selected;
    }
  }
  return {
    ledger,
    selectedMonth: selected,
    monthRow: selected && !['__all__', '__year__', '__quarter__'].includes(selected) ? getMonthRow(ledger, selected) : null,
  };
}

export function selectFirm(state, firmId, persistFn, renderFn) {
  state.ui.selectedFirmId = firmId;
  state.ui.selectedMonth = '__all__';
  state.ui.activeMonthTab = 'overview';
  persistFn(state);
  renderFn();
}

// --- UI Components ---
export function statCard(label, value, tone = 'default', note = '') {
  return `
    <article class="stat-card stat-${tone}">
      <span class="stat-label">${label}</span>
      <strong class="stat-value">${value}</strong>
      ${note ? `<span class="stat-note">${note}</span>` : ''}
    </article>
  `;
}

export function getSettlementMeta(value) {
  const amount = roundCurrency(Math.abs(value || 0));
  if (value > 0) {
    return {
      label: 'Łącznie do zapłaty',
      shortLabel: 'Łącznie do zapłaty',
      amount,
      tone: 'rose',
      badgeClass: 'is-negative',
      textClass: 'tone-rose',
    };
  }
  if (value < 0) {
    return {
      label: 'Nadpłata klienta',
      shortLabel: 'Nadpłata klienta',
      amount,
      tone: 'emerald',
      badgeClass: 'is-positive',
      textClass: 'tone-mint',
    };
  }
  return {
    label: 'Klient rozliczony',
    shortLabel: 'Klient rozliczony',
    amount: 0,
    tone: 'default',
    badgeClass: 'is-positive',
    textClass: '',
  };
}

// --- Modal helpers ---
let modalRoot = null;

export function setModalRoot(root) {
  modalRoot = root;
}

export function closeModal() {
  if (modalRoot) modalRoot.innerHTML = '';
}

export function openModal(title, content, { wide = false } = {}) {
  if (!modalRoot) return;
  modalRoot.innerHTML = `
    <div class="modal-overlay">
      <div class="modal-card ${wide ? 'is-wide' : ''}" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
        <div class="modal-head">
          <h2>${escapeHtml(title)}</h2>
          <button class="icon-button" type="button" data-action="close-modal" aria-label="Zamknij">
            <span class="close-mark">×</span>
          </button>
        </div>
        <div class="modal-body">${content}</div>
      </div>
    </div>
  `;
}

export function labeledInput({ name, label, type = 'text', value = '', placeholder = '', required = false, step = 'any', min = '', options = null }) {
  if (type === 'select') {
    return `
      <label class="field">
        <span>${label}</span>
        <select name="${name}" ${required ? 'required' : ''}>
          ${options.map((option) => `
            <option value="${option.value}" ${String(option.value) === String(value) ? 'selected' : ''}>${option.label}</option>
          `).join('')}
        </select>
      </label>
    `;
  }

  return `
    <label class="field">
      <span>${label}</span>
      <input
        type="${type}"
        name="${name}"
        value="${escapeHtml(value ?? '')}"
        placeholder="${escapeHtml(placeholder)}"
        ${required ? 'required' : ''}
        ${type === 'number' ? `step="${step}" ${min !== '' ? `min="${min}"` : ''}` : ''}
      />
    </label>
  `;
}

// Dwa osobne selecty: miesiąc (1-12) i rok (+/- 5 lat)
export function monthYearFields(prefix, value) {
  const MONTH_NAMES = ['Styczeń', 'Luty', 'Marzec', 'Kwiecień', 'Maj', 'Czerwiec', 'Lipiec', 'Sierpień', 'Wrzesień', 'Październik', 'Listopad', 'Grudzień'];
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = String(now.getMonth() + 1).padStart(2, '0');
  const [yearStr, monthStr] = value ? value.split('-') : [String(currentYear), currentMonth];
  const years = [];
  for (let y = currentYear - 5; y <= currentYear + 5; y++) years.push(y);

  return `
    <label class="field">
      <span>Miesiąc</span>
      <select name="${prefix}Month" required>
        ${MONTH_NAMES.map((name, i) => {
          const m = String(i + 1).padStart(2, '0');
          return `<option value="${m}" ${m === monthStr ? 'selected' : ''}>${name}</option>`;
        }).join('')}
      </select>
    </label>
    <label class="field">
      <span>Rok</span>
      <select name="${prefix}Year" required>
        ${years.map((y) => `<option value="${y}" ${String(y) === yearStr ? 'selected' : ''}>${y}</option>`).join('')}
      </select>
    </label>
  `;
}

// Odczytuje YYYY-MM z dwóch pól FormData
export function readMonthYear(formData, prefix) {
  const month = String(formData.get(`${prefix}Month`)).padStart(2, '0');
  const year = String(formData.get(`${prefix}Year`));
  return `${year}-${month}`;
}

export function textareaField({ name, label, value = '', placeholder = '' }) {
  return `
    <label class="field">
      <span>${label}</span>
      <textarea name="${name}" rows="4" placeholder="${escapeHtml(placeholder)}">${escapeHtml(value || '')}</textarea>
    </label>
  `;
}

export function modalActions(primaryLabel, secondaryLabel = 'Anuluj') {
  return `
    <div class="modal-actions">
      <button class="ghost-button" type="button" data-action="close-modal">${secondaryLabel}</button>
      <button class="primary-button" type="submit">${primaryLabel}</button>
    </div>
  `;
}

// --- Sync indicator (globalny, per-firma) ---
export function renderSyncIndicator() {
  const status = getSyncStatus();
  let iconName = 'cloud';
  let title = 'Synchronizacja';
  let cssClass = 'sync-idle';

  switch (status.state) {
    case 'synced':
      iconName = 'cloud-check';
      title = 'Zsynchronizowano';
      cssClass = 'sync-synced';
      break;
    case 'saving':
      iconName = 'sync-spin';
      title = 'Zapisywanie...';
      cssClass = 'sync-saving';
      break;
    case 'error':
      iconName = 'cloud-off';
      title = `Błąd synchronizacji: ${status.lastError || 'nieznany'}`;
      cssClass = 'sync-error';
      break;
    default:
      iconName = 'cloud';
      title = 'Oczekiwanie na synchronizację';
      cssClass = 'sync-idle';
      break;
  }

  return `<span class="sync-indicator ${cssClass}" title="${title}" aria-label="${title}">${icon(iconName)}</span>`;
}

/**
 * Rejestruje live-update wskaźnika synchronizacji.
 * Wywołaj raz przy inicjalizacji strony (budzet.js, faktury.js, portfel.js).
 */
export function initSyncIndicator() {
  // Live-update wskaźnika
  onSyncChange(() => {
    const el = document.querySelector('.sync-indicator');
    if (!el) return;
    const newHtml = renderSyncIndicator();
    // Parsuj nowy HTML i podmień tylko atrybuty + zawartość
    const temp = document.createElement('div');
    temp.innerHTML = newHtml;
    const newEl = temp.firstElementChild;
    if (!el) return;
    el.className = newEl.className;
    el.title = newEl.title;
    el.setAttribute('aria-label', newEl.getAttribute('aria-label') || '');
    el.innerHTML = newEl.innerHTML;
  });

  // Próbuj wysłać zaległe dane przed opuszczeniem strony
  window.addEventListener('beforeunload', () => {
    flushSync();
  });

  // Również przy ukryciu strony (mobile)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      flushSync();
    }
  });
}

// --- Breadcrumb ---
export function updateTopbar(state, activeTab) {
  const container = document.getElementById('topbarContent');
  if (!container) return;

  const firm = state.firms.find((item) => item.id === state.ui.selectedFirmId) || null;
  if (!firm || !state.ui.selectedFirmId) {
    const showClients = activeTab === 'firms';
    const sections = [
      ['firms', 'Panel główny', PANEL_HOME_PATH],
      ['publications', 'Publikacje', PUBLICATIONS_PATH],
      ['google-profiles', 'Wizytówki Google', GOOGLE_PROFILES_PATH],
      ['my-invoices', 'Moje faktury', OWN_INVOICES_PATH],
    ];
    container.innerHTML = `
      <div class="topbar-global-compact">
        <div class="topbar-title">
          <strong>Firma</strong>
          ${activeTab === 'google-profiles' ? '' : `<span>${state.firms.length} ${state.firms.length === 1 ? 'klient' : 'klientów'}</span>`}
        </div>
        <div class="tab-row">
          ${sections.map(([section, label, href]) => `
            <a class="tab-button ${activeTab === section ? 'is-active' : ''}" href="${href}" ${activeTab === section ? 'aria-current="page"' : ''}>${label}</a>
          `).join('')}
        </div>
        ${showClients || activeTab === 'my-invoices' ? `<button class="primary-button compact-button" type="button" data-action="add-firm">${icon('plus')}Dodaj firmę</button>` : ''}
        <button class="icon-button" type="button" data-action="logout" aria-label="Wyloguj się" title="Wyloguj się">
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 17v3H4V4h6v3m-2 5h12m-4-4 4 4-4 4" /></svg>
        </button>
      </div>
    `;
    return;
  }

  setSyncFirm(firm.id);
  const tabLink = (section, label) => {
    const active = section === 'operations' ? activeTab === section : activeTab !== 'operations';
    return `<a class="tab-button ${active ? 'is-active' : ''}" href="${escapeHtml(clientPath(firm.id, section))}"
      ${active ? 'aria-current="page"' : ''}>${label}</a>`;
  };
  container.innerHTML = `<nav class="finance-nav" aria-label="Panel klienta">
    <a class="icon-button" href="${PANEL_HOME_PATH}" aria-label="Powrót do panelu głównego">${icon('arrowLeft')}</a>
    <select class="finance-picker" data-action="select-firm-dropdown" aria-label="Wybierz firmę">
      ${groupFirms(state.firms).filter(({ firms }) => firms.length).map(({ title, firms }) => `
        <optgroup label="${escapeHtml(title)}">
          ${firms.map(({ id, name }) => `<option value="${escapeHtml(id)}" ${id === firm.id ? 'selected' : ''}>${escapeHtml(name)}</option>`).join('')}
        </optgroup>
      `).join('')}
    </select>
    <div class="tab-row">${tabLink('budget', 'Finanse')}${tabLink('operations', 'Operacje')}</div>
    ${renderSyncIndicator()}
  </nav>`;
}

function groupFirms(firms) {
  const unsettled = [];
  const settled = [];
  const own = [];
  for (const firm of firms) {
    const name = firmDisplayName(firm) || 'Firma bez nazwy';
    const amountDue = receivables(firm).amountDueCents / 100;
    const group = firm.isOwnFirm ? own : amountDue > 0 ? unsettled : settled;
    group.push({ id: firm.id, name, nameLength: [...name.normalize('NFC')].length, amountDue });
  }
  const sections = [
    { id: 'unsettled', title: 'Nierozliczone', firms: unsettled },
    { id: 'settled', title: 'Rozliczone', firms: settled },
    { id: 'own', title: 'Firmy własne', firms: own },
  ];
  for (const { firms } of sections) {
    firms.sort((a, b) => a.nameLength - b.nameLength || a.name.localeCompare(b.name, 'pl'));
  }
  return sections;
}

// --- Firm List (shared by the company pages) ---
export function renderFirmList(state) {
  const sections = groupFirms(state.firms);

  return `
    <div class="firm-list-page">
      <div class="list-page-head">
        <h1>Firmy</h1>
      </div>

      ${state.firms.length === 0 ? `
        <div class="empty-block">
          <p>Brak firm.</p>
          <button class="primary-button" type="button" data-action="add-firm">Dodaj firmę</button>
        </div>
      ` : sections.map(({ id, title, firms }) => `
        <section class="client-list-section" aria-labelledby="client-list-${id}">
          <h2 id="client-list-${id}">${title}</h2>
          ${firms.length ? `
            <ul class="client-list">
              ${firms.map(({ id, name, amountDue }) => `
                <li>
                  <a class="client-list-row" href="${escapeHtml(clientPath(id))}">
                    <strong class="client-list-name">${escapeHtml(name)}</strong>
                    ${amountDue > 0
                      ? `<span class="client-list-status tone-rose">${formatCurrency(amountDue)}</span>`
                      : '<span class="client-list-status tone-mint">Rozliczona</span>'}
                  </a>
                </li>
              `).join('')}
            </ul>
          ` : '<p class="table-note">Brak firm w tej sekcji.</p>'}
        </section>
      `).join('')}

      <button class="fab-button" type="button" data-action="add-firm" aria-label="Dodaj firmę">
        ${icon('plus')}
      </button>
    </div>
  `;
}

// --- FAB Menu (direct action, no dropdown) ---
export function renderFabMenu(directAction) {
  return `
    <div class="fab-container">
      <button class="fab-button" type="button" data-action="${directAction}" aria-label="Dodaj">
        ${icon('plus')}
      </button>
    </div>
  `;
}

// --- Toolbar (tabs + saldo, used in firm detail) ---


// --- Category summary ---
export function getCategorySummary(expenses) {
  const map = new Map();
  for (const expense of expenses) {
    const key = expense.category || 'inne';
    map.set(key, roundCurrency((map.get(key) || 0) + Number(expense.amount || 0)));
  }
  return [...map.entries()]
    .map(([key, amount]) => ({ key, label: categoryLabel(key), amount }))
    .sort((a, b) => b.amount - a.amount);
}

export function navigateTo(section, firmId) {
  window.location.assign(clientPath(firmId, section));
}

export function rememberContext(state) {
  sessionStorage.setItem('ijanicki_firma_activeFirm', state.ui.selectedFirmId || '');
  sessionStorage.setItem('ijanicki_firma_activeMonth', state.ui.selectedMonth || '');
}

export function restoreContext(state) {
  const { firmId, section } = readPanelRoute(new URL(window.location.href));
  const sameFirm = firmId && firmId === sessionStorage.getItem('ijanicki_firma_activeFirm');
  if (!sameFirm) {
    state.ui.activeMonthTab = 'overview';
  }
  state.ui.selectedFirmId = firmId;
  state.ui.selectedMonth = (sameFirm && sessionStorage.getItem('ijanicki_firma_activeMonth')) || '__all__';
  state.ui.activeTab = section;
}

export function setPanelTitle(activeTab, firm) {
  const labels = {
    firms: 'Panel główny',
    'my-invoices': 'Moje faktury',
    budget: 'Finanse',
    operations: 'Operacje',
    publications: 'Publikacje',
    'google-profiles': 'Wizytówki Google',
    invoices: 'Faktury',
    compensation: 'Wynagrodzenia',
  };
  document.title = [labels[activeTab], firm && firmDisplayName(firm), 'Firma'].filter(Boolean).join(' — ');
}
