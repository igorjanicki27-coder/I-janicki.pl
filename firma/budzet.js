import {
  formatCurrency,
  formatDate,
  getBudgetExpenses,
  monthFromDate,
  monthLabel,
  roundCurrency,
  uid,
} from './logic.js?v=25';
import {
  getAttachment,
  loadState,
  syncFromCloud,
  flushSync,
} from './storage.js?v=38';
import {
  deletePost as deletePostDoc,
  deletePostTab as deletePostTabDoc,
  loadFirmPostCollections,
  savePost as savePostDoc,
  savePostTab as savePostTabDoc,
  savePostCollections,
} from './post-storage.js?v=13';
import {
  icon,
  escapeHtml,
  firmDisplayName,
  statCard,
  getSettlementMeta,
  initializeState,
  persistState,
  getSelectedFirm,
  ensureSelectedMonth,
  setModalRoot,
  closeModal,
  openModal,
  labeledInput,
  textareaField,
  modalActions,
  updateTopbar,
  applyPostAlertState,
  renderFirmList,
  navigateTo,
  restoreContext,
  initSyncIndicator,
  appendFirmHistory,
} from './core.js?v=49';
import {
  COMPENSATION_FREQUENCY_OPTIONS,
  changeCompensationSchedule,
  compensationAmountCents,
  compensationFrequencyLabel,
  earliestCompensationChangeDate,
  getCompensationPayments,
  matchLegacyCompensationEntries,
  normalizeCompensationReminder,
  warsawDateKey,
} from './compensation-reminders.mjs?v=3';
import {
  BUDGET_FREQUENCY_OPTIONS,
  MAX_BUDGET_AMOUNT_CENTS,
  getBudgetPeriods,
  getBudgetPlan,
  getBudgetSpent,
} from './budget-schedule.mjs?v=1';
import { openInvoicePreview } from './invoice.js?v=26';
import { isIrregularPostFrequency, normalizePostFrequency } from './post-frequency.mjs?v=1';
import { isOpenIrregularPost, isPostDate, overduePostTabs, postSlots, postTodayKey } from './post-schedule.mjs?v=3';
import { markPostTabDeleted } from './post-state.mjs?v=1';

// --- State ---
let state = initializeState();
const shouldRestoreFirmContext = shouldRestorePanelContext();
applyPanelEntryContext(state);

// Gdy nie ma wybranej firmy, zawsze pokazuj liste firm (nigdy 'Moje faktury')
if (!state.ui.selectedFirmId) {
  state.ui.activeGlobalTab = 'firms';
} else {
  state.ui.activeGlobalTab ||= 'firms';
}

const root = document.getElementById('app');
const modalRoot = document.getElementById('modalRoot');
setModalRoot(modalRoot);
let postYear = null;
let budgetYear = null;
let compensationUpcomingCount = 3;
const postCollectionStatus = new Map();
const postTitleSaves = new Map();
const requestedPostTitles = new WeakMap();

function shouldRestorePanelContext() {
  const navEntry = performance.getEntriesByType('navigation')[0];
  if (navEntry?.type === 'reload') {
    return Boolean(sessionStorage.getItem('ijanicki_firma_activeFirm'));
  }

  if (!document.referrer) return false;

  try {
    const referrer = new URL(document.referrer);
    if (referrer.origin !== window.location.origin) return false;
    return /\/firma\/(faktury|portfel)\.html$/.test(referrer.pathname);
  } catch (_) {
    return false;
  }
}

function applyPanelEntryContext(nextState) {
  if (shouldRestoreFirmContext) {
    restoreContext(nextState);
    if (!['budget', 'posts', 'compensation'].includes(nextState.ui.activeTab)) nextState.ui.activeTab = 'budget';
    return;
  }

  sessionStorage.removeItem('ijanicki_firma_activeFirm');
  sessionStorage.removeItem('ijanicki_firma_activeMonth');
  sessionStorage.removeItem('ijanicki_firma_activeTab');
  nextState.ui.selectedFirmId = null;
  nextState.ui.selectedMonth = '__all__';
  nextState.ui.activeTab = 'budget';
  nextState.ui.activeGlobalTab = 'firms';
}

// Back button — clear firm context and reload to show firm list
document.querySelector('.back-to-company')?.addEventListener('click', () => {
  sessionStorage.removeItem('ijanicki_firma_activeFirm');
  sessionStorage.removeItem('ijanicki_firma_activeMonth');
  sessionStorage.removeItem('ijanicki_firma_activeTab');
  state.ui.selectedFirmId = null;
  state.ui.activeGlobalTab = 'firms';
  persistState(state);
  window.location.reload();
});

function persist() {
  state = persistState(state);
  // Sync context to sessionStorage for other pages
  sessionStorage.setItem('ijanicki_firma_activeFirm', state.ui.selectedFirmId || '');
  sessionStorage.setItem('ijanicki_firma_activeMonth', state.ui.selectedMonth || '');
  sessionStorage.setItem('ijanicki_firma_activeTab', state.ui.activeTab || 'budget');
}

function persistAndFlush() {
  persist();
  return flushSync();
}

function isPostPermissionError(error) {
  return String(error?.code || '').includes('permission-denied')
    || String(error?.message || '').toLowerCase().includes('permission')
    || String(error?.message || '').includes('Missing or insufficient permissions');
}

async function tryPostCloudWrite(firm, operation, label) {
  if (!firm?.id || firm.postStorageFallback) return false;
  try {
    await operation();
    return true;
  } catch (error) {
    if (!isPostPermissionError(error)) throw error;
    console.warn(`${label || 'Zapis postów'}: brak uprawnień do Firestore, zapisuję lokalnie.`, error);
    firm.postStorageFallback = true;
    postCollectionStatus.set(firm.id, 'error');
    return false;
  }
}

// --- Modal helpers ---
function findBalanceEntry(id) {
  return getSelectedFirm(state)?.balanceEntries.find((item) => item.id === id) || null;
}

function findCompensationEntry(id) {
  return getSelectedFirm(state)?.compensationEntries?.find((item) => item.id === id) || null;
}

