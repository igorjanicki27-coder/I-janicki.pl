import {
  calculateFirmLedger,
  categoryLabel,
  currentMonthKey,
  formatCurrency,
  getBudgetExpenses,
  getMonthRow,
  monthLabel,
  roundCurrency,
  uid,
} from './logic.js?v=25';
import {
  createEmptyState,
  loadState,
  saveState,
  getSyncStatus,
  onSyncChange,
  setSyncFirm,
  flushSync,
  syncFromCloud,
} from './storage.js?v=38';
import { getBudgetPlan, getBudgetSpent } from './budget-schedule.mjs?v=1';
import { getCompensationReminderStatus, warsawDateKey } from './compensation-reminders.mjs?v=3';
import { overduePostTabs as findOverduePostTabs } from './post-schedule.mjs?v=3';
import { loadFirmPostCollections } from './post-storage.js?v=13';
import { PANEL_HOME_PATH, OWN_INVOICES_PATH, clientPath, readPanelRoute } from './routes.mjs?v=2';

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

function countUnpaidInvoices(firm) {
  return (firm.invoices || []).filter((invoice) => invoice.status !== 'cancelled' && !invoice.paidBy).length;
}

export function updateSectionAlerts(firm) {
  const picker = document.querySelector('.section-picker');
  if (!picker) return;
  const overdueTabs = findOverduePostTabs(firm);
  const overduePosts = overdueTabs.length;
  const hasCompensationAlert = getCompensationReminderStatus(firm).hasAlert;
  const description = [
    overduePosts ? `Posty po terminie: ${overdueTabs.map((tab) => tab.name || 'Podzakładka bez nazwy').join(', ')}` : '',
    hasCompensationAlert ? 'Zaległe płatności wynagrodzeń' : '',
  ].filter(Boolean).join('. ');

  picker.querySelector('option[value="posts"]').textContent = overduePosts ? `Posty (${overduePosts})` : 'Posty';
  picker.querySelector('option[value="compensation"]').textContent = hasCompensationAlert ? 'Wynagrodzenia (!)' : 'Wynagrodzenia';
  picker.querySelector('#sectionPickerAlerts').textContent = description;
  picker.classList.toggle('has-alert', Boolean(description));
  picker.title = description;
}

const postAlertRefreshes = new Map();
const refreshedPostAlertFirms = new Set();

function refreshPostAlertFromFirestore(state, firmId) {
  if (!firmId || refreshedPostAlertFirms.has(firmId) || postAlertRefreshes.has(firmId)) return;
  const firm = state.firms.find((item) => item.id === firmId);
  if (!firm) return;

  const { postTabs, posts: previousPosts } = firm;
  const refresh = loadFirmPostCollections(firm)
    .then(({ tabs, posts, deletedPostTabs, fallback }) => {
      const currentFirm = state.firms.find((item) => item.id === firmId);
      if (!currentFirm || currentFirm.postTabs !== postTabs || currentFirm.posts !== previousPosts) return;
      currentFirm.postTabs = tabs;
      currentFirm.posts = posts;
      currentFirm.deletedPostTabs = deletedPostTabs;
      if (fallback) currentFirm.postStorageFallback = true;
      else delete currentFirm.postStorageFallback;
      refreshedPostAlertFirms.add(firmId);
      persistState(state);

      if (state.ui.selectedFirmId !== firmId) return;
      if (state.ui.activeTab === 'posts') return;
      updateSectionAlerts(currentFirm);
    })
    .catch((error) => {
      console.warn('Nie udało się odświeżyć statusu postów w nagłówku:', error);
    })
    .finally(() => postAlertRefreshes.delete(firmId));

  postAlertRefreshes.set(firmId, refresh);
}