function ensureFirmPostCollectionsLoaded(firm) {
  if (!firm?.id) return false;
  const status = postCollectionStatus.get(firm.id);
  if (status === 'loaded') return true;
  if (status === 'loading') return false;
  if (status === 'error') return true;

  postCollectionStatus.set(firm.id, 'loading');
  loadFirmPostCollections(firm)
    .then(({ tabs, posts, deletedPostTabs, fallback }) => {
      firm.postTabs = tabs;
      firm.posts = posts;
      firm.deletedPostTabs = deletedPostTabs;
      firm.postReminderKeys = [];
      postCollectionStatus.set(firm.id, 'loaded');
      if (fallback) {
        firm.postStorageFallback = true;
      } else {
        delete firm.postStorageFallback;
      }
      persistAndFlush();
      render();
    })
    .catch((error) => {
      console.error('Nie udało się wczytać postów z Firestore:', error);
      firm.postTabs = Array.isArray(firm.postTabs) ? firm.postTabs : [
        { id: 'google-posts', name: 'Wpisy Google', frequency: 'monthly', startDate: todayKey(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
        { id: 'google-articles', name: 'Artykuly w Google', frequency: 'monthly', startDate: todayKey(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
        { id: 'social-media', name: 'Media spolecznosciowe', frequency: 'weekly', startDate: todayKey(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
      ];
      firm.posts = firm.posts || [];
      firm.postStorageFallback = true;
      postCollectionStatus.set(firm.id, 'error');
      render();
    });
  return false;
}

const POST_FREQUENCY_OPTIONS = [
  { value: 'weekly', label: 'Raz w tygodniu' },
  { value: 'biweekly', label: 'Raz na 2 tygodnie' },
  { value: 'monthly', label: 'Raz w miesiącu' },
  { value: 'irregular', label: 'Nieregularnie' },
];

const POST_STATUS_OPTIONS = [
  { value: 'scheduled', label: 'Zaplanowane' },
  { value: 'published', label: 'Opublikowane' },
];

const XLSX_CDN_URL = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

function postFrequencyLabel(value) {
  const frequency = normalizePostFrequency(value);
  return POST_FREQUENCY_OPTIONS.find((item) => item.value === frequency)?.label || 'Raz w miesiącu';
}

function isIrregularPostTab(tab) {
  return isIrregularPostFrequency(tab?.frequency);
}

function ensurePostTabSelection(firm) {
  const tabs = firm.postTabs || [];
  if (!tabs.length) {
    state.ui.activePostTabId = null;
    return null;
  }
  if (!state.ui.activePostTabId || !tabs.some((tab) => tab.id === state.ui.activePostTabId)) {
    state.ui.activePostTabId = tabs[0].id;
  }
  return state.ui.activePostTabId;
}

function postsForTab(firm, tabId) {
  return (firm.posts || [])
    .filter((post) => post.tabId === tabId)
    .sort((a, b) => {
      const statusWeight = (post) => post.status === 'scheduled' ? 0 : 1;
      const statusDiff = statusWeight(a) - statusWeight(b);
      if (statusDiff !== 0) return statusDiff;
      return String(b.publishDate || '').localeCompare(String(a.publishDate || ''));
    });
}

function splitKeywords(value) {
  return stripEmoji(String(value || ''))
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function postKeywordText(post) {
  return Array.isArray(post.keywords) ? post.keywords.join(', ') : String(post.keywords || '');
}

function uniqueTokens(tokens) {
  return Array.from(new Set(tokens)).sort();
}

function normalizeKeywordTokens(value) {
  return uniqueTokens(normalizeTopicText(stripEmoji(value)));
}

function postKeywordTokens(post) {
  return normalizeKeywordTokens(postKeywordText(post));
}

function keywordMatchScore(leftTokens, rightTokens) {
  if (!leftTokens.length || !rightTokens.length) return { common: 0, score: 0, exact: false };
  const rightSet = new Set(rightTokens);
  const common = leftTokens.filter((token) => rightSet.has(token)).length;
  return {
    common,
    score: common / Math.max(1, Math.min(leftTokens.length, rightTokens.length)),
    exact: leftTokens.length === rightTokens.length && common === leftTokens.length,
  };
}

function stripEmoji(value) {
  return String(value || '')
    .replace(/[\u{1F1E6}-\u{1F1FF}]/gu, '')
    .replace(/[\u{1F300}-\u{1FAFF}]/gu, '')
    .replace(/[\u{2600}-\u{27BF}]/gu, '')
    .replace(/[\uFE0E\uFE0F\u200D]/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function normalizePostLink(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
}

function safePostLink(value) {
  const normalized = normalizePostLink(value);
  if (!normalized) return '';
  try {
    const url = new URL(normalized);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

function postLinkLabel(value) {
  try {
    const url = new URL(normalizePostLink(value));
    const path = url.pathname && url.pathname !== '/' ? url.pathname : '';
    return `${url.hostname.replace(/^www\./, '')}${path}`;
  } catch {
    return String(value || '').trim();
  }
}

async function copyTextToClipboard(text) {
  const value = String(text || '');
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = value;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand('copy');
  textarea.remove();
}

function normalizeTopicText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 2);
}

// ---------------------------------------------------------------------------
// period filter helper
// ---------------------------------------------------------------------------

function findInvoiceGlobal(invoiceId, firmId) {
  const f = state.firms.find(function(x) { return x.id === firmId; });
  if (!f) return null;
  const inv = f.invoices.find(function(x) { return x.id === invoiceId; });
  if (!inv) return null;
  return { invoice: inv, firm: f };
}

async function openAttachmentById(id) {
  const attachment = await getAttachment(id);
  if (!attachment || !attachment.blob) {
    window.alert('Nie udalo sie odczytac pliku.');
    return;
  }
  const url = URL.createObjectURL(attachment.blob);
  window.open(url, '_blank', 'noopener,noreferrer');
  setTimeout(function() { URL.revokeObjectURL(url); }, 60000);
}

function openInvoiceDetailModal(invoice, firm) {
  const items = invoice.items || [];
  const kindLabel = invoice.kind === 'own' ? 'Wlasna' : 'Zewnetrzna';
  const paidLabel = invoice.paidBy === 'me' ? 'Oplacilem ja' : invoice.paidBy === 'client' ? 'Oplacil klient' : 'Nieoplacona';
  const itemsHtml = items.length === 0
    ? '<p style="text-align:center;color:var(--text-dim);padding:12px">Brak pozycji.</p>'
    : '<table class="data-table" style="margin:0">' +
        '<thead><tr>' +
          '<th style="width:40px">Lp.</th>' +
          '<th>Opis</th>' +
          '<th style="width:80px;text-align:right">Ilosc</th>' +
          '<th style="width:120px;text-align:right">Cena</th>' +
          '<th style="width:120px;text-align:right">Wartosc</th>' +
        '</tr></thead>' +
        '<tbody>' +
          items.map(function(item, i) {
            return '<tr>' +
              '<td>' + (i + 1) + '</td>' +
              '<td>' + escapeHtml(item.description || '-') + '</td>' +
              '<td style="text-align:right">' + (item.quantity || 1) + '</td>' +
              '<td style="text-align:right">' + formatCurrency(item.unitPrice) + '</td>' +
              '<td style="text-align:right">' + formatCurrency((item.unitPrice || 0) * (item.quantity || 1)) + '</td>' +
            '</tr>';
          }).join('') +
        '</tbody>' +
        '<tfoot style="border-top:2px solid var(--border);">' +
          '<tr>' +
            '<td colspan="4" style="text-align:right;font-weight:700">RAZEM:</td>' +
            '<td style="text-align:right;font-weight:700">' + formatCurrency(invoice.amount) + '</td>' +
          '</tr>' +
        '</tfoot>' +
      '</table>';

  const html = '<div style="display:flex;flex-direction:column;gap:12px">' +
    '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">' +
      '<div>' +
        '<strong>' + escapeHtml(invoice.number || '-') + '</strong>' +
        '<span class="kind-badge kind-' + invoice.kind + '" style="margin-left:8px">' + kindLabel + '</span>' +
      '</div>' +
      '<div style="font-size:13px;color:var(--text-dim)">' +
        escapeHtml(invoice.title || '') +
        (invoice.kind === 'external' && invoice.vendor ? ' &middot; ' + escapeHtml(invoice.vendor) : '') +
      '</div>' +
      '<div style="font-size:13px;color:var(--text-dim)">' +
        formatDate(invoice.issueDate) + ' &middot; ' + paidLabel + ' &middot; Firma: ' + escapeHtml(firmDisplayName(firm)) +
      '</div>' +
    '</div>' +
    itemsHtml +
    (invoice.notes ? '<div style="border-top:1px solid var(--border);padding-top:8px;font-size:13px;color:var(--text-dim)"><strong>Notatki:</strong> ' + escapeHtml(invoice.notes) + '</div>' : '') +
  '</div>';
  openModal('Szczegoly faktury — ' + (invoice.number || '-'), html, { wide: true });
}

function renderAllOwnInvoices() {
  // Zbierz wszystkie faktury wlasne ze wszystkich firm
  var allOwn = [];
  for (var fi = 0; fi < state.firms.length; fi++) {
    var f = state.firms[fi];
    for (var ii = 0; ii < f.invoices.length; ii++) {
      var inv = f.invoices[ii];
      if (inv.kind === 'own' && inv.status !== 'cancelled') {
        allOwn.push({ invoice: inv, firm: f });
      }
    }
  }
  allOwn.sort(function(a, b) { return (b.invoice.issueDate || '').localeCompare(a.invoice.issueDate || ''); });

  return '<div class="firm-list-page">' +
    '<div class="list-page-head">' +
      '<div>' +
        '<p class="eyebrow">Moje faktury</p>' +
        '<h1>Wszystkie faktury wlasne</h1>' +
      '</div>' +
      '<div style="font-size:13px;color:var(--text-dim)">' +
        'Lacznie: <strong>' + allOwn.length + '</strong> faktur z <strong>' + new Set(allOwn.map(function(x) { return x.firm.id; })).size + '</strong> firm' +
      '</div>' +
    '</div>' +
    (allOwn.length === 0 ?
      '<div class="empty-block"><p>Brak faktur wlasnych. Dodaj pierwsza firme i wystaw fakture.</p></div>' :
      '<div class="table-wrap">' +
        '<table class="data-table invoice-table">' +
          '<thead><tr>' +
            '<th class="col-lp">Lp.</th>' +
            '<th class="col-date">Data</th>' +
            '<th class="col-title">Tytul</th>' +
            '<th class="col-number">Nr FV</th>' +
            '<th class="col-amount">Kwota</th>' +
            '<th>Firma</th>' +
            '<th class="col-kind">Status</th>' +
            '<th class="col-actions">Akcje</th>' +
          '</tr></thead>' +
          '<tbody>' +
            allOwn.map(function(item, i) {
              var paid = item.invoice.paidBy === 'me' || item.invoice.paidBy === 'client';
              var statusLabel = paid ? (item.invoice.paidBy === 'me' ? 'Oplacona' : 'Oplac. klient') : 'Nieoplacona';
              var statusTone = paid ? 'tone-mint' : 'tone-amber';
              return '<tr>' +
                '<td class="col-lp">' + (i + 1) + '</td>' +
                '<td class="col-date">' + formatDate(item.invoice.issueDate) + '</td>' +
                '<td class="col-title"><strong>' + escapeHtml(item.invoice.title || '-') + '</strong></td>' +
                '<td class="col-number">' + escapeHtml(item.invoice.number || '-') + '</td>' +
                '<td class="col-amount">' + formatCurrency(item.invoice.amount) + '</td>' +
                '<td>' + escapeHtml(firmDisplayName(item.firm)) + '</td>' +
                '<td class="col-kind"><span class="' + statusTone + '">' + statusLabel + '</span></td>' +
                '<td class="col-actions">' +
                  '<div class="actions-dropdown">' +
                    '<button class="mini-button actions-toggle" type="button" data-action="toggle-global-actions" data-inv="' + item.invoice.id + '" data-firm="' + item.firm.id + '" title="Akcje">⋯</button>' +
                    '<div class="actions-menu" data-global-actions-menu="' + item.invoice.id + '">' +
                      '<button class="table-action-btn" type="button" data-action="preview-global-invoice" data-inv="' + item.invoice.id + '" data-firm="' + item.firm.id + '" title="Podglad faktury">' + icon('eye') + ' Podglad</button>' +
                      '<button class="table-action-btn" type="button" data-action="view-global-invoice" data-inv="' + item.invoice.id + '" data-firm="' + item.firm.id + '" title="Szczegoly">' + icon('file') + ' Szczegoly</button>' +
                      (item.invoice.attachmentIds && item.invoice.attachmentIds.length ? '<button class="table-action-btn" type="button" data-action="download-global-attachment" data-inv="' + item.invoice.id + '" data-firm="' + item.firm.id + '" title="Pobierz">' + icon('download') + ' Pobierz</button>' : '') +
                    '</div>' +
                  '</div>' +
                '</td>' +
              '</tr>';
            }).join('') +
          '</tbody>' +
        '</table>' +
      '</div>') +
    '</div>';
}

// --- Rendering ---
function historyAreaLabel(area) {
  const labels = {
    budget: 'Budżet',
    compensation: 'Wynagrodzenie',
    invoice: 'Faktura',
    wallet: 'Wpłata',
    firm: 'Klient',
    post: 'Posty',
    system: 'System',
  };
  return labels[area] || area || 'Zmiana';
}

function renderHistoryPanel(firm) {
  const entries = [...(firm.history || [])]
    .sort((a, b) => (b.at || '').localeCompare(a.at || ''))
    .slice(0, 12);
  return `
    <section class="section-band overview-panel history-panel">
      <div class="panel-head space-between">
        <div>
          <p class="eyebrow">Historia zmian</p>
          <h3>Ostatnie operacje</h3>
        </div>
      </div>
      ${entries.length === 0 ? `
        <div class="empty-block compact"><p>Brak zapisanych zmian dla tego klienta.</p></div>
      ` : `
        <div class="history-list">
          ${entries.map((entry) => `
            <article class="history-item">
              <span class="history-badge">${escapeHtml(historyAreaLabel(entry.area))}</span>
              <div>
                <strong>${escapeHtml(entry.title || 'Zmiana')}</strong>
                <span>${formatDate(entry.at)}${entry.meta?.period ? ` · ${escapeHtml(entry.meta.period)}` : ''}</span>
              </div>
              ${entry.amount === null || entry.amount === undefined ? '' : `<strong class="history-amount">${formatCurrency(entry.amount)}</strong>`}
            </article>
          `).join('')}
        </div>
      `}
    </section>
  `;
}

function renderAdBudgetEntriesPanel(firm, year) {
  const entries = (firm.adBudgetEntries || []).filter(({ date }) => date?.startsWith(year + '-'))
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  if (!entries.length) return '';
  const total = roundCurrency(entries.reduce((acc, entry) => acc + Number(entry.amount || 0), 0));

  return `
    <section class="section-band overview-panel">
      <div class="panel-head space-between">
        <div>
          <h3>Archiwalny budżet poza harmonogramem</h3>
          <p class="table-note">Suma: <strong>${formatCurrency(total)}</strong></p>
        </div>
      </div>
        <div class="table-wrap responsive-table-wrap">
          <table class="data-table responsive-table">
            <thead>
              <tr>
                <th>Data</th>
                <th>Opis</th>
                <th>Kwota</th>
                <th>Rozrachunek</th>
              </tr>
            </thead>
            <tbody>
              ${entries.map((entry) => `
                <tr>
                  <td data-label="Data">${formatDate(entry.date)}</td>
                  <td data-label="Opis">${escapeHtml(entry.description || '-')}</td>
                  <td data-label="Kwota" class="tone-mint">${formatCurrency(entry.amount)}</td>
                  <td data-label="Rozrachunek">${entry.billClient ? 'Doliczany klientowi' : 'Tylko pula reklamowa'}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
    </section>
  `;
}

function renderCompensationPaymentRow(payment, today) {
  const { dueDate, amountCents, paid, overdue } = payment;
  const formattedDate = formatDate(dueDate);
  let status = 'Nadchodząca';
  if (paid) status = 'Opłacona';
  else if (amountCents === 0) status = 'Bez płatności';
  else if (overdue) status = 'Po terminie';
  else if (dueDate === today) status = 'Termin dzisiaj';

  return `
    <tr>
      <td data-label="Termin"><time datetime="${dueDate}">${formattedDate}</time></td>
      <td data-label="Kwota"><strong>${formatCurrency(amountCents / 100)}</strong></td>
      <td data-label="Status"><span class="status-pill ${paid ? 'is-positive' : overdue ? 'is-overdue' : 'is-muted'}">${status}</span></td>
      <td data-label="Płatność">
        <label class="compensation-paid-control">
          <input type="checkbox" data-compensation-paid="${dueDate}" aria-label="Płatność z ${formattedDate} opłacona" ${paid ? 'checked' : ''} />
          <span>Opłacona</span>
        </label>
      </td>
      <td data-label="Akcje" class="table-actions">
        <button class="mini-button" type="button" data-action="edit-compensation-payment" data-date="${dueDate}" aria-label="Edytuj kwotę płatności z ${formattedDate}">${icon('edit')}</button>
      </td>
    </tr>
  `;
}

function isCompensationPeriodSelected(period, selectedMonth, today) {
  if (!selectedMonth || selectedMonth === '__all__') return true;
  if (selectedMonth === '__year__') return period.slice(0, 4) === today.slice(0, 4);
  if (selectedMonth === '__quarter__') {
    return period.slice(0, 4) === today.slice(0, 4)
      && Math.ceil(Number(period.slice(5, 7)) / 3) === Math.ceil(Number(today.slice(5, 7)) / 3);
  }
  return period === selectedMonth;
}

function renderLegacyCompensationEntries(firm, matchesPeriod) {
  const entries = firm.compensationEntries
    .filter((entry) => matchesPeriod(entry.period || monthFromDate(entry.date)))
    .sort((a, b) => b.date.localeCompare(a.date));
  if (!entries.length) return '';
  const imported = new Set(Object.values(firm.compensationPayments).map((payment) => payment.legacyEntryId));
  return `
    <details class="section-band overview-panel compensation-history">
      <summary>Dotychczasowe wpisy ręczne (${entries.length})</summary>
      <div class="table-wrap responsive-table-wrap">
        <table class="data-table responsive-table">
          <thead>
            <tr><th>Data</th><th>Okres</th><th>Opis</th><th>Kwota</th><th>Powiązanie</th></tr>
          </thead>
          <tbody>
            ${entries.map((entry) => `
              <tr>
                <td data-label="Data">${formatDate(entry.date)}</td>
                <td data-label="Okres">${entry.period ? monthLabel(entry.period) : 'Według daty'}</td>
                <td data-label="Opis"><strong>${escapeHtml(entry.title)}</strong></td>
                <td data-label="Kwota">${formatCurrency(entry.amount)}</td>
                <td data-label="Powiązanie" class="table-actions">
                  ${imported.has(entry.id) ? '<span class="status-pill is-positive">W harmonogramie</span>' : `
                    <button class="mini-button" type="button" data-action="edit-compensation" data-id="${escapeHtml(entry.id)}" aria-label="Edytuj wpis ręczny">${icon('edit')}</button>
                    <button class="mini-button tone-danger" type="button" data-action="delete-compensation" data-id="${escapeHtml(entry.id)}" aria-label="Usuń wpis ręczny">${icon('trash')}</button>
                  `}
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </details>
  `;
}

function renderCompensationPage(firm, ledger, selectedMonth) {
  const today = warsawDateKey();
  const terms = firm.compensationSchedule.at(-1);
  const payments = getCompensationPayments(firm, today, compensationUpcomingCount + 1);
  const overdue = payments.filter((payment) => payment.overdue);
  const overdueTotalCents = overdue.reduce((sum, payment) => sum + payment.amountCents, 0);
  const upcoming = payments.filter((payment) => payment.dueDate >= today);
  const pastWithoutArrears = payments.filter((payment) => payment.dueDate < today && !payment.overdue).reverse();
  const matchesPeriod = (period) => isCompensationPeriodSelected(period, selectedMonth, today);
  const visiblePayments = [...overdue, ...upcoming.slice(0, compensationUpcomingCount), ...pastWithoutArrears]
    .filter(({ period }) => matchesPeriod(period));
  const nextUnpaid = upcoming.find((payment) => !payment.paid && payment.amountCents > 0);

  return `
    <div class="firm-detail-page">
      <section class="main-area">
        ${renderFirmContextHeader(firm, ledger, selectedMonth)}
        <section class="section-band overview-panel">
          <div class="panel-head space-between">
            <div>
              <h3>Harmonogram wynagrodzeń</h3>
              ${terms ? `<p class="table-note">${compensationFrequencyLabel(terms.frequency)} · ${formatCurrency(terms.amountCents / 100)} za okres od ${formatDate(terms.startDate)}</p>` : ''}
            </div>
            <button class="primary-button" type="button" data-action="edit-compensation-schedule">${icon(terms ? 'edit' : 'plus')}${terms ? 'Zmień harmonogram' : 'Ustaw harmonogram'}</button>
          </div>
          ${terms ? `
            <div class="compensation-summary">
              ${statCard('Zaległe wynagrodzenia', formatCurrency(overdueTotalCents / 100), overdue.length ? 'rose' : 'default', `Liczba zaległych okresów: ${overdue.length}`)}
              ${statCard('Najbliższa płatność', nextUnpaid ? formatCurrency(nextUnpaid.amountCents / 100) : '—', 'default', nextUnpaid ? formatDate(nextUnpaid.dueDate) : 'Sprawdź kolejne terminy w harmonogramie')}
            </div>
          ` : '<div class="empty-block"><p>Ustaw częstotliwość, kwotę i pierwszy termin, aby wygenerować listę płatności.</p></div>'}
        </section>
        ${visiblePayments.length ? `
          <section class="section-band overview-panel">
            <div class="panel-head space-between">
              <h3>Płatności</h3>
              ${upcoming.length > compensationUpcomingCount && matchesPeriod(upcoming.at(-1).period)
                ? '<button class="ghost-button" type="button" data-action="show-more-compensation">Pokaż kolejne terminy</button>' : ''}
            </div>
            <div class="table-wrap responsive-table-wrap">
              <table class="data-table responsive-table compensation-table">
                <thead>
                  <tr><th>Termin płatności</th><th>Kwota</th><th>Status</th><th>Płatność</th><th aria-label="Akcje"></th></tr>
                </thead>
                <tbody>${visiblePayments.map((payment) => renderCompensationPaymentRow(payment, today)).join('')}</tbody>
              </table>
            </div>
          </section>
        ` : terms ? '<section class="section-band overview-panel"><div class="empty-block"><p>Brak płatności w wybranym okresie.</p></div></section>' : ''}
        ${renderLegacyCompensationEntries(firm, matchesPeriod)}
        ${renderHistoryPanel(firm)}
      </section>
    </div>
  `;
}

function renderFirmContextHeader(firm, ledger, selectedMonth) {
  const settlement = getSettlementMeta(ledger.totals.totalSettlementNet);
  const unpaidCount = (firm.invoices || []).filter((invoice) => invoice.status !== 'cancelled' && !invoice.paidBy).length;
  const selectedLabel = selectedMonth === '__all__'
    ? 'Razem'
    : selectedMonth === '__year__'
      ? 'Ten rok'
      : selectedMonth === '__quarter__'
        ? 'Ten kwartał'
        : monthLabel(selectedMonth);

  return `
    <section class="firm-context-header">
      <div class="firm-context-main">
        <button class="ghost-button compact-button" type="button" data-action="back-to-list">${icon('arrowLeft')}Klienci</button>
        <div>
          <h2>${escapeHtml(firmDisplayName(firm))}</h2>
        </div>
      </div>
      <div class="firm-context-stats">
        <span><strong>${ledger.rows.length}</strong> okresów</span>
        <span>${unpaidCount > 0 ? `<strong>${unpaidCount}</strong> faktur do opłacenia` : 'Brak zaległych faktur'}</span>
        <span><strong>${formatCurrency(settlement.amount)}</strong> ${settlement.shortLabel.toLowerCase()}</span>
        <span>${escapeHtml(selectedLabel)}</span>
      </div>
      <div class="firm-context-actions">
        <button class="ghost-button compact-button" type="button" data-action="edit-firm">${icon('edit')}Edytuj</button>
        <button class="ghost-button compact-button" type="button" data-action="issue-invoice">${icon('file')}Faktura</button>
      </div>
    </section>
  `;
}

const budgetDateFormatter = new Intl.DateTimeFormat('pl-PL', {
  day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC',
});

function budgetPeriodLabel({ startDate, endDate }) {
  const start = budgetDateFormatter.format(new Date(startDate));
  return startDate === endDate ? start : `${start} – ${budgetDateFormatter.format(new Date(endDate))}`;
}

function renderBudgetPage(firm) {
  const today = warsawDateKey();
  const currentYear = Number(today.slice(0, 4));
  const year = budgetYear ?? currentYear;
  const years = [...new Set([
    currentYear, currentYear + 1, year,
    ...Object.keys(firm.budgetSchedules).map(Number),
    ...firm.months.map(({ month }) => Number(month?.slice(0, 4))),
    ...firm.adBudgetEntries.map(({ date }) => Number(date?.slice(0, 4))),
  ])].filter((value) => value >= 1000 && value <= 9998).sort((a, b) => b - a);
  const { schedule, periods, activePeriod, annualAmountCents } = getBudgetPlan(firm, year, today);
  const expenses = getBudgetExpenses(firm, year);
  const annualSpent = getBudgetSpent(expenses);

  return `
    <div class="firm-detail-page">
      <section class="main-area">
        <section class="section-band overview-panel">
          <div class="panel-head space-between">
            <div class="firm-context-main">
              <button class="ghost-button compact-button" type="button" data-action="back-to-list">${icon('arrowLeft')}Klienci</button>
              <div>
                <h2>Budżet</h2>
                <p class="table-note">${escapeHtml(firmDisplayName(firm))}</p>
              </div>
            </div>
            <div class="budget-actions">
              <label class="month-picker">
                <select data-action="select-budget-year" aria-label="Rok budżetu">
                  ${years.map((value) => `<option value="${value}" ${value === year ? 'selected' : ''}>${value}</option>`).join('')}
                </select>
              </label>
              <button class="primary-button" type="button" data-action="edit-budget-schedule">
                ${icon(schedule ? 'edit' : 'plus')}${schedule ? 'Zmień harmonogram' : 'Ustaw harmonogram'}
              </button>
            </div>
          </div>
          <div class="compensation-summary">
            ${statCard('Budżet roczny', formatCurrency(annualAmountCents / 100))}
            ${statCard('Wykorzystano w roku', formatCurrency(annualSpent / 100))}
            ${statCard('Pozostało w roku', formatCurrency((annualAmountCents - annualSpent) / 100))}
          </div>
          ${periods.length ? `
            <div class="panel-head budget-schedule-heading">
              <div>
                <h3>Harmonogram</h3>
                ${schedule ? `<p class="table-note">${BUDGET_FREQUENCY_OPTIONS.find(({ value }) => value === schedule.frequency).label} · ${formatCurrency(schedule.amountCents / 100)} za okres</p>`
                  : '<p class="table-note">Dotychczasowe budżety miesięczne</p>'}
              </div>
            </div>
            <div class="table-wrap responsive-table-wrap">
              <table class="data-table responsive-table budget-table">
                <thead><tr><th>Okres</th><th>Budżet</th><th>Wykorzystano</th><th>Pozostało</th>${schedule ? '<th aria-label="Akcje"></th>' : ''}</tr></thead>
                <tbody>
                  ${periods.map((period) => {
                    const spent = getBudgetSpent(expenses, period);
                    const remaining = period.amountCents - spent;
                    const isUsed = spent > 0 && remaining <= 0;
                    const label = budgetPeriodLabel(period);
                    return `<tr class="${isUsed ? 'budget-period-used' : ''}" ${period === activePeriod ? 'aria-current="date"' : ''}>
                      <td data-label="Okres">
                        <strong>${label}</strong>
                        ${period === activePeriod ? '<span class="table-subline">Bieżący okres</span>' : ''}
                        ${isUsed ? '<span class="table-subline">Budżet wykorzystany</span>' : ''}
                      </td>
                      <td data-label="Budżet">${formatCurrency(period.amountCents / 100)}</td>
                      <td data-label="Wykorzystano">${formatCurrency(spent / 100)}</td>
                      <td data-label="Pozostało">${formatCurrency(remaining / 100)}</td>
                      ${schedule ? `<td data-label="Akcje" class="table-actions">
                        <button class="mini-button" type="button" data-action="edit-budget-period" data-start="${period.startDate}" aria-label="Zmień kwotę za okres ${label}">${icon('edit')}</button>
                      </td>` : ''}
                    </tr>`;
                  }).join('')}
                </tbody>
              </table>
            </div>
          ` : '<div class="empty-block"><p>Ustaw częstotliwość i kwotę, aby wygenerować harmonogram na wybrany rok.</p></div>'}
        </section>
        ${renderAdBudgetEntriesPanel(firm, year)}
        ${renderHistoryPanel(firm)}
      </section>
    </div>
  `;
}

function renderFirmDetail() {
  const firm = getSelectedFirm(state);
  if (!firm) return renderFirmList(state);
  if (state.ui.activeTab === 'posts') return renderPostsPage(firm);
  if (state.ui.activeTab === 'compensation') {
    const { ledger, selectedMonth } = ensureSelectedMonth(firm, state);
    return renderCompensationPage(firm, ledger, selectedMonth);
  }
  return renderBudgetPage(firm);
}

function renderPostTabButton(tab, isOverdue) {
  const frequency = postFrequencyLabel(tab.frequency);
  const meta = isIrregularPostTab(tab) ? frequency : `${frequency} od ${formatDate(tab.startDate)}`;
  return `
    <article class="post-tab-card ${state.ui.activePostTabId === tab.id ? 'is-active' : ''} ${isOverdue ? 'is-overdue' : ''}">
      <button class="post-tab-main" type="button" data-action="select-post-tab" data-id="${escapeHtml(tab.id)}" aria-pressed="${state.ui.activePostTabId === tab.id}">
        <span class="post-tab-title">${escapeHtml(tab.name)}</span>
        <span class="post-tab-meta">${escapeHtml(meta)}</span>
      </button>
      <button class="icon-button" type="button" data-action="edit-post-tab" data-id="${escapeHtml(tab.id)}" aria-label="Ustawienia podzakładki ${escapeHtml(tab.name)}">${icon('edit')}</button>
    </article>
  `;
}

function renderPostCard(post) {
  const preview = String(post.content || '').trim();
  const shortPreview = preview.length > 80 ? `${preview.slice(0, 80)}...` : preview;
  const postLink = safePostLink(post.link);
  return `
    <article class="post-card">
      <div class="post-card-top">
        <div>
          <span class="status-pill ${post.status === 'published' ? 'is-positive' : 'is-muted'}">
            ${post.status === 'published' ? 'Opublikowane' : 'Zaplanowane'}
          </span>
          ${post.status !== 'published' && post.isCreated ? '<span class="status-pill is-created">Utworzone</span>' : ''}
          <h4>${escapeHtml(post.title || 'Bez tytulu')}</h4>
        </div>
        <span class="post-date">${formatDate(post.publishDate)}</span>
      </div>
      <p class="post-preview">${escapeHtml(shortPreview || 'Brak tresci.')}</p>
      ${postLink ? `<a class="post-link-pill" href="${escapeHtml(postLink)}" target="_blank" rel="noopener noreferrer">${icon('link')}<span>${escapeHtml(postLinkLabel(post.link))}</span></a>` : ''}
      ${post.keywords?.length ? `<div class="keyword-row">${post.keywords.map((keyword) => `<span>${escapeHtml(keyword)}</span>`).join('')}</div>` : ''}
      <div class="post-card-actions">
        ${post.status !== 'published' && !post.isCreated ? `<button class="created-post-button" type="button" data-action="mark-post-created" data-id="${post.id}">${icon('check')}UTWORZONE</button>` : ''}
        ${post.status !== 'published' ? `<button class="publish-post-button" type="button" data-action="publish-post" data-id="${post.id}">${icon('cloud-check')}OPUBLIKUJ</button>` : ''}
        <button class="ghost-button" type="button" data-action="preview-post" data-id="${post.id}">${icon('eye')}Podgląd</button>
        <button class="ghost-button" type="button" data-action="edit-post" data-id="${post.id}">${icon('edit')}Edytuj</button>
        <button class="ghost-button tone-danger" type="button" data-action="delete-post" data-id="${post.id}">${icon('trash')}Usuń</button>
      </div>
    </article>
  `;
}

function renderPostMonths(slots, today) {
  const months = new Map();
  for (const slot of slots) {
    const month = slot.date.slice(0, 7);
    if (!months.has(month)) months.set(month, []);
    months.get(month).push(slot);
  }
  const groups = [...months].map(([month, items]) => ({
    month, items, filled: items.filter((slot) => slot.title).length,
  }));
  groups.sort((a, b) => Number(a.filled === a.items.length) - Number(b.filled === b.items.length));
  return groups.map(({ month, items, filled }) => {
    const complete = filled === items.length;
    return `
      <section data-month="${month}" class="post-month ${complete ? 'is-complete' : ''}">
        <h4>${monthLabel(month)} <span data-post-month-status>${complete ? 'Wykonany' : `${filled}/${items.length}`}</span></h4>
        ${items.map(({ date, title }) => `
          <label class="field post-slot ${!title && date < today ? 'is-overdue' : ''}">
            <span>${formatDate(date)}${!title && date < today ? ' · po terminie' : ''}</span>
            <input type="text" name="${date}" value="${escapeHtml(title)}" placeholder="Tytuł publikacji">
            <small class="post-slot-error" role="status"></small>
          </label>
        `).join('')}
      </section>
    `;
  }).join('');
}

function renderIrregularPostRow(post) {
  return `
    <div class="irregular-post-row" data-id="${escapeHtml(post?.id || uid())}" ${post ? '' : 'data-draft'}>
      <label class="field">
        <span>Tytuł publikacji</span>
        <input type="text" name="title" value="${escapeHtml(post?.title || '')}" placeholder="Wpisz tytuł">
      </label>
      <label class="field">
        <span>Data (opcjonalnie)</span>
        <input type="date" name="publishDate" min="1000-01-01" max="9999-12-31" value="${escapeHtml(post?.publishDate || '')}">
      </label>
      ${post?.content || post?.link || post?.keywords?.length ? `
        <div><button class="ghost-button" type="button" data-action="preview-post" data-id="${escapeHtml(post.id)}">${icon('eye')}Podgląd</button></div>
      ` : ''}
      <small class="post-slot-error" role="status"></small>
    </div>
  `;
}

function renderPostsPage(firm) {
  if (!ensureFirmPostCollectionsLoaded(firm)) {
    return '<section class="section-band posts-panel"><p>Ładowanie danych postów…</p></section>';
  }

  const today = postTodayKey();
  const activeTabId = ensurePostTabSelection(firm);
  const tabs = firm.postTabs || [];
  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  const overdue = overduePostTabs(firm, today);
  const currentYear = Number(today.slice(0, 4));
  const year = postYear ?? currentYear;
  const posts = activeTab ? postsForTab(firm, activeTab.id) : [];
  const slots = activeTab ? postSlots(activeTab, posts, `${year}-01-01`, `${year}-12-31`) : [];
  const currentMonth = today.slice(0, 7);
  const pastSlots = slots.filter(({ date }) => date.slice(0, 7) < currentMonth);
  const upcomingSlots = slots.filter(({ date }) => date.slice(0, 7) >= currentMonth);
  const pastMonthCount = new Set(pastSlots.map(({ date }) => date.slice(0, 7))).size;
  const irregular = activeTab && isIrregularPostTab(activeTab);
  const irregularPosts = irregular ? posts.filter((post) =>
    (String(post.title || '').trim() || isOpenIrregularPost(post)) && String(post.publishDate || post.publicationYear).slice(0, 4) === String(year)) : [];
  const assignedPosts = new Set([...slots.map((slot) => slot.post), ...irregularPosts]);
  const archive = posts.filter((post) =>
    String(post.slotDate || post.publishDate || post.publicationYear).slice(0, 4) === String(year)
    && !assignedPosts.has(post)
    && (!irregular || post.content || post.link || post.keywords?.length));

  return `
    <div class="firm-detail-page posts-page">
      <div class="main-area">
        ${firm.postStorageFallback ? `
          <section class="section-band posts-panel post-storage-warning">
            <strong>Posty działają w trybie lokalnym</strong>
            <span>Dane w Firestore są niedostępne. Widok korzysta z danych zapisanych w stanie klienta.</span>
          </section>
        ` : ''}
        <section class="section-band posts-header">
          <div class="section-head">
            <div>
              <p class="eyebrow">Posty</p>
              <h3>Harmonogram publikacji</h3>
            </div>
            <div class="posts-actions">
              <button class="ghost-button" type="button" data-action="import-posts">${icon('upload')}Import CSV / Excel</button>
              <button class="ghost-button" type="button" data-action="export-posts-csv">${icon('download')}CSV</button>
              <button class="ghost-button" type="button" data-action="export-posts-excel">${icon('download')}Excel</button>
              <button class="primary-button" type="button" data-action="add-post-tab">${icon('plus')}Dodaj podzakładkę</button>
            </div>
          </div>
          <div class="post-tabs-grid">${tabs.map((tab) => renderPostTabButton(tab, overdue.includes(tab))).join('')}</div>
        </section>
        ${activeTab ? `
          <section class="section-band posts-panel">
            <div class="section-head">
              <h3>${escapeHtml(activeTab.name)}</h3>
              <div class="posts-actions" role="group" aria-label="Rok harmonogramu">
                <button class="ghost-button" type="button" data-action="post-year" data-year="${year - 1}" aria-label="Poprzedni rok" ${year <= 1000 ? 'disabled' : ''}>‹</button>
                <strong>${year}</strong>
                <button class="ghost-button" type="button" data-action="post-year" data-year="${year + 1}" aria-label="Następny rok" ${year >= 9999 ? 'disabled' : ''}>›</button>
                ${year !== currentYear ? `<button class="ghost-button" type="button" data-action="post-year" data-year="${currentYear}">Bieżący rok</button>` : ''}
              </div>
            </div>
            ${irregular ? `
              <div class="post-schedule" id="irregularPosts" data-tab-id="${escapeHtml(activeTab.id)}" data-year="${year}">
                <p>Wpisz tytuł lub ustaw datę. O terminie bez tytułu przypomnimy e-mailem.</p>
                <div class="irregular-post-rows">
                  ${irregularPosts.map(renderIrregularPostRow).join('')}
                  ${renderIrregularPostRow()}
                </div>
              </div>
            ` : slots.length ? `
              <div class="post-schedule" id="postSchedule" data-tab-id="${escapeHtml(activeTab.id)}" data-year="${year}">
                <p>Tytuł zapisuje się automatycznie po opuszczeniu pola. Puste pole oznacza brak publikacji.</p>
                ${upcomingSlots.length ? `<div class="post-months">${renderPostMonths(upcomingSlots, today)}</div>` : ''}
                ${pastMonthCount ? `
                  <details class="post-past-months">
                    <summary>Minione miesiące (${pastMonthCount})</summary>
                    <div class="post-months">${renderPostMonths(pastSlots, today)}</div>
                  </details>
                ` : ''}
              </div>
            ` : '<p>Brak terminów w tym roku.</p>'}
            ${archive.length ? `
              <details>
                <summary>Wpisy poza harmonogramem (${archive.length})</summary>
                <div class="post-list">${archive.map((post) => renderPostCard(post)).join('')}</div>
              </details>
            ` : ''}
          </section>
        ` : '<p>Dodaj podzakładkę, aby ustawić harmonogram.</p>'}
      </div>
    </div>
  `;
}

function refreshPostMonth(input) {
  const month = input.closest('.post-month');
  const months = month.parentElement;
  const fields = [...month.querySelectorAll('input')];
  const filled = fields.filter((field) => field.defaultValue).length;
  const complete = filled === fields.length;
  const overdue = !input.defaultValue && input.name < postTodayKey();
  const slot = input.closest('.post-slot');
  slot.classList.toggle('is-overdue', overdue);
  slot.querySelector('span').textContent = `${formatDate(input.name)}${overdue ? ' · po terminie' : ''}`;
  month.classList.toggle('is-complete', complete);
  month.querySelector('[data-post-month-status]').textContent = complete ? 'Wykonany' : `${filled}/${fields.length}`;

  const ordered = [...months.children].sort((a, b) =>
    Number(a.classList.contains('is-complete')) - Number(b.classList.contains('is-complete'))
    || a.dataset.month.localeCompare(b.dataset.month));
  const focusedMonth = document.activeElement?.closest('.post-month');
  // Keep the focused field in the DOM while moving the surrounding months.
  const anchor = ordered.indexOf(focusedMonth);
  if (anchor === -1) {
    months.append(...ordered);
  } else {
    for (const item of ordered.slice(0, anchor)) months.insertBefore(item, focusedMonth);
    for (const item of ordered.slice(anchor + 1).reverse()) months.insertBefore(item, focusedMonth.nextSibling);
  }
}

async function savePostTitle(firmId, tabId, date, title) {
  const firm = state.firms.find((item) => item.id === firmId);
  const tab = firm?.postTabs.find((item) => item.id === tabId);
  if (!tab) return;
  const slot = postSlots(tab, firm.posts || [], date, date)[0];
  if (!slot || title === slot.title) return;
  const now = new Date().toISOString();
  const post = {
    ...slot.post,
    id: slot.post?.id || `slot-${tabId}-${date}`,
    tabId,
    slotDate: date,
    publishDate: slot.post?.publishDate || date,
    publicationYear: '',
    status: 'published',
    isCreated: false,
    title,
    createdAt: slot.post?.createdAt || now,
    updatedAt: now,
  };

  await persistPostEdit(firm, post);
}

async function persistPostEdit(firm, post) {
  await tryPostCloudWrite(firm, () => savePostDoc(firm, post), 'Zapis publikacji');
  const currentFirm = state.firms.find((item) => item.id === firm.id);
  if (!currentFirm?.postTabs.some((item) => item.id === post.tabId)) return;
  currentFirm.posts = [...(currentFirm.posts || []).filter((item) => item.id !== post.id), post];
  currentFirm.updatedAt = post.updatedAt;
  if (firm.postStorageFallback) currentFirm.postStorageFallback = true;
  persist();
}

function enqueuePostWrite(firmId, write) {
  const save = (postTitleSaves.get(firmId) || Promise.resolve()).then(write);
  postTitleSaves.set(firmId, save);
  void save.finally(() => {
    if (postTitleSaves.get(firmId) === save) postTitleSaves.delete(firmId);
  });
}

function queueIrregularPostSave(row, firmId) {
  const titleField = row.querySelector('[name="title"]');
  const dateField = row.querySelector('[name="publishDate"]');
  const title = titleField.value.trim();
  const publishDate = dateField.value;
  const error = row.querySelector('.post-slot-error');
  if (!dateField.validity.valid) {
    error.textContent = 'Podaj prawidłową datę publikacji.';
    return;
  }
  error.textContent = '';
  if (!title && !publishDate && row.hasAttribute('data-draft')) return;
  const { tabId, year } = row.closest('#irregularPosts').dataset;
  const { id } = row.dataset;
  const previous = requestedPostTitles.get(row);
  if (title === (previous?.title ?? titleField.defaultValue) &&
      publishDate === (previous?.publishDate ?? dateField.defaultValue)) return;
  const request = { title, publishDate };
  requestedPostTitles.set(row, request);
  if (row.hasAttribute('data-draft')) {
    row.removeAttribute('data-draft');
    row.parentElement.insertAdjacentHTML('beforeend', renderIrregularPostRow());
  }

  enqueuePostWrite(firmId, async () => {
    try {
      const firm = state.firms.find((item) => item.id === firmId);
      if (!firm?.postTabs.some((tab) => tab.id === tabId && isIrregularPostTab(tab))) return;
      const existing = firm.posts.find((post) => post.id === id);
      const now = new Date().toISOString();
      await persistPostEdit(firm, {
        ...existing,
        id,
        tabId,
        title,
        publishDate,
        publicationYear: publishDate ? '' : year,
        status: title ? 'published' : 'scheduled',
        isCreated: false,
        createdAt: existing?.createdAt || now,
        updatedAt: now,
      });
      refreshPostAlerts(firmId);
      titleField.defaultValue = title;
      dateField.defaultValue = publishDate;
      if (requestedPostTitles.get(row) === request && !row.contains(document.activeElement) &&
          ((!title && !publishDate) || (publishDate && publishDate.slice(0, 4) !== year))) row.remove();
    } catch (err) {
      console.error(err);
      error.textContent = 'Zapis się nie udał. Wejdź w pole i opuść je, aby ponowić próbę.';
    } finally {
      if (requestedPostTitles.get(row) === request) requestedPostTitles.delete(row);
    }
  });
}

function refreshPostAlerts(firmId) {
  const currentFirm = getSelectedFirm(state);
  if (currentFirm?.id !== firmId) return;
  const topbarButton = document.querySelector('[data-action="switch-firm-tab"][data-tab="posts"]');
  applyPostAlertState(topbarButton, currentFirm);
  const overdueIds = new Set(overduePostTabs(currentFirm).map((tab) => tab.id));
  for (const button of document.querySelectorAll('[data-action="select-post-tab"]')) {
    button.closest('.post-tab-card').classList.toggle('is-overdue', overdueIds.has(button.dataset.id));
  }
  return true;
}

function queuePostTitleSave(input, schedule, firm) {
  const title = input.value.trim();
  const date = input.name;
  const { tabId, year } = schedule.dataset;
  if (title === (requestedPostTitles.get(input)?.title ?? input.defaultValue)) return;
  const request = { title };
  requestedPostTitles.set(input, request);
  const error = input.closest('.post-slot').querySelector('.post-slot-error');
  input.setAttribute('aria-busy', 'true');

  enqueuePostWrite(firm.id, async () => {
    try {
      await savePostTitle(firm.id, tabId, date, title);
      if (!refreshPostAlerts(firm.id)) return;
      const currentSchedule = document.getElementById('postSchedule');
      if (currentSchedule?.dataset.tabId !== tabId || currentSchedule.dataset.year !== year) return;
      const field = currentSchedule.querySelector(`input[name="${date}"]`);
      if (!field) return;
      if (field.value === field.defaultValue || field.value.trim() === title) field.value = title;
      field.defaultValue = title;
      field.removeAttribute('aria-invalid');
      field.closest('.post-slot').querySelector('.post-slot-error').textContent = '';
      refreshPostMonth(field);
    } catch (err) {
      console.error(err);
      error.textContent = 'Zapis się nie udał. Wejdź w pole i opuść je, aby ponowić próbę.';
      input.setAttribute('aria-invalid', 'true');
    } finally {
      if (requestedPostTitles.get(input) === request) {
        requestedPostTitles.delete(input);
        input.removeAttribute('aria-busy');
      }
    }
  });
}

// --- Modals ---

function findPostTab(id) {
  return getSelectedFirm(state)?.postTabs.find((tab) => tab.id === id) || null;
}

function findPost(id) {
  return getSelectedFirm(state)?.posts.find((post) => post.id === id) || null;
}

function openPostTabModal(existing = null) {
  const firm = getSelectedFirm(state);
  if (!firm) return;

  openModal(existing ? 'Edytuj podzakladke' : 'Dodaj podzakladke', `
    <form id="postTabForm" class="form-grid">
      ${labeledInput({ name: 'name', label: 'Nazwa', value: existing?.name || '', placeholder: 'Np. Wpisy Google', required: true })}
      ${labeledInput({ name: 'frequency', label: 'Częstotliwość', type: 'select', value: normalizePostFrequency(existing?.frequency), options: POST_FREQUENCY_OPTIONS })}
      ${labeledInput({ name: 'startDate', label: 'Data pierwszego terminu', type: 'date', value: existing?.startDate || postTodayKey(), required: true })}
      <div class="modal-actions ${existing ? 'is-split' : ''}">
        ${existing ? '<button class="ghost-button tone-danger" type="button" id="deletePostTabButton">Usun z wpisami</button>' : '<span></span>'}
        <div class="modal-actions-group">
          <button class="ghost-button" type="button" data-action="close-modal">Anuluj</button>
          <button class="primary-button" type="submit">${existing ? 'Zapisz' : 'Dodaj'}</button>
        </div>
      </div>
    </form>
  `);

  document.getElementById('deletePostTabButton')?.addEventListener('click', async () => {
    if (!existing) return;
    if (!confirm(`Usunac podzakladke "${existing.name}" razem ze wszystkimi wpisami?`)) return;
    await tryPostCloudWrite(firm, () => deletePostTabDoc(firm, existing.id), 'Usuwanie podzakładki postów');
    markPostTabDeleted(firm, existing.id);
    firm.updatedAt = new Date().toISOString();
    state.ui.activePostTabId = firm.postTabs[0]?.id || null;
    persistAndFlush();
    closeModal();
    render();
  });

  document.getElementById('postTabForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const now = new Date().toISOString();
    const tab = {
      id: existing?.id || uid(),
      name: String(data.get('name') || '').trim(),
      frequency: normalizePostFrequency(data.get('frequency')),
      startDate: String(data.get('startDate') || postTodayKey()),
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
    if (!tab.name || !isPostDate(tab.startDate)) {
      alert('Podaj nazwę i prawidłową datę pierwszego terminu.');
      return;
    }
    await tryPostCloudWrite(firm, () => savePostTabDoc(firm, tab), 'Zapis podzakładki postów');
    firm.postTabs = existing
      ? (firm.postTabs || []).map((item) => item.id === tab.id ? tab : item)
      : [...(firm.postTabs || []), tab];
    firm.updatedAt = now;
    state.ui.activePostTabId = tab.id;
    persistAndFlush();
    closeModal();
    render();
  });
}

function openPostModal(existing = null, template = null) {
  const firm = getSelectedFirm(state);
  if (!firm) return;
  const activeTabId = ensurePostTabSelection(firm);
  if (!activeTabId) return;
  const source = existing || template || {};

  openModal(existing ? 'Edytuj wpis' : 'Dodaj wpis', `
    <form id="postForm" class="form-grid post-form">
      ${labeledInput({ name: 'tabId', label: 'Podzakladka', type: 'select', value: source.tabId || activeTabId, options: (firm.postTabs || []).map((tab) => ({ value: tab.id, label: tab.name })) })}
      ${labeledInput({ name: 'status', label: 'Status', type: 'select', value: source.status || 'scheduled', options: POST_STATUS_OPTIONS })}
      ${labeledInput({ name: 'publishDate', label: 'Data', type: 'date', value: source.publishDate || todayKey(), required: true })}
      ${labeledInput({ name: 'title', label: 'Tytul', value: source.title || '', required: true })}
      ${labeledInput({ name: 'link', label: 'Link', value: source.link || '', placeholder: 'https://adres-strony.pl/wpis' })}
      <label class="field field-span-2">
        <span>Tresc artykulu</span>
        <textarea name="content" rows="10" placeholder="Wklej lub opisz tresc materialu">${escapeHtml(source.content || '')}</textarea>
      </label>
      <label class="field field-span-2">
        <span>Slowa kluczowe</span>
        <input name="keywords" value="${escapeHtml(postKeywordText(source))}" placeholder="fraza 1, fraza 2, fraza 3" />
      </label>
      ${modalActions(existing ? 'Zapisz wpis' : 'Dodaj wpis')}
    </form>
  `);

  const form = document.getElementById('postForm');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const now = new Date().toISOString();
    const link = normalizePostLink(data.get('link'));
    if (link && !safePostLink(link)) {
      alert('Podaj poprawny link zaczynający się od http:// albo https://.');
      return;
    }
    const post = {
      id: existing?.id || uid(),
      tabId: String(data.get('tabId') || activeTabId),
      status: String(data.get('status') || 'scheduled') === 'published' ? 'published' : 'scheduled',
      isCreated: String(data.get('status') || 'scheduled') === 'published' ? false : Boolean(existing?.isCreated),
      slotDate: existing?.slotDate || '',
      publishDate: String(data.get('publishDate') || todayKey()),
      title: String(data.get('title') || '').trim(),
      link,
      content: String(data.get('content') || '').trim(),
      keywords: splitKeywords(data.get('keywords')),
      dismissedSimilarSignatures: existing?.dismissedSimilarSignatures || [],
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    await tryPostCloudWrite(firm, () => savePostDoc(firm, post), 'Zapis wpisu');
    firm.posts = [
      ...(firm.posts || []).filter((item) => item.id !== post.id),
      post,
    ];
    firm.updatedAt = now;
    state.ui.activePostTabId = post.tabId;
    persistAndFlush();
    closeModal();
    render();
  });
}

function openPostPreview(post) {
  if (!post) return;
  const tab = findPostTab(post.tabId);
  const postLink = safePostLink(post.link);
  openModal('Podglad wpisu', `
    <div class="post-preview-modal" data-preview-post-id="${escapeHtml(post.id)}">
      <p class="eyebrow">${escapeHtml(tab?.name || 'Posty')}</p>
      <div class="post-preview-copy-row">
        <h3>${escapeHtml(post.title || 'Bez tytulu')}</h3>
        <button class="ghost-button post-copy-button" type="button" data-action="copy-post-preview-field" data-id="${escapeHtml(post.id)}" data-copy-field="title">${icon('copy')}Kopiuj tytuł</button>
      </div>
      <div class="post-preview-meta">
        <span>${post.status === 'published' ? 'Opublikowane' : 'Zaplanowane'}</span>
        <span>${formatDate(post.publishDate)}</span>
      </div>
      ${post.keywords?.length ? `<div class="keyword-row">${post.keywords.map((keyword) => `<span>${escapeHtml(keyword)}</span>`).join('')}</div>` : ''}
      ${postLink ? `<a class="post-link-pill" href="${escapeHtml(postLink)}" target="_blank" rel="noopener noreferrer">${icon('link')}<span>${escapeHtml(postLinkLabel(post.link))}</span></a>` : ''}
      <div class="post-preview-copy-row">
        <strong>Treść</strong>
        <button class="ghost-button post-copy-button" type="button" data-action="copy-post-preview-field" data-id="${escapeHtml(post.id)}" data-copy-field="content">${icon('copy')}Kopiuj treść</button>
      </div>
      <div class="post-full-content">${escapeHtml(post.content || 'Brak tresci.').replace(/\n/g, '<br>')}</div>
    </div>
  `);
}

function postExportRows(firm) {
  const tabs = firm.postTabs || [];
  const rows = [];
  for (const tab of tabs) {
    const posts = postsForTab(firm, tab.id);
    if (!posts.length) {
      rows.push({
        firma_id: firm.id || '',
        firma_nazwa: stripEmoji(firmDisplayName(firm)),
        podzakladka: tab.name,
        podzakladka_id: tab.id,
        czestotliwosc: tab.frequency,
        data_poczatkowa: tab.startDate,
        status: '',
        utworzone: '',
        data: '',
        rok: '',
        termin: '',
        tytul: '',
        id: '',
        link: '',
        tresc: '',
        slowa_kluczowe: '',
        pominiete_podobienstwa: '',
      });
      continue;
    }
    for (const post of posts) {
      rows.push({
        firma_id: firm.id || '',
        firma_nazwa: stripEmoji(firmDisplayName(firm)),
        podzakladka: tab.name,
        podzakladka_id: tab.id,
        czestotliwosc: tab.frequency,
        data_poczatkowa: tab.startDate,
        status: post.status,
        utworzone: post.status !== 'published' && post.isCreated ? 'tak' : '',
        data: post.publishDate,
        rok: post.publicationYear || '',
        termin: post.slotDate || '',
        tytul: post.title,
        id: post.id || '',
        link: stripEmoji(post.link || ''),
        tresc: stripEmoji(post.content),
        slowa_kluczowe: stripEmoji(postKeywordText(post)),
        pominiete_podobienstwa: JSON.stringify(post.dismissedSimilarSignatures || []),
      });
    }
  }
  return rows;
}

function downloadBlob(filename, content, type) {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvEscape(value) {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

function exportPostsCsv() {
  const firm = getSelectedFirm(state);
  if (!firm) return;
  const headers = ['firma_id', 'firma_nazwa', 'podzakladka', 'podzakladka_id', 'czestotliwosc', 'data_poczatkowa', 'status', 'utworzone', 'data', 'rok', 'termin', 'tytul', 'id', 'link', 'tresc', 'slowa_kluczowe', 'pominiete_podobienstwa'];
  const rows = postExportRows(firm);
  const csv = '\ufeff' + [
    headers.join(','),
    ...rows.map((row) => headers.map((key) => csvEscape(row[key])).join(',')),
  ].join('\n');
  downloadBlob(`posty-${firmDisplayName(firm) || 'firma'}.csv`, csv, 'text/csv;charset=utf-8');
}

function exportPostsExcelFallback(firm) {
  const headers = ['Firma ID', 'Firma nazwa', 'Podzakladka', 'Podzakladka_id', 'Czestotliwosc', 'Data poczatkowa', 'Status', 'Utworzone', 'Data', 'Rok', 'Termin', 'Tytul', 'ID', 'Link', 'Tresc', 'Slowa kluczowe', 'Pominiete podobienstwa'];
  const keys = ['firma_id', 'firma_nazwa', 'podzakladka', 'podzakladka_id', 'czestotliwosc', 'data_poczatkowa', 'status', 'utworzone', 'data', 'rok', 'termin', 'tytul', 'id', 'link', 'tresc', 'slowa_kluczowe', 'pominiete_podobienstwa'];
  const rows = postExportRows(firm);
  const html = `
    <html><head><meta charset="utf-8"></head><body>
      <table>
        <thead><tr>${headers.map((header) => `<th>${escapeHtml(header)}</th>`).join('')}</tr></thead>
        <tbody>${rows.map((row) => `<tr>${keys.map((key) => `<td>${escapeHtml(row[key])}</td>`).join('')}</tr>`).join('')}</tbody>
      </table>
    </body></html>
  `;
  downloadBlob(`posty-${firmDisplayName(firm) || 'firma'}.xls`, html, 'application/vnd.ms-excel;charset=utf-8');
}

function loadXlsxLibrary() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = XLSX_CDN_URL;
    script.async = true;
    script.onload = () => resolve(window.XLSX);
    script.onerror = reject;
    document.head.appendChild(script);
  });
}

async function exportPostsExcel() {
  const firm = getSelectedFirm(state);
  if (!firm) return;
  try {
    const XLSX = await loadXlsxLibrary();
    const worksheet = XLSX.utils.json_to_sheet(postExportRows(firm));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Posty');
    XLSX.writeFile(workbook, `posty-${firmDisplayName(firm) || 'firma'}.xlsx`);
  } catch (err) {
    console.warn('XLSX export fallback:', err);
    exportPostsExcelFallback(firm);
  }
}

function parseCsv(text) {
  const headerLine = String(text || '').split(/\r?\n/, 1)[0] || '';
  const delimiter = (headerLine.match(/;/g) || []).length > (headerLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const next = text[i + 1];
    if (char === '"' && quoted && next === '"') {
      cell += '"';
      i += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === delimiter && !quoted) {
      row.push(cell);
      cell = '';
    } else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && next === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }
  row.push(cell);
  if (row.some((value) => value !== '')) rows.push(row);
  return rows;
}

function rowsToPostImport(records) {
  if (!records.length) return [];
  const headers = records[0].map((header) => String(header || '').replace(/^\ufeff/, '').trim().toLowerCase());
  return records.slice(1).map((row) => {
    const obj = {};
    headers.forEach((header, index) => {
      obj[header] = row[index] || '';
    });
    return obj;
  });
}

function importRowValue(row, keys) {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== '') {
      return row[key];
    }
  }
  return '';
}

function importTextValue(row, keys) {
  return stripEmoji(importRowValue(row, keys));
}

function normalizeImportName(value) {
  return stripEmoji(value).toLowerCase().replace(/\s+/g, ' ');
}

function validatePostImportOwner(firm, rows) {
  const firmIds = Array.from(new Set(rows
    .map((row) => String(importRowValue(row, ['firma_id', 'firma id', 'firm_id', 'id firmy']) || '').trim())
    .filter(Boolean)));
  const firmNames = Array.from(new Set(rows
    .map((row) => String(importRowValue(row, ['firma_nazwa', 'firma nazwa', 'firm_name', 'nazwa firmy']) || '').trim())
    .filter(Boolean)));
  const currentName = firmDisplayName(firm);

  if (firmIds.some((firmId) => firmId !== firm.id)) {
    const source = firmNames[0] ? `"${firmNames[0]}"` : `ID: ${firmIds[0]}`;
    alert(`Ten plik wygląda na eksport dla innej firmy (${source}). Jesteś teraz w firmie "${currentName}". Import został przerwany.`);
    return false;
  }

  if (!firmIds.length) {
    if (firmNames.length && !firmNames.some((name) => normalizeImportName(name) === normalizeImportName(currentName))) {
      return confirm(`Ten plik nie ma technicznego ID firmy, ale nazwa w pliku to "${firmNames[0]}", a obecna firma to "${currentName}". Czy na pewno chcesz kontynuować import?`);
    }
    return confirm(`Ten plik nie ma technicznego ID firmy, więc nie mogę w 100% potwierdzić, że należy do "${currentName}". Kontynuować import?`);
  }

  return true;
}

function dismissedSimilarSignaturesFromImport(value, fallback = []) {
  if (Array.isArray(value)) return value.map((item) => String(item || '').trim()).filter(Boolean);
  const raw = String(value || '').trim();
  if (!raw) return [...fallback];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map((item) => String(item || '').trim()).filter(Boolean);
  } catch (_) {
    // Keep compatibility with hand-edited sheets.
  }
  return raw
    .split(/\s*;;\s*|\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeImportedContentKey(value) {
  return normalizeTopicText(stripEmoji(value)).slice(0, 24).join(' ');
}

function importBooleanValue(value, fallback = false) {
  const raw = String(value ?? '').trim().toLowerCase();
  if (!raw) return Boolean(fallback);
  return ['1', 'true', 'tak', 'yes', 'utworzone', 'utworzony'].includes(raw);
}

function findImportedPostMatches(firm, tabId, rowPostId, publishDate, content = '', keywords = []) {
  const posts = firm.posts || [];
  const byId = rowPostId ? posts.find((post) => post.id === rowPostId) : null;
  if (byId) return [byId];
  const dateKey = String(publishDate || '').slice(0, 10);
  const contentKey = normalizeImportedContentKey(content);
  const keywordTokens = normalizeKeywordTokens(Array.isArray(keywords) ? keywords.join(', ') : keywords);
  const matches = posts.filter((post) => {
    const postDateKey = String(post.publishDate || '').slice(0, 10);
    const postContentKey = normalizeImportedContentKey(post.content);
    const keywordMatch = keywordMatchScore(keywordTokens, postKeywordTokens(post));
    if (keywordMatch.common && (keywordMatch.exact || keywordMatch.score >= 0.8) && dateKey && postDateKey === dateKey) return true;
    if (keywordMatch.common && (keywordMatch.exact || keywordMatch.score >= 0.8) && contentKey && postContentKey === contentKey) return true;
    return false;
  });

  const uniqueMatches = [...(byId ? [byId] : []), ...matches]
    .filter((post, index, list) => list.findIndex((item) => item.id === post.id) === index);

  return uniqueMatches.sort((a, b) => {
    if (byId) {
      if (a.id === byId.id) return -1;
      if (b.id === byId.id) return 1;
    }
    const aSameTab = a.tabId === tabId ? 1 : 0;
    const bSameTab = b.tabId === tabId ? 1 : 0;
    if (aSameTab !== bSameTab) return bSameTab - aSameTab;
    const aSameDate = String(a.publishDate || '').slice(0, 10) === dateKey ? 1 : 0;
    const bSameDate = String(b.publishDate || '').slice(0, 10) === dateKey ? 1 : 0;
    return bSameDate - aSameDate;
  });
}

function normalizeImportCompareValue(value) {
  return String(value ?? '').replace(/\r\n/g, '\n').trim();
}

function normalizeImportCompareList(value) {
  return (Array.isArray(value) ? value : [])
    .map((item) => normalizeImportCompareValue(item))
    .filter(Boolean)
    .sort();
}

function sameImportList(left, right) {
  const leftList = normalizeImportCompareList(left);
  const rightList = normalizeImportCompareList(right);
  return leftList.length === rightList.length && leftList.every((item, index) => item === rightList[index]);
}

function shortImportValue(value, maxLength = 180) {
  const text = normalizeImportCompareValue(value).replace(/\s+/g, ' ');
  if (!text) return 'puste';
  return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
}

function importFieldChangeDetail(label, oldValue, newValue) {
  const oldText = normalizeImportCompareValue(oldValue);
  const newText = normalizeImportCompareValue(newValue);
  return {
    label,
    before: label === 'link' ? `${oldText.length} znaków` : shortImportValue(oldText),
    after: label === 'link' ? `${newText.length} znaków` : shortImportValue(newText),
    meta: label === 'treść' ? `${oldText.length} -> ${newText.length} znaków` : '',
  };
}

function importKeywordChangeDetail(oldKeywords, newKeywords) {
  const oldList = normalizeImportCompareList(oldKeywords);
  const newList = normalizeImportCompareList(newKeywords);
  return {
    label: 'słowa kluczowe',
    before: oldList.join(', ') || 'puste',
    after: newList.join(', ') || 'puste',
    meta: `${oldList.length} -> ${newList.length}`,
  };
}

function postImportChanges(before, after) {
  if (!before) return [];
  const checks = [
    ['tabId', 'podzakładka', before.tabId, after.tabId],
    ['status', 'status', before.status, after.status],
    ['isCreated', 'utworzone', before.isCreated ? 'tak' : 'nie', after.isCreated ? 'tak' : 'nie'],
    ['publishDate', 'data', before.publishDate, after.publishDate],
    ['publicationYear', 'rok wpisu bez daty', before.publicationYear, after.publicationYear],
    ['slotDate', 'termin', before.slotDate, after.slotDate],
    ['title', 'tytuł', before.title, after.title],
    ['link', 'link', before.link, after.link],
    ['content', 'treść', before.content, after.content],
  ];
  const changes = checks
    .filter(([, , oldValue, newValue]) => normalizeImportCompareValue(oldValue) !== normalizeImportCompareValue(newValue))
    .map(([, label, oldValue, newValue]) => importFieldChangeDetail(label, oldValue, newValue));
  if (!sameImportList(before.keywords, after.keywords)) {
    changes.push(importKeywordChangeDetail(before.keywords, after.keywords));
  }
  return changes;
}

function importResultText(summary) {
  const lines = [
    `Import zakonczony. Dodano wpisow: ${summary.imported}. Zaktualizowano: ${summary.updated}. Bez zmian: ${summary.unchanged}. Nowe podzakladki: ${summary.createdTabs}.`,
  ];
  if (summary.importedItems.length) {
    lines.push('', 'Dodane:');
    summary.importedItems.forEach((item) => lines.push(`- ${item.title}`));
  }
  if (summary.updatedItems.length) {
    lines.push('', 'Zmienione:');
    summary.updatedItems.forEach((item) => {
      lines.push(`- ${item.title}`);
      item.changes.forEach((change) => {
        lines.push(`  ${change.label}${change.meta ? ` (${change.meta})` : ''}`);
        lines.push(`    Przed: ${change.before}`);
        lines.push(`    Po: ${change.after}`);
      });
    });
  }
  return lines.join('\n');
}

function renderImportChange(change) {
  return `
    <div class="import-change-row">
      <strong>${escapeHtml(change.label)}${change.meta ? ` <span>${escapeHtml(change.meta)}</span>` : ''}</strong>
      <div class="import-compare-grid">
        <div><span>Przed</span><p>${escapeHtml(change.before)}</p></div>
        <div><span>Po</span><p>${escapeHtml(change.after)}</p></div>
      </div>
    </div>
  `;
}

function renderImportItemDetails(item, tone) {
  return `
    <details class="import-result-item ${tone === 'new' ? 'is-new' : ''}">
      <summary>
        <span>${escapeHtml(item.title)}</span>
        <small>${tone === 'new' ? 'Dodano' : `${item.changes.length} zmian`}</small>
      </summary>
      ${tone === 'new' ? '<p class="import-result-note">Nowy wpis dodany z importowanego pliku.</p>' : item.changes.map(renderImportChange).join('')}
    </details>
  `;
}

function openImportResultModal(summary) {
  const reportText = importResultText(summary);
  openModal('Wynik importu', `
    <section class="import-result-modal">
      <div class="import-result-summary">
        <span>Dodano <strong>${summary.imported}</strong></span>
        <span>Zaktualizowano <strong>${summary.updated}</strong></span>
        <span>Bez zmian <strong>${summary.unchanged}</strong></span>
        <span>Nowe podzakładki <strong>${summary.createdTabs}</strong></span>
      </div>
      <div class="import-result-actions">
        <button class="ghost-button" type="button" data-action="copy-import-report" data-report="${escapeHtml(reportText)}">${icon('copy')}Kopiuj raport</button>
        <button class="ghost-button" type="button" data-action="close-modal">Zamknij</button>
      </div>
      <div class="import-result-list">
        ${summary.importedItems.length ? `<h3>Dodane</h3>${summary.importedItems.map((item) => renderImportItemDetails(item, 'new')).join('')}` : ''}
        ${summary.updatedItems.length ? `<h3>Zmienione</h3>${summary.updatedItems.map((item) => renderImportItemDetails(item, 'changed')).join('')}` : ''}
        ${!summary.importedItems.length && !summary.updatedItems.length ? '<p class="empty-msg">Nie wykryto zmian w importowanych wpisach.</p>' : ''}
      </div>
    </section>
  `, { wide: true });
}

async function importPostRows(importRows) {
  const firm = getSelectedFirm(state);
  if (!firm) return;
  if (!importRows.length) return;
  if (!validatePostImportOwner(firm, importRows)) return;
  const now = new Date().toISOString();
  const draft = { ...firm };
  const tabsById = new Map((firm.postTabs || []).map((tab) => [tab.id, tab]));
  const tabByName = new Map((firm.postTabs || []).map((tab) => [normalizeImportName(tab.name), tab]));
  const changedTabs = new Map();
  const changedPosts = new Map();
  let imported = 0;
  let updated = 0;
  let unchanged = 0;
  const importedItems = [];
  const updatedItems = [];
  let createdTabs = 0;

  for (const row of importRows) {
    const tabName = String(importRowValue(row, ['podzakladka', 'podzakładka', 'category'])).trim();
    if (!tabName) continue;
    const tabId = String(importRowValue(row, ['podzakladka_id'])).trim();
    const rowPostId = String(importRowValue(row, ['id', 'post_id', 'id_wpisu', 'id wpisu'])).trim();
    if ([tabId, rowPostId].some((id) => id === '.' || id === '..' || id.includes('/'))) {
      throw new Error('Nieprawidłowy identyfikator w pliku importu.');
    }
    const startDate = String(importRowValue(row, ['data_poczatkowa', 'data poczatkowa', 'data początkowa'])).trim();
    const slotDate = String(importRowValue(row, ['termin'])).trim();
    if ((startDate && !isPostDate(startDate)) || (slotDate && !isPostDate(slotDate))) {
      throw new Error('Nieprawidłowa data w pliku importu.');
    }

    let restoredId = tabId;
    while (firm.deletedPostTabs?.[restoredId] === true) restoredId = `restored-${restoredId}`;
    let tab = tabId ? tabsById.get(restoredId) : tabByName.get(normalizeImportName(tabName));
    if (!tab || tabId) {
      // Restore a deleted tab under a new ID so its deletion marker remains effective.
      const id = tab?.id || restoredId || uid();
      const frequency = normalizePostFrequency(importRowValue(row, ['czestotliwosc', 'częstotliwość']), tab?.frequency);
      const nextTab = {
        id,
        name: tabName,
        frequency,
        startDate: startDate || tab?.startDate || postTodayKey(),
        createdAt: tab?.createdAt || now,
        updatedAt: now,
      };
      if (!tab || tab.name !== nextTab.name || tab.frequency !== nextTab.frequency || tab.startDate !== nextTab.startDate) {
        if (!tab) createdTabs += 1;
        tab = nextTab;
        changedTabs.set(id, tab);
      }
      if (tabId) tabsById.set(restoredId, tab);
      tabByName.set(normalizeImportName(tab.name), tab);
    }

    const importedTitle = String(importRowValue(row, ['tytul', 'tytuł'])).trim();
    const importedLinkRaw = importTextValue(row, ['link', 'url', 'adres url', 'link do publikacji']);
    const importedLink = importedLinkRaw ? normalizePostLink(importedLinkRaw) : '';
    if (importedLink && !safePostLink(importedLink)) continue;
    const importedContent = String(importTextValue(row, ['tresc', 'treść']) || '').trim();
    const importedDate = String(importRowValue(row, ['data', 'date']) || '').slice(0, 10);
    const importedYear = String(importRowValue(row, ['rok'])).trim();
    if (importedYear && !/^[1-9]\d{3}$/.test(importedYear)) throw new Error('Nieprawidłowy rok w pliku importu.');
    const importedKeywords = splitKeywords(importTextValue(row, ['slowa_kluczowe', 'slowa kluczowe', 'słowa kluczowe', 'keywords']));
    const rowStatus = String(importRowValue(row, ['status'])).toLowerCase();
    const dateOnly = isIrregularPostTab(tab) && isPostDate(importedDate) && !importedTitle
      && (!rowStatus || rowStatus === 'scheduled' || rowStatus === 'zaplanowane');
    if (!dateOnly && !slotDate && !rowPostId && !importedTitle && !importedContent && !importedLink) continue;
    const existingPost = slotDate
      ? (draft.posts || []).find((post) => post.tabId === tab.id && post.slotDate === slotDate)
        || (draft.posts || []).find((post) => rowPostId && post.id === rowPostId)
      : findImportedPostMatches(draft, tab.id, rowPostId, importedDate || postTodayKey(), importedContent, importedKeywords)[0];
    if (!dateOnly && !slotDate && !existingPost && !importedTitle && !importedContent && !importedLink) continue;
    const status = dateOnly ? 'scheduled' : slotDate || rowStatus === 'published' || rowStatus === 'opublikowane'
      ? 'published'
      : rowStatus === 'scheduled' || rowStatus === 'zaplanowane'
        ? 'scheduled'
        : (existingPost?.status || 'scheduled');
    const isCreated = status === 'published'
      ? false
      : importBooleanValue(importRowValue(row, ['utworzone', 'utworzony', 'created', 'isCreated']), existingPost?.isCreated);
    const post = {
      id: existingPost?.id || rowPostId || (slotDate ? `slot-${tab.id}-${slotDate}` : uid()),
      tabId: tab.id,
      status,
      isCreated,
      slotDate: slotDate || existingPost?.slotDate || '',
      publicationYear: importedDate ? '' : importedYear || existingPost?.publicationYear || '',
      publishDate: importedDate || (importedYear ? '' : existingPost?.publishDate ?? (slotDate || postTodayKey())),
      title: dateOnly || slotDate || importedYear ? importedTitle : importedTitle || existingPost?.title || '',
      link: importedLink || existingPost?.link || '',
      content: importedContent || existingPost?.content || '',
      keywords: importedKeywords.length ? importedKeywords : (existingPost?.keywords || []),
      dismissedSimilarSignatures: dismissedSimilarSignaturesFromImport(
        importRowValue(row, ['pominiete_podobienstwa', 'pominiete podobienstwa', 'pominięte podobieństwa', 'dismissedSimilarSignatures']),
        existingPost?.dismissedSimilarSignatures || [],
      ),
      createdAt: existingPost?.createdAt || now,
      updatedAt: now,
    };
    const changes = existingPost ? postImportChanges(existingPost, post) : [];
    if (existingPost && !changes.length) {
      unchanged += 1;
      continue;
    }
    draft.posts = [
      ...(draft.posts || []).filter((item) => item.id !== post.id),
      post,
    ];
    changedPosts.set(post.id, post);
    if (existingPost) {
      updated += 1;
      updatedItems.push({
        title: post.title || post.id || 'Bez tytulu',
        changes,
      });
    } else {
      imported += 1;
      importedItems.push({
        title: post.title || post.id || 'Bez tytulu',
      });
    }
  }

  if (changedTabs.size || changedPosts.size) {
    await tryPostCloudWrite(firm, () => savePostCollections(firm, changedTabs.values(), changedPosts.values()), 'Import postów');
    const tabIds = new Set((firm.postTabs || []).map((tab) => tab.id));
    firm.postTabs = [
      ...(firm.postTabs || []).map((tab) => changedTabs.get(tab.id) || tab),
      ...[...changedTabs.values()].filter((tab) => !tabIds.has(tab.id)),
    ];
    firm.posts = [...(firm.posts || []).filter((post) => !changedPosts.has(post.id)), ...changedPosts.values()];
    firm.updatedAt = now;
    persistAndFlush();
    render();
  }
  openImportResultModal({
    imported,
    updated,
    unchanged,
    createdTabs,
    importedItems,
    updatedItems,
  });
}

async function importPostsFile() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.csv,.xls,.xlsx';
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    const ext = file.name.split('.').pop().toLowerCase();
    try {
      await postTitleSaves.get(getSelectedFirm(state)?.id);
      if (ext === 'csv') {
        await importPostRows(rowsToPostImport(parseCsv(await file.text())));
        return;
      }
      if (ext === 'xls') {
        const html = await file.text();
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const records = [...doc.querySelectorAll('tr')].map((tr) => [...tr.children].map((td) => td.textContent || ''));
        await importPostRows(rowsToPostImport(records));
        return;
      }
      const XLSX = await loadXlsxLibrary();
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(firstSheet, { defval: '' });
      await importPostRows(rows.map((row) => {
        const normalized = {};
        Object.keys(row).forEach((key) => {
          normalized[String(key).trim().toLowerCase()] = row[key];
        });
        return normalized;
      }));
    } catch (err) {
      console.error(err);
      alert('Nie udało się zaimportować pliku. Spróbuj CSV albo pliku wyeksportowanego z tej zakładki.');
    }
  });
  input.click();
}

function openFirmModal(firm = null) {
  openModal(
    firm ? 'Edytuj firme' : 'Dodaj firme',
    `
      <form id="firmForm" class="form-grid">
        ${labeledInput({ name: 'displayName', label: 'Nazwa własna', value: firm?.displayName || '', placeholder: 'Widoczna tylko dla Ciebie' })}
        ${labeledInput({ name: 'name', label: 'Nazwa firmy (do faktury)', value: firm?.name || '', required: true })}
        ${labeledInput({ name: 'nip', label: 'NIP', value: firm?.nip || '' })}
        ${labeledInput({ name: 'email', label: 'E-mail', type: 'email', value: firm?.email || '' })}
        ${labeledInput({ name: 'phone', label: 'Telefon', value: firm?.phone || '' })}
        ${labeledInput({ name: 'domainExpiryDate', label: 'Ważność domeny', type: 'date', value: firm?.domainExpiryDate || '' })}
        ${labeledInput({ name: 'address1', label: 'Adres – ulica i numer', value: firm?.address1 || '' })}
        ${labeledInput({ name: 'address2', label: 'Adres – kod pocztowy, miejscowość', value: firm?.address2 || '' })}
        <div class="field field-span-2">
          <span>Notatki</span>
          <textarea name="notes" rows="4">${escapeHtml(firm?.notes || '')}</textarea>
        </div>
        <div class="modal-actions ${firm ? 'is-split' : ''}">
          ${firm ? '<button class="ghost-button tone-danger" type="button" id="deleteFirmButton">Usun firme</button>' : '<span></span>'}
          <div class="modal-actions-group">
            <button class="ghost-button" type="button" data-action="close-modal">Anuluj</button>
            <button class="primary-button" type="submit">${firm ? 'Zapisz firme' : 'Dodaj firme'}</button>
          </div>
        </div>
      </form>
    `
  );

  const form = document.getElementById('firmForm');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const now = new Date().toISOString();
    const firmId = firm?.id || uid();
    const nextFirm = {
      id: firmId,
      name: String(data.get('name') || '').trim(),
      displayName: String(data.get('displayName') || '').trim(),
      nip: String(data.get('nip') || '').trim(),
      address1: String(data.get('address1') || '').trim(),
      address2: String(data.get('address2') || '').trim(),
      email: String(data.get('email') || '').trim(),
      phone: String(data.get('phone') || '').trim(),
      domainExpiryDate: String(data.get('domainExpiryDate') || '').trim(),
      compensationReminder: normalizeCompensationReminder(firm?.compensationReminder),
      compensationSchedule: firm?.compensationSchedule || [],
      compensationPayments: firm?.compensationPayments || {},
      budgetSchedules: firm?.budgetSchedules || {},
      notes: String(data.get('notes') || '').trim(),
      months: firm?.months || [],
      adBudgetEntries: firm?.adBudgetEntries || [],
      compensationEntries: firm?.compensationEntries || [],
      balanceEntries: firm?.balanceEntries || [],
      walletEntries: firm?.walletEntries || [],
      expenses: firm?.expenses || [],
      invoices: firm?.invoices || [],
      history: firm?.history || [],
      postTabs: firm ? (firm.postTabs || []) : undefined,
      posts: firm?.posts || [],
      postReminderKeys: firm?.postReminderKeys || [],
      domainReminderKeys: firm?.domainReminderKeys || [],
      compensationReminderKeys: firm?.compensationReminderKeys || [],
      createdAt: firm?.createdAt || now,
      updatedAt: now,
    };
    appendFirmHistory(nextFirm, {
      area: 'firm',
      action: firm ? 'edit' : 'create',
      title: firm ? 'Zmieniono dane klienta' : 'Dodano klienta',
    });

    state.firms = firm
      ? state.firms.map((item) => (item.id === firm.id ? nextFirm : item))
      : [...state.firms, nextFirm];

    state.ui.selectedFirmId = firmId;
    if (!firm) state.ui.activeTab = 'budget';
    persist();
    closeModal();
    render();
  });

  if (firm) {
    document.getElementById('deleteFirmButton')?.addEventListener('click', () => {
      if (!window.confirm(`Usunac firme "${firmDisplayName(firm)}" razem z miesiacami, saldem, wydatkami i fakturami?`)) {
        return;
      }
      state.firms = state.firms.filter((item) => item.id !== firm.id);
      state.ui.selectedFirmId = state.firms[0]?.id || null;
      state.ui.selectedMonth = state.firms[0] ? '__all__' : null;
      persist();
      closeModal();
      render();
    });
  }
}

function openBudgetModal(firm, periodStart = '') {
  const year = budgetYear ?? Number(warsawDateKey().slice(0, 4));
  const schedule = firm.budgetSchedules[year];
  const period = periodStart ? getBudgetPeriods(year, schedule).find(({ startDate }) => startDate === periodStart) : null;
  if (periodStart && !period) return;
  const amountCents = period?.amountCents ?? schedule?.amountCents;
  const title = period ? 'Zmień kwotę okresu' : schedule ? 'Zmień harmonogram' : 'Ustaw harmonogram';
  openModal(title, `
    <form id="budgetForm" class="form-grid form-grid--single">
      <p class="form-hint">${period ? budgetPeriodLabel(period) : `Rok ${year}`}</p>
      ${period ? '' : labeledInput({
        name: 'frequency', label: 'Częstotliwość', type: 'select',
        value: schedule?.frequency || 'monthly', options: BUDGET_FREQUENCY_OPTIONS,
      })}
      <label class="field">
        <span>Kwota za okres (PLN)</span>
        <input type="number" name="amount" min="0" max="${MAX_BUDGET_AMOUNT_CENTS / 100}" step="0.01"
          value="${amountCents === undefined ? '' : amountCents / 100}" required />
      </label>
      ${modalActions('Zapisz')}
    </form>
  `);

  const form = document.getElementById('budgetForm');
  const amountInput = form.elements.namedItem('amount');
  amountInput.addEventListener('input', () => amountInput.setCustomValidity(''));
  form.elements.namedItem(period ? 'amount' : 'frequency').focus();
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const amount = compensationAmountCents(data.get('amount'));
    if (amount === null || amount > MAX_BUDGET_AMOUNT_CENTS) {
      amountInput.setCustomValidity('Wpisz kwotę z dokładnością do grosza.');
      amountInput.reportValidity();
      return;
    }

    if (period) {
      if (amount === schedule.amountCents) delete schedule.overrides[period.startDate];
      else schedule.overrides[period.startDate] = amount;
    } else {
      const frequency = String(data.get('frequency'));
      if (!BUDGET_FREQUENCY_OPTIONS.some(({ value }) => value === frequency)) return;
      const draft = { frequency, amountCents: amount, overrides: { ...schedule?.overrides } };
      if (schedule && frequency !== schedule.frequency && Object.keys(draft.overrides).length) {
        const newEnds = new Map(getBudgetPeriods(year, draft).map(({ startDate, endDate }) => [startDate, endDate]));
        const obsolete = getBudgetPeriods(year, schedule).filter(({ startDate, endDate }) =>
          Object.hasOwn(draft.overrides, startDate) && newEnds.get(startDate) !== endDate);
        if (obsolete.length && !window.confirm('Zmiana częstotliwości usunie ręczne kwoty okresów, których daty się zmienią. Zapisać harmonogram?')) return;
        for (const { startDate } of obsolete) delete draft.overrides[startDate];
      }
      firm.budgetSchedules[year] = draft;
    }

    firm.updatedAt = new Date().toISOString();
    appendFirmHistory(firm, {
      area: 'budget',
      action: period ? 'edit-period' : 'schedule',
      title: period ? 'Zmieniono kwotę okresu' : schedule ? 'Zmieniono harmonogram budżetu' : 'Ustawiono harmonogram budżetu',
      amount: amount / 100,
      meta: { period: period ? budgetPeriodLabel(period) : String(year) },
    });
    persist();
    closeModal();
    render();
    const button = period ? `[data-action="edit-budget-period"][data-start="${period.startDate}"]` : '[data-action="edit-budget-schedule"]';
    root.querySelector(button)?.focus();
  });
}

function openBalanceEntryModal(existing = null, defaultDirection = 'plus') {
  const firm = getSelectedFirm(state);
  if (!firm) return;
  const direction = existing ? (Number(existing.amount || 0) < 0 ? 'minus' : 'plus') : defaultDirection;

  openModal(
    existing ? 'Edytuj saldo' : (direction === 'minus' ? 'Odejmij z salda' : 'Dodaj do salda'),
    `
      <form id="balanceForm" class="form-grid">
        ${labeledInput({ name: 'date', label: 'Data', type: 'date', value: existing?.date || new Date().toISOString().slice(0, 10), required: true })}
        ${labeledInput({
          name: 'direction',
          label: 'Typ zmiany',
          type: 'select',
          value: direction,
          options: [
            { value: 'plus', label: 'Dodaj do salda' },
            { value: 'minus', label: 'Odejmij z salda' },
          ],
        })}
        ${labeledInput({ name: 'amount', label: 'Kwota', type: 'number', value: Math.abs(existing?.amount ?? ''), min: '0', required: true })}
        <div class="field field-span-2">
          <span>Opis</span>
          <input type="text" name="description" value="${escapeHtml(existing?.description || '')}" placeholder="Np. wplata klienta, korekta, zwrot" required />
        </div>
        ${modalActions(existing ? 'Zapisz zmiane' : 'Dodaj zmiane')}
      </form>
    `
  );

  const form = document.getElementById('balanceForm');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const sign = String(data.get('direction')) === 'minus' ? -1 : 1;
    const entry = {
      id: existing?.id || uid(),
      date: String(data.get('date')),
      amount: roundCurrency(Number(data.get('amount') || 0) * sign),
      description: String(data.get('description') || '').trim(),
      createdAt: existing?.createdAt || new Date().toISOString(),
    };
    firm.balanceEntries = [...firm.balanceEntries.filter((item) => item.id !== entry.id), entry]
      .sort((a, b) => a.date.localeCompare(b.date));
    firm.updatedAt = new Date().toISOString();
    appendFirmHistory(firm, {
      area: 'wallet',
      action: existing ? 'edit' : 'create',
      title: existing ? 'Zmieniono korektę rozrachunku' : 'Dodano korektę rozrachunku',
      amount: entry.amount,
      meta: { period: monthLabel(monthFromDate(entry.date)) },
    });
    persistAndFlush().finally(() => {
      closeModal();
      render();
    });
  });
}

function openCompensationEntryModal(existing = null) {
  const firm = getSelectedFirm(state);
  if (!firm || !existing) return;
  const monthOptions = [
    { value: '', label: 'Według daty' },
    ...(firm.months || [])
      .slice()
      .sort((a, b) => b.month.localeCompare(a.month))
      .map((month) => ({ value: month.month, label: monthLabel(month.month) })),
  ];

  openModal(
    'Edytuj wpis ręczny',
    `
      <form id="compensationForm" class="form-grid">
        ${labeledInput({ name: 'date', label: 'Data', type: 'date', value: existing.date, required: true })}
        ${labeledInput({ name: 'period', label: 'Okres', type: 'select', value: existing.period || '', options: monthOptions })}
        ${labeledInput({ name: 'amount', label: 'Kwota', type: 'number', value: existing.amount, min: '0', required: true })}
        <div class="field field-span-2">
          <span>Opis</span>
          <input type="text" name="title" value="${escapeHtml(existing.title)}" placeholder="Np. wynagrodzenie za obsługę kampanii" required />
        </div>
        ${modalActions('Zapisz wpis')}
      </form>
    `
  );

  const form = document.getElementById('compensationForm');
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const amount = roundCurrency(data.get('amount'));
    if (amount <= 0) {
      window.alert('Podaj kwotę większą od 0.');
      return;
    }

    const entry = {
      id: existing.id,
      date: String(data.get('date')),
      period: String(data.get('period') || '') || null,
      title: String(data.get('title') || '').trim(),
      amount,
      createdAt: existing.createdAt,
    };

    firm.compensationEntries = [
      ...(firm.compensationEntries || []).filter((item) => item.id !== entry.id),
      entry,
    ].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    firm.updatedAt = new Date().toISOString();
    appendFirmHistory(firm, {
      area: 'compensation',
      action: 'edit',
      title: 'Zmieniono ręczny wpis wynagrodzenia',
      amount,
      meta: { period: entry.period ? monthLabel(entry.period) : 'Według daty' },
    });
    persist();
    closeModal();
    render();
  });
}