function firmContactSummary(firm) {
  const parts = [
    firm.nip ? `NIP ${firm.nip}` : '',
    firm.email || '',
    firm.phone || '',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Brak danych kontaktowych';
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
export function updateTopbar(state, activeTab, { beforeSectionChange } = {}) {
  const container = document.getElementById('topbarContent');
  if (!container) return;

  const firm = state.firms.find((item) => item.id === state.ui.selectedFirmId) || null;
  if (!firm || !state.ui.selectedFirmId) {
    const showClients = activeTab !== 'my-invoices';
    container.innerHTML = `
      <div class="topbar-global-compact">
        <div class="topbar-title">
          <strong>Firma</strong>
          <span>${state.firms.length} ${state.firms.length === 1 ? 'klient' : 'klientów'}</span>
        </div>
        <div class="tab-row">
          <a class="tab-button ${showClients ? 'is-active' : ''}" href="${PANEL_HOME_PATH}" ${showClients ? 'aria-current="page"' : ''}>Panel główny</a>
          <a class="tab-button ${showClients ? '' : 'is-active'}" href="${OWN_INVOICES_PATH}" ${showClients ? '' : 'aria-current="page"'}>Moje faktury</a>
        </div>
        <button class="primary-button compact-button" type="button" data-action="add-firm">${icon('plus')}Dodaj firmę</button>
        ${showClients ? `<button class="icon-button" type="button" data-action="logout" aria-label="Wyloguj się" title="Wyloguj się">
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 17v3H4V4h6v3m-2 5h12m-4-4 4 4-4 4" /></svg>
        </button>` : ''}
      </div>
    `;
    return;
  }

  // Ustaw ID firmy dla wskaźnika synchronizacji
  setSyncFirm(firm.id);

  const { ledger, selectedMonth } = ensureSelectedMonth(firm, state);
  const today = warsawDateKey();
  const year = Number(today.slice(0, 4));
  const { schedule, activePeriod, annualAmountCents } = getBudgetPlan(firm, year, today);
  const expenses = getBudgetExpenses(firm, year);
  const periodSpent = activePeriod ? getBudgetSpent(expenses, activePeriod) : 0;
  const periodBalance = activePeriod ? activePeriod.amountCents - periodSpent : null;
  const annualSpent = getBudgetSpent(expenses);
  const annualBalance = annualAmountCents - annualSpent;
  const annualIsUsed = schedule?.frequency === 'annual' && annualSpent > 0 && annualBalance <= 0;
  const { totalUnpaidOwnInvoices, totalOutstandingCompensation } = ledger.totals;
  const settlement = getSettlementMeta(ledger.totals.totalSettlementNet);
  const firmOptions = state.firms.map((item) => `
    <option value="${escapeHtml(item.id)}" ${item.id === firm.id ? 'selected' : ''}>${escapeHtml(firmDisplayName(item) || item.name || 'Firma bez nazwy')}</option>
  `).join('');
  const sections = [
    ['budget', 'Budżet'],
    ['posts', 'Posty'],
    ['invoices', 'Faktury'],
    ['balance', 'Rozrachunek'],
    ['compensation', 'Wynagrodzenia'],
  ];

  container.innerHTML = `
    <div class="topbar-compact">
      <div class="topbar-nav">
        <a class="tab-button panel-home-link" href="${PANEL_HOME_PATH}" data-panel-section="firms">${icon('arrowLeft')}Panel główny</a>
        <label class="firm-picker">
          <span>Klient</span>
          <select data-action="select-firm-dropdown" aria-label="Wybierz klienta">
            ${firmOptions}
          </select>
        </label>
        <label class="firm-picker section-picker">
          <select aria-label="Zakładka klienta" aria-describedby="sectionPickerAlerts">
            ${sections.map(([section, label]) => `<option value="${section}" ${activeTab === section ? 'selected' : ''}>${label}</option>`).join('')}
          </select>
          <span id="sectionPickerAlerts"></span>
        </label>
      </div>
      <div class="topbar-spacer"></div>
      <div class="topbar-metrics">
        <div class="do-wydania-badge budget-badge">
          ${schedule?.frequency === 'annual' ? '' : `
            <div class="budget-badge-row ${periodSpent > 0 && periodBalance <= 0 ? 'is-used' : ''}">
              <span class="do-wydania-label">Budżet okres</span>
              <strong class="do-wydania-value">${periodBalance === null ? '—' : formatCurrency(periodBalance / 100)}</strong>
            </div>`}
          <div class="budget-badge-row ${annualIsUsed ? 'is-used' : ''}">
            <span class="do-wydania-label">Budżet rok</span>
            <strong class="do-wydania-value">${formatCurrency(annualBalance / 100)}</strong>
          </div>
        </div>
        <div class="saldo-badge receivables-badge">
          <div class="receivables-badge-row ${totalUnpaidOwnInvoices > 0 ? 'is-due' : ''}">
            <span class="saldo-label">Nieopłacone faktury</span>
            <strong class="saldo-value">${formatCurrency(totalUnpaidOwnInvoices)}</strong>
          </div>
          <div class="receivables-badge-row ${totalOutstandingCompensation > 0 ? 'is-due' : ''}">
            <span class="saldo-label">Nieopłacone wynagrodzenie</span>
            <strong class="saldo-value">${formatCurrency(totalOutstandingCompensation)}</strong>
          </div>
          <div class="receivables-badge-row ${settlement.badgeClass === 'is-negative' ? 'is-due' : ''}">
            <span class="saldo-label">${settlement.shortLabel}</span>
            <strong class="saldo-value">${formatCurrency(settlement.amount)}</strong>
          </div>
        </div>
      </div>
      <div class="topbar-controls">
        ${renderSyncIndicator()}
        ${activeTab !== 'budget' && ledger.rows.length > 0 ? `
        <div class="month-picker">
          <select data-action="select-month-dropdown" aria-label="Wybierz miesiąc">
            <option value="__all__" ${selectedMonth === '__all__' ? 'selected' : ''}>Razem</option>
            <option value="__year__" ${selectedMonth === '__year__' ? 'selected' : ''}>Ten rok</option>
            <option value="__quarter__" ${selectedMonth === '__quarter__' ? 'selected' : ''}>Ten kwartał</option>
            <option disabled class="month-separator">───</option>
            ${ledger.rows.map((row) => `
              <option value="${row.month}" ${row.month === selectedMonth ? 'selected' : ''}>
                ${row.label}
              </option>
            `).join('')}
            <option disabled class="month-separator">───</option>
          </select>
        </div>
      ` : ''}
      </div>
    </div>
  `;
  updateSectionAlerts(firm);
  const sectionPicker = container.querySelector('.section-picker select');
  sectionPicker.addEventListener('change', async () => {
    const section = sectionPicker.value;
    if (section === activeTab) return;
    try {
      await beforeSectionChange?.();
    } finally {
      navigateTo(section, firm.id);
    }
  });
  if (activeTab !== 'posts') refreshPostAlertFromFirestore(state, firm.id);
}

// --- Firm List (shared by the company pages) ---
export function renderFirmList(state) {
  const totalUnpaid = state.firms.reduce((acc, firm) => acc + countUnpaidInvoices(firm), 0);
  return `
    <div class="firm-list-page">
      <div class="list-page-head">
        <div>
          <h1>Klienci</h1>
          <p class="list-page-lead">Wybierz klienta, żeby przejść do budżetów, faktur, rozrachunku i postów.</p>
        </div>
        <div class="list-summary">
          <span><strong>${state.firms.length}</strong> klientów</span>
          <span>${totalUnpaid > 0 ? `<strong>${totalUnpaid}</strong> faktur do opłacenia` : 'Brak zaległych faktur'}</span>
        </div>
      </div>

      ${state.firms.length === 0 ? `
        <div class="empty-block">
          <p>Dodaj pierwszą firmę i zacznij od miesiąca, salda albo faktury.</p>
          <button class="primary-button" type="button" data-action="add-firm">Dodaj firmę</button>
        </div>
      ` : `
        <div class="firm-grid">
          ${state.firms.map((firm) => {
            const ledger = calculateFirmLedger(firm);
            const settlement = getSettlementMeta(ledger.totals.totalSettlementNet);
            const unpaidCount = countUnpaidInvoices(firm);
            const latestMonth = ledger.rows[0]?.label || 'Brak miesięcy';
            return `
            <div class="firm-card tile-card">
              <div class="tile-card-top">
                <div class="firm-title-group">
                  <a class="firm-title firm-card-link" href="${escapeHtml(clientPath(firm.id))}">${escapeHtml(firmDisplayName(firm))}</a>
                  ${firm.notes ? `<span class="firm-notes">${escapeHtml(firm.notes)}</span>` : ''}
                </div>
                <span class="firm-card-actions">
                  <button class="icon-button" type="button" data-action="edit-firm-from-list" data-id="${escapeHtml(firm.id)}" aria-label="Edytuj">
                    ${icon('edit')}
                  </button>
                  <button class="icon-button tone-danger" type="button" data-action="delete-firm-from-list" data-id="${escapeHtml(firm.id)}" aria-label="Usuń">
                    ${icon('trash')}
                  </button>
                </span>
              </div>
              <div class="firm-contact-line">
                <span>${escapeHtml(firmContactSummary(firm))}</span>
              </div>
              <div class="firm-card-metrics">
                <span><strong>${ledger.rows.length}</strong> okresów</span>
                <span>${unpaidCount > 0 ? `<strong>${unpaidCount}</strong> faktur do opłacenia` : 'Brak zaległych faktur'}</span>
                <span>${escapeHtml(latestMonth)}</span>
              </div>
              <div class="tile-card-balance ${settlement.badgeClass}">
                <span class="balance-label">${settlement.shortLabel}</span>
                <strong class="balance-value">${formatCurrency(settlement.amount)}</strong>
              </div>
            </div>
          `}).join('')}
        </div>
      `}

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
    state.ui.activePostTabId = null;
    state.ui.postSearch = '';
  }
  state.ui.selectedFirmId = firmId;
  state.ui.selectedMonth = (sameFirm && sessionStorage.getItem('ijanicki_firma_activeMonth')) || '__all__';
  state.ui.activeTab = section;
}

export function setPanelTitle(activeTab, firm) {
  const labels = {
    firms: 'Panel główny',
    'my-invoices': 'Moje faktury',
    budget: 'Budżet',
    posts: 'Posty',
    invoices: 'Faktury',
    balance: 'Rozrachunek',
    compensation: 'Wynagrodzenia',
  };
  document.title = [labels[activeTab], firm && firmDisplayName(firm), 'Firma'].filter(Boolean).join(' — ');
}