function openCompensationScheduleModal(firm) {
  const today = warsawDateKey();
  const currentTerms = firm.compensationSchedule.at(-1);
  const legacySettings = normalizeCompensationReminder(firm.compensationReminder);
  const earliest = currentTerms ? earliestCompensationChangeDate(firm, today) : '';
  const startDate = currentTerms
    ? getCompensationPayments(firm, earliest, 1).find((payment) => payment.dueDate >= earliest)?.dueDate || earliest
    : (legacySettings.enabled && legacySettings.startDate) || today;

  openModal(
    currentTerms ? 'Zmień harmonogram wynagrodzeń' : 'Ustaw harmonogram wynagrodzeń',
    `
      <form id="compensationScheduleForm" class="form-grid">
        ${labeledInput({
          name: 'frequency', label: 'Częstotliwość', type: 'select', required: true,
          value: currentTerms?.frequency || legacySettings.frequency,
          options: COMPENSATION_FREQUENCY_OPTIONS,
        })}
        ${labeledInput({
          name: 'amount', label: 'Kwota za okres (PLN)', type: 'number', min: '0.01', step: '0.01', required: true,
          value: currentTerms ? currentTerms.amountCents / 100 : '',
        })}
        <label class="field field-span-2">
          <span>${currentTerms ? 'Pierwszy termin na nowych warunkach' : 'Pierwszy termin płatności'}</span>
          <input type="date" name="startDate" value="${startDate}" ${earliest ? `min="${earliest}"` : ''} max="9999-12-31" required />
        </label>
        <p class="form-help field-span-2">${currentTerms
          ? 'Nowe warunki zastąpią terminy od wybranej daty. Najwcześniejszą datę wyznaczają rozpoczęte i ręcznie zmienione płatności.'
          : 'Terminy są naliczane od wybranej daty. Zaległe płatności trafią do poniedziałkowego podsumowania.'}</p>
        ${!currentTerms && firm.compensationEntries.length ? '<p class="form-help field-span-2" id="compensationImportPreview" aria-live="polite"></p>' : ''}
        ${modalActions('Zapisz harmonogram')}
      </form>
    `
  );

  const form = document.getElementById('compensationScheduleForm');
  const preview = document.getElementById('compensationImportPreview');
  function readTerms() {
    const data = new FormData(form);
    return {
      startDate: String(data.get('startDate')),
      frequency: String(data.get('frequency')),
      amountCents: compensationAmountCents(data.get('amount')),
    };
  }
  if (preview) {
    const updatePreview = () => {
      const terms = readTerms();
      const candidate = { ...firm, compensationSchedule: [{ ...terms, amountCents: terms.amountCents || 0 }] };
      const matched = Object.keys(matchLegacyCompensationEntries(candidate, today)).length;
      preview.textContent = `Wpisy do oznaczenia jako opłacone: ${matched}. Pozostałe wpisy ręczne: ${firm.compensationEntries.length - matched}.`;
    };
    form.addEventListener('change', updatePreview);
    updatePreview();
  }
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const terms = readTerms();
    if (!(terms.amountCents > 0)) {
      window.alert('Podaj kwotę większą od 0, z dokładnością do grosza.');
      return;
    }
    firm.compensationSchedule = changeCompensationSchedule(firm, terms);
    if (!currentTerms) firm.compensationPayments = matchLegacyCompensationEntries(firm, today);
    firm.updatedAt = new Date().toISOString();
    appendFirmHistory(firm, {
      area: 'compensation',
      action: 'schedule',
      title: currentTerms ? 'Zmieniono harmonogram wynagrodzeń' : 'Ustawiono harmonogram wynagrodzeń',
      amount: terms.amountCents / 100,
      meta: { frequency: compensationFrequencyLabel(terms.frequency), startDate: terms.startDate },
    });
    persist();
    closeModal();
    render();
  });
}

function saveCompensationPayment(firm, payment, changes, title) {
  firm.compensationPayments[payment.dueDate] = { ...firm.compensationPayments[payment.dueDate], ...changes };
  firm.updatedAt = new Date().toISOString();
  const amountCents = firm.compensationPayments[payment.dueDate].amountCents ?? payment.defaultAmountCents;
  appendFirmHistory(firm, {
    area: 'compensation',
    action: 'edit-payment',
    title,
    amount: amountCents / 100,
    meta: { dueDate: payment.dueDate },
  });
  persist();
}

function openCompensationPaymentModal(firm, payment) {
  openModal(
    `Edytuj kwotę · ${formatDate(payment.dueDate)}`,
    `
      <form id="compensationPaymentForm" class="form-grid">
        ${labeledInput({
          name: 'amount', label: 'Kwota (PLN)', type: 'number', min: '0', step: '0.01', required: true,
          value: payment.amountCents / 100,
        })}
        <p class="form-help field-span-2">Stawka z harmonogramu: ${formatCurrency(payment.defaultAmountCents / 100)}. Zmiana dotyczy tej płatności.</p>
        ${modalActions('Zapisz kwotę')}
      </form>
    `
  );
  const form = document.getElementById('compensationPaymentForm');
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const amountCents = compensationAmountCents(new FormData(form).get('amount'));
    if (amountCents === null) return;
    if (amountCents !== payment.amountCents) {
      saveCompensationPayment(firm, payment, {
        amountCents: amountCents === payment.defaultAmountCents ? null : amountCents,
      }, 'Zmieniono kwotę płatności');
    }
    closeModal();
    render();
  });
}

function findCompensationPayment(firm, date) {
  const payment = getCompensationPayments(firm, date).at(-1);
  return payment?.dueDate === date ? payment : null;
}

function openWalletIncomeModal(existing) {
  existing = existing || null;
  var firm = getSelectedFirm(state);
  if (!firm) return;
  var monthOpts = [{ value: '', label: '-- Wybierz okres --' }];
  var months = [...(firm.months || [])].sort(function(a, b) { return b.month.localeCompare(a.month); });
  for (var i = 0; i < months.length; i++) {
    monthOpts.push({ value: months[i].month, label: monthLabel(months[i].month) });
  }
  var defaultPeriod = existing ? (existing.period || existing.date.slice(0, 7)) : (state.ui.selectedMonth || new Date().toISOString().slice(0, 7));
  var hasValidPeriod = monthOpts.some(function(o) { return o.value === defaultPeriod; });
  var periodVal = hasValidPeriod ? defaultPeriod : '';

  var formContent = (function() {
    var dateVal = existing ? existing.date : new Date().toISOString().slice(0, 10);
    var titleVal = existing ? existing.title : '';
    var amountVal = existing ? existing.amount : '';
    return labeledInput({ name: 'date', label: 'Data', type: 'date', value: dateVal, required: true })
      + labeledInput({ name: 'title', label: 'Opis', value: titleVal, placeholder: 'Np. Wplata klienta za dwa miesiace', required: true })
      + labeledInput({ name: 'amount', label: 'Kwota', type: 'number', value: amountVal, min: '0', required: true })
      + labeledInput({ name: 'period', label: 'Okres rozliczeniowy', type: 'select', value: periodVal, options: monthOpts })
      + modalActions(existing ? 'Zapisz wplate' : 'Dodaj wplate');
  })();

  openModal(existing ? 'Edytuj wplate klienta' : 'Dodaj wplate klienta', '<form id="walletIncomeForm" class="form-grid">' + formContent + '</form>');

  var form = document.getElementById('walletIncomeForm');
  form.addEventListener('submit', function(event) {
    event.preventDefault();
    var data = new FormData(form);
    var periodRaw = String(data.get('period') || '');
    var dateVal = String(data.get('date'));
    var entry = {
      id: existing ? existing.id : uid(),
      type: 'income',
      date: dateVal,
      title: String(data.get('title') || '').trim(),
      amount: roundCurrency(data.get('amount')),

      period: periodRaw || dateVal.slice(0, 7),
      createdAt: existing ? existing.createdAt : new Date().toISOString(),
    };
    firm.walletEntries = [
      ...(firm.walletEntries || []).filter(function(e) { return e.id !== entry.id; }),
      entry,
    ].sort(function(a, b) { return (a.date || '').localeCompare(b.date || ''); });
    firm.updatedAt = new Date().toISOString();
    appendFirmHistory(firm, {
      area: 'wallet',
      action: existing ? 'edit' : 'create',
      title: existing ? 'Zmieniono wpłatę klienta' : 'Dodano wpłatę klienta',
      amount: entry.amount,
      meta: { period: monthLabel(entry.period) },
    });
    persistAndFlush().finally(function() {
      closeModal();
      render();
    });
  });
}

// --- Event Handling ---
async function handleClick(event) {
  if (event.target instanceof HTMLElement && event.target.classList.contains('modal-overlay')) {
    closeModal();
    return;
  }

  const target = event.target.closest('[data-action]');
  if (!target) return;

  const { action } = target.dataset;
  const firm = getSelectedFirm(state);

  if (action === 'close-modal') return closeModal();
  if (action === 'edit-budget-schedule' && firm) return openBudgetModal(firm);
  if (action === 'edit-budget-period' && firm) return openBudgetModal(firm, target.dataset.start);
  if (action === 'add-firm') return openFirmModal();
  if (action === 'edit-firm') return openFirmModal(firm);
  if (action === 'back-to-list') {
    sessionStorage.removeItem('ijanicki_firma_activeFirm');
    sessionStorage.removeItem('ijanicki_firma_activeMonth');
    sessionStorage.removeItem('ijanicki_firma_activeTab');
    state.ui.selectedFirmId = null;
    state.ui.selectedMonth = '__all__';
    state.ui.activeTab = 'budget';
    state.ui.activeGlobalTab = 'firms';
    persist();
    return render();
  }
  if (action === 'switch-firm-tab') {
    state.ui.activeTab = target.dataset.tab || 'budget';
    postYear = null;
    persist();
    render();
    return;
  }
  if (action === 'finance-nav') {
    const value = target.dataset.tab || '';
    if (value === 'invoices') return navigateTo('faktury.html', state);
    if (value === 'balance') return navigateTo('portfel.html', state);
    if (value === 'compensation') {
      state.ui.activeTab = 'compensation';
      persist();
      render();
    }
    return;
  }

  // Navigation
  if (action === 'nav-faktury') return navigateTo('faktury.html', state);
  if (action === 'nav-portfel') return navigateTo('portfel.html', state);

  if (action === 'edit-firm-from-list') {
    const found = state.firms.find((item) => item.id === target.dataset.id);
    if (found) return openFirmModal(found);
    return;
  }
  if (action === 'delete-firm-from-list') {
    const found = state.firms.find((item) => item.id === target.dataset.id);
    if (!found) return;
    if (!window.confirm(`Usunac firme "${found.name}" razem z miesiacami, saldem, wydatkami i fakturami?`)) return;
    state.firms = state.firms.filter((item) => item.id !== found.id);
    if (state.ui.selectedFirmId === found.id) {
      state.ui.selectedFirmId = state.firms[0]?.id || null;
      state.ui.selectedMonth = state.firms[0] ? '__all__' : null;
    }
    persist();
    return render();
  }
  if (action === 'select-firm') {
    state.ui.selectedFirmId = target.dataset.id;
    state.ui.selectedMonth = '__all__';
    state.ui.activeTab = 'budget';
    state.ui.activePostTabId = null;
    postYear = null;
    budgetYear = null;
    state.ui.activeMonthTab = 'overview';
    state.ui.activeGlobalTab = 'firms';
    persist();
    return render();
  }
  if (action === 'switch-global-tab') {
    state.ui.activeGlobalTab = target.dataset.tab;
    state.ui.selectedFirmId = null;
    persist();
    return render();
  }
  if (action === 'preview-global-invoice') {
    var inv = findInvoiceGlobal(target.dataset.inv, target.dataset.firm);
    if (inv) {
      openInvoicePreview({ invoice: inv.invoice, firm: inv.firm, issuer: state.settings.issuer });
    }
    return;
  }
  if (action === 'view-global-invoice') {
    var inv = findInvoiceGlobal(target.dataset.inv, target.dataset.firm);
    if (inv) {
      openInvoiceDetailModal(inv.invoice, inv.firm);
    }
    return;
  }
  if (action === 'download-global-attachment') {
    var inv = findInvoiceGlobal(target.dataset.inv, target.dataset.firm);
    if (inv && inv.invoice.attachmentIds && inv.invoice.attachmentIds.length) {
      for (var i = 0; i < inv.invoice.attachmentIds.length; i++) {
        void openAttachmentById(inv.invoice.attachmentIds[i]);
      }
    }
    return;
  }
  if (action === 'toggle-global-actions') {
    var menu = document.querySelector('[data-global-actions-menu="' + target.dataset.inv + '"]');
    if (!menu) return;
    document.querySelectorAll('.actions-menu.open').forEach(function(m) {
      if (m !== menu) m.classList.remove('open');
    });
    var isOpen = menu.classList.contains('open');
    if (!isOpen) {
      var btn = target.closest('.actions-toggle') || target;
      var rect = btn.getBoundingClientRect();
      menu.style.left = Math.max(8, rect.right - 180) + 'px';
      menu.style.top = (rect.bottom + 4) + 'px';
    }
    menu.classList.toggle('open');
    return;
  }
  if (action === 'add-balance-plus') return openBalanceEntryModal(null, 'plus');
  if (action === 'add-balance-minus') return openBalanceEntryModal(null, 'minus');
  if (action === 'edit-balance') return openBalanceEntryModal(findBalanceEntry(target.dataset.id));
  if (action === 'edit-compensation-schedule' && firm) return openCompensationScheduleModal(firm);
  if (action === 'edit-compensation-payment' && firm) {
    const payment = findCompensationPayment(firm, target.dataset.date);
    if (payment) openCompensationPaymentModal(firm, payment);
    return;
  }
  if (action === 'show-more-compensation') {
    compensationUpcomingCount += 3;
    render();
    return root.querySelector('[data-action="show-more-compensation"]')?.focus();
  }
  if (action === 'edit-compensation') return openCompensationEntryModal(findCompensationEntry(target.dataset.id));
  if (action === 'delete-compensation') {
    if (!firm || !window.confirm('Usunąć to wynagrodzenie?')) return;
    const removed = (firm.compensationEntries || []).find((item) => item.id === target.dataset.id);
    firm.compensationEntries = (firm.compensationEntries || []).filter((item) => item.id !== target.dataset.id);
    firm.updatedAt = new Date().toISOString();
    appendFirmHistory(firm, {
      area: 'compensation',
      action: 'delete',
      title: 'Usunięto wynagrodzenie',
      amount: removed?.amount || 0,
      meta: { period: removed?.period ? monthLabel(removed.period) : 'Według daty' },
    });
    persist();
    return render();
  }
  if (action === 'delete-balance') {
    if (!firm || !window.confirm('Usunac te zmiane salda?')) return;
    const removed = firm.balanceEntries.find((item) => item.id === target.dataset.id);
    firm.balanceEntries = firm.balanceEntries.filter((item) => item.id !== target.dataset.id);
    firm.updatedAt = new Date().toISOString();
    appendFirmHistory(firm, {
      area: 'wallet',
      action: 'delete',
      title: 'Usunięto korektę rozrachunku',
      amount: removed?.amount || 0,
      meta: { period: removed?.date ? monthLabel(monthFromDate(removed.date)) : '' },
    });
    await persistAndFlush();
    return render();
  }
  if (action === 'add-wallet-expense') {
    navigateTo('portfel.html', state);
    return;
  }
  if (action === 'add-wallet-income') {
    openWalletIncomeModal(null);
    return;
  }
  if (action === 'delete-wallet-entry') {
    if (!firm || !window.confirm('Usunac ten wpis portfela?')) return;
    const removed = (firm.walletEntries || []).find(function(item) { return item.id === target.dataset.id; });
    firm.walletEntries = (firm.walletEntries || []).filter(function(item) { return item.id !== target.dataset.id; });
    firm.updatedAt = new Date().toISOString();
    appendFirmHistory(firm, {
      area: 'wallet',
      action: 'delete',
      title: 'Usunięto wpłatę klienta',
      amount: removed?.amount || 0,
      meta: { period: removed?.period ? monthLabel(removed.period) : '' },
    });
    await persistAndFlush();
    return render();
  }
  if (action === 'issue-invoice') {
    navigateTo('faktury.html', state);
    return;
  }
  if (action === 'select-post-tab') {
    state.ui.activePostTabId = target.dataset.id;
    persist();
    return render();
  }
  if (action === 'post-year') {
    postYear = Number(target.dataset.year);
    return render();
  }
  if (action === 'add-post-tab') return openPostTabModal();
  if (action === 'edit-post-tab') return openPostTabModal(findPostTab(target.dataset.id));
  if (action === 'edit-post') return openPostModal(findPost(target.dataset.id));
  if (action === 'preview-post') return openPostPreview(findPost(target.dataset.id));
  if (action === 'copy-post-preview-field') {
    const post = findPost(target.dataset.id);
    if (!post) return;
    const text = target.dataset.copyField === 'title' ? post.title : post.content;
    try {
      await copyTextToClipboard(text || '');
      const original = target.innerHTML;
      target.classList.add('is-copied');
      target.innerHTML = `${icon('check')}Skopiowano`;
      setTimeout(() => {
        if (target.isConnected) {
          target.innerHTML = original;
          target.classList.remove('is-copied');
        }
      }, 1200);
    } catch (_) {
      alert('Nie udało się skopiować tekstu.');
    }
    return;
  }
  if (action === 'copy-import-report') {
    try {
      await copyTextToClipboard(target.dataset.report || '');
      const original = target.innerHTML;
      target.classList.add('is-copied');
      target.innerHTML = `${icon('check')}Skopiowano`;
      setTimeout(() => {
        if (target.isConnected) {
          target.innerHTML = original;
          target.classList.remove('is-copied');
        }
      }, 1200);
    } catch (_) {
      alert('Nie udało się skopiować raportu.');
    }
    return;
  }
  if (action === 'mark-post-created') {
    const post = findPost(target.dataset.id);
    if (!firm || !post) return;
    if (post.status === 'published' || post.isCreated) return;
    post.isCreated = true;
    post.updatedAt = new Date().toISOString();
    firm.updatedAt = post.updatedAt;
    await tryPostCloudWrite(firm, () => savePostDoc(firm, post), 'Oznaczenie wpisu jako utworzony');
    persistAndFlush();
    return render();
  }
  if (action === 'publish-post') {
    const post = findPost(target.dataset.id);
    if (!firm || !post) return;
    if (post.status === 'published') return;
    post.status = 'published';
    post.isCreated = false;
    post.publishDate = todayKey();
    post.updatedAt = new Date().toISOString();
    firm.updatedAt = post.updatedAt;
    await tryPostCloudWrite(firm, () => savePostDoc(firm, post), 'Publikacja wpisu');
    persistAndFlush();
    return render();
  }
  if (action === 'delete-post') {
    if (!firm || !confirm('Usunac ten wpis?')) return;
    await tryPostCloudWrite(firm, () => deletePostDoc(firm, target.dataset.id), 'Usuwanie wpisu');
    firm.posts = (firm.posts || []).filter((post) => post.id !== target.dataset.id);
    firm.updatedAt = new Date().toISOString();
    persistAndFlush();
    return render();
  }
  if (action === 'export-posts-csv' || action === 'export-posts-excel') {
    await postTitleSaves.get(firm?.id);
    if (firm?.id !== getSelectedFirm(state)?.id) return;
    return action === 'export-posts-csv' ? exportPostsCsv() : exportPostsExcel();
  }
  if (action === 'import-posts') {
    void importPostsFile();
    return;
  }
}

// --- Render ---
function render() {
  try {
    const firm = getSelectedFirm(state);
    if (firm && state.ui.selectedFirmId) {
      root.innerHTML = renderFirmDetail();
      updateTopbar(state, state.ui.activeTab || 'budget');
    } else if (state.ui.activeGlobalTab === 'my-invoices') {
      state.ui.selectedFirmId = null;
      root.innerHTML = renderAllOwnInvoices();
      updateTopbar(state, state.ui.activeTab || 'budget');
      document.querySelector('[data-action="switch-global-tab"][data-tab="firms"]')?.classList.remove('is-active');
      document.querySelector('[data-action="switch-global-tab"][data-tab="my-invoices"]')?.classList.add('is-active');
    } else {
      state.ui.selectedFirmId = null;
      root.innerHTML = renderFirmList(state);
      updateTopbar(state, state.ui.activeTab || 'budget');
    }
  } catch (e) {
    root.innerHTML = `
      <div style="padding: 40px; color: #f44; font-family: monospace;">
        <h2>Blad renderowania</h2>
        <pre>${escapeHtml(e.message)}</pre>
        <pre style="font-size: 0.8rem; color: #888;">${escapeHtml(e.stack)}</pre>
      </div>
    `;
  }
}

// --- Init ---
document.body.addEventListener('click', handleClick);

// Zamknij dropdowny po kliknieciu poza menu
document.body.addEventListener('click', function(event) {
  if (!event.target.closest('.actions-dropdown')) {
    document.querySelectorAll('.actions-menu.open').forEach(function(m) { m.classList.remove('open'); });
  }
});

document.body.addEventListener('change', (event) => {
  const yearPicker = event.target.closest('[data-action="select-budget-year"]');
  if (yearPicker && yearPicker.selectedOptions.length) {
    budgetYear = Number(yearPicker.value);
    render();
    root.querySelector('[data-action="select-budget-year"]')?.focus();
    return;
  }
  const paymentControl = event.target.closest('[data-compensation-paid]');
  if (paymentControl) {
    const firm = getSelectedFirm(state);
    const payment = firm && findCompensationPayment(firm, paymentControl.dataset.compensationPaid);
    if (!payment || payment.paid === paymentControl.checked) return;
    const paid = paymentControl.checked;
    saveCompensationPayment(firm, payment, { paid }, paid ? 'Oznaczono płatność jako opłaconą' : 'Cofnięto oznaczenie płatności');
    render();
    root.querySelector(`[data-compensation-paid="${payment.dueDate}"]`)?.focus();
    return;
  }
  const dateField = event.target.closest('#irregularPosts input[type="date"]');
  if (dateField) {
    const firm = getSelectedFirm(state);
    if (firm) queueIrregularPostSave(dateField.closest('.irregular-post-row'), firm.id);
    return;
  }
  const firmTarget = event.target.closest('[data-action="select-firm-dropdown"]');
  if (firmTarget) {
    if (!state.firms.some((item) => item.id === firmTarget.value)) return;
    state.ui.selectedFirmId = firmTarget.value;
    postYear = null;
    budgetYear = null;
    compensationUpcomingCount = 3;
    state.ui.selectedMonth = '__all__';
    state.ui.activeMonthTab = 'overview';
    persist();
    return render();
  }

  const target = event.target.closest('[data-action="select-month-dropdown"]');
  if (!target) return;
  const firm = getSelectedFirm(state);
  if (!firm) return;

  state.ui.selectedMonth = target.value;
  state.ui.activeMonthTab = 'overview';
  persist();
  render();
});

document.body.addEventListener('focusout', (event) => {
  const input = event.target.closest('#postSchedule input, #irregularPosts input');
  const firm = getSelectedFirm(state);
  if (!input || !firm) return;
  const row = input.closest('.irregular-post-row');
  if (row) queueIrregularPostSave(row, firm.id);
  else queuePostTitleSave(input, input.closest('#postSchedule'), firm);
});

document.body.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.isComposing || !event.target.matches('#postSchedule input, #irregularPosts input[type="text"]')) return;
  event.preventDefault();
  event.target.blur();
});

// Sprawdz czy zalogowany
if (sessionStorage.getItem('ijanicki_firma_loggedIn') !== 'true') {
  window.location.href = 'index.html';
} else {
  initSyncIndicator();
  syncFromCloud().then(() => {
    // Po synchronizacji z chmury, przeładuj stan z localStorage
    // (syncFromCloud zapisuje do localStorage, ale nie aktualizuje
    // lokalnej zmiennej state, przez co render() widział pusty stan)
    state = initializeState();
    applyPanelEntryContext(state);
    render();
  });
}
