import { invoiceOperationDetails } from './operations.mjs?v=2';
import { invoicePaymentMode, isZeroAccountingInvoice, receivables } from './receivables.mjs?v=2';
import { summarizeOwnInvoices } from './own-invoices.mjs';
import {
  calculateFirmLedger,
  formatCurrency,
  formatDate,
  getInvoiceDate,
  getInvoiceMonthKey,
  getScopeMonthKeys,
  monthLabel,
  roundCurrency,
  uid,
} from './logic.js?v=27';
import {
  deleteAttachment,
  getAttachment,
  loadState,
  storeAttachment,
  MAX_ATTACHMENT_BYTES,
} from './storage.js?v=43';
import {
  icon,
  escapeHtml,
  statCard,
  firmDisplayName,
  loadPanelState,
  persistState,
  getSelectedFirm,
  ensureSelectedMonth,
  safeMonthValue,
  setModalRoot,
  closeModal,
  openModal,
  labeledInput,
  modalActions,
  updateTopbar,
  renderFabMenu,
  navigateTo,
  rememberContext,
  setPanelTitle,
  appendFirmHistory,
} from './core.js?v=60';
import { warsawDateKey } from './compensation-reminders.mjs?v=4';
import { exportInvoiceDirect, openInvoicePreview } from './invoice.js?v=31';
import { invoiceAccountingFields, getInvoiceMonthOptions, openOwnInvoiceForm } from './invoice-form.js?v=15';
import {
  canReleaseInvoiceNumber,
  releaseInvoiceNumber,
} from './invoice-numbering.mjs?v=1';

// --- State ---
import { PANEL_HOME_PATH } from './routes.mjs?v=4';

let state;
let financePage;
let externalInvoiceNotice = '';

const root = document.getElementById('app');
const modalRoot = document.getElementById('modalRoot');


const ATTACHMENT_ACCEPT = '.pdf,.zip,.jpg,.jpeg,.png,.webp,.gif,.heic,.heif,image/*,application/zip,application/x-zip-compressed';
const ATTACHMENT_HELP = `PDF, zdjęcie lub ZIP, do ${Math.round(MAX_ATTACHMENT_BYTES / 1024 / 1024)} MB`;

function persist(nextState = state) {
  state = persistState(nextState);
  financePage?.onSave(state);
  firm = getSelectedFirm(state);
  rememberContext(state);
}

let firm;

export function bindFinanceInvoices(panelState, callbacks) {
  state = panelState;
  firm = getSelectedFirm(state);
  financePage = callbacks;
}

function removeLinkedWalletEntries(invoiceId) {
  if (!firm) return;
  firm.walletEntries = (firm.walletEntries || []).filter((entry) => entry.linkedInvoiceId !== invoiceId);
}

function removeLinkedExpenses(invoiceId) {
  if (!firm) return;
  firm.expenses = (firm.expenses || []).filter((entry) => entry.linkedInvoiceId !== invoiceId);
}

function findInvoice(id) {
  return firm?.invoices.find((item) => item.id === id) || null;
}

function findInvoiceGlobal(invoiceId, firmId) {
  const f = state.firms.find((x) => x.id === firmId);
  if (!f) return null;
  const inv = f.invoices.find((x) => x.id === invoiceId);
  if (!inv) return null;
  return { invoice: inv, firm: f };
}

function renderInvoiceEditLockStatus(invoice) {
  return invoice.editLock?.locked ? '<span class="table-subline">Edycja zablokowana</span>' : '';
}

function renderInvoiceExportActions(invoice, owner) {
  const invoiceTarget = `data-inv="${invoice.id}" data-firm="${owner.id}"`;
  return `
    <button class="table-action-btn" type="button" data-action="download-invoice-pdf" ${invoiceTarget}>${icon('download')} Pobierz PDF</button>
    <button class="table-action-btn" type="button" data-action="print-invoice" ${invoiceTarget}>${icon('printer')} Drukuj</button>
  `;
}

function renderInvoiceEditActions(invoice, owner) {
  const locked = invoice.editLock?.locked;
  const invoiceTarget = `data-inv="${invoice.id}" data-firm="${owner.id}"`;
  return `
    ${locked ? '' : `<button class="table-action-btn" type="button" data-action="edit-invoice" ${invoiceTarget}>${icon('edit')} Edytuj</button>`}
    ${invoice.kind === 'own' ? `<button class="table-action-btn" type="button"
      data-action="${locked ? 'unlock-invoice-edit' : 'lock-invoice-edit'}" ${invoiceTarget}>
      ${icon('lock')} ${locked ? 'Odblokuj edycję' : 'Zablokuj przed edycją'}</button>` : ''}
  `;
}

function renderAllOwnInvoicesView() {
  const { entries: allOwn, totals } = summarizeOwnInvoices(state.firms);
  return `
    <div class="firm-list-page own-invoices-page">
      <div class="list-page-head">
        <div>
          <p class="eyebrow">Moje faktury</p>
          <h1>Wszystkie faktury własne</h1>
          <div style="font-size:13px;color:var(--text-dim)">
            Łącznie: <strong>${allOwn.length}</strong> faktur z <strong>${new Set(allOwn.map(x => x.firm.id)).size}</strong> firm
          </div>
        </div>
        ${state.firms.length ? `
          <div class="own-invoice-actions">
            <button class="ghost-button compact-button" type="button" data-action="add-global-external-invoice">${icon('plus')}Dodaj fakturę zewnętrzną</button>
            <button class="primary-button compact-button" type="button" data-action="add-global-own-invoice">${icon('plus')}Dodaj fakturę własną</button>
          </div>
        ` : ''}
      </div>

      ${externalInvoiceNotice ? `<p class="external-invoice-notice" role="status">${escapeHtml(externalInvoiceNotice)}</p>` : ''}
      ${allOwn.length === 0 ? `
        <div class="empty-block">
          <p>${state.firms.length ? 'Brak faktur własnych.' : 'Dodaj pierwszą firmę, aby wystawić fakturę.'}</p>
        </div>
      ` : `
        <div class="table-wrap">
          <table class="data-table invoice-table">
            <thead>
              <tr>
                <th class="col-lp">Lp.</th>
                <th class="col-date">Data</th>
                <th class="col-title">Tytuł</th>
                <th class="col-number">Nr FV</th>
                <th class="col-amount">Kwota</th>
                <th class="col-firm">Firma</th>
                <th class="col-actions">Akcje</th>
              </tr>
            </thead>
            <tbody>
              ${allOwn.map(({ invoice, firm }, i) => `
                <tr>
                  <td class="col-lp" data-label="Lp.">${i + 1}</td>
                  <td class="col-date" data-label="Data">${formatDate(getInvoiceDate(invoice))}</td>
                  <td class="col-title" data-label="Tytuł">
                    <strong>${escapeHtml(invoice.title || '-')}</strong>
                    ${renderInvoiceEditLockStatus(invoice)}
                  </td>
                  <td class="col-number" data-label="Nr FV">${escapeHtml(invoice.number || '-')}</td>
                  <td class="col-amount" data-label="Kwota"><div>${renderInvoiceAmount(invoice, firm)}</div></td>
                  <td class="col-firm" data-label="Firma">${escapeHtml(firmDisplayName(firm))}</td>
                  <td class="col-actions" data-label="Akcje">
                    <div class="actions-dropdown">
                      <button class="mini-button actions-toggle" type="button" data-action="toggle-actions" title="Akcje">⋯</button>
                      <div class="actions-menu">
                        <button class="table-action-btn" type="button" data-action="preview-global-invoice" data-inv="${invoice.id}" data-firm="${firm.id}" title="Podgląd faktury">${icon('eye')} Podgląd</button>
                        ${renderInvoiceExportActions(invoice, firm)}
                        <button class="table-action-btn" type="button" data-action="view-global-invoice" data-inv="${invoice.id}" data-firm="${firm.id}" title="Szczegóły">${icon('file')} Szczegóły</button>
                        ${renderInvoiceEditActions(invoice, firm)}
                        ${invoice.attachmentIds?.length ? `<button class="table-action-btn" type="button" data-action="download-global-attachment" data-inv="${invoice.id}" data-firm="${firm.id}">${icon('download')} Pobierz załączniki</button>` : ''}
                      </div>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `}
      <footer class="own-invoice-totals" aria-label="Suma faktur własnych w rozliczeniach">
        <dl>
          ${[['Miesiąc', totals.month], ['Kwartał', totals.quarter], ['Rok', totals.year], ['Zawsze', totals.all]]
            .map(([label, amount]) => `<div><dt>${label}</dt><dd>${formatCurrency(amount / 100)}</dd></div>`).join('')}
        </dl>
      </footer>
    </div>
  `;
}

function renderInvoiceAmount(invoice, owner) {
  const amount = formatCurrency(invoice.amount);
  return isZeroAccountingInvoice(invoice, owner)
    ? `${formatCurrency(0)}<span class="table-subline">Na fakturze: ${amount}</span>` : amount;
}

// --- Invoice row rendering ---
function invoicePaymentLabel(invoice, item, owner) {
  const mode = invoicePaymentMode(invoice);
  if (mode === 'cancelled') return 'Anulowana';
  if (isZeroAccountingInvoice(invoice, owner)) return '0 zł w rozliczeniach';
  if (mode === 'client-account') return 'Pobrano z konta klienta';
  if (mode === 'paid') return 'Opłacona';
  if (item?.remainingCents === 0) return 'Opłacona';
  if (item && item.remainingCents < item.amountCents) return 'Częściowo opłacona · pozostało ' + formatCurrency(item.remainingCents / 100);
  return mode === 'unknown' ? 'Do określenia płatności' : 'Nieopłacona';
}

function renderInvoiceRow(invoice, index, showActions, item) {
  const own = invoice.kind === 'own';
  const kindLabel = own ? 'W' : 'Z';
  const kindTitle = own ? 'Faktura własna' : 'Faktura cudza';
  const paymentLabel = invoicePaymentLabel(invoice, item, firm);
  const budgetFlag = invoice.subtractFromBudget === false && !isZeroAccountingInvoice(invoice, firm)
    ? '<span class="table-subline">Nie odejmuje od budżetu</span>' : '';
  return `
    <tr data-id="${invoice.id}">
      <td class="col-lp" data-label="Lp.">${index + 1}</td>
      <td class="col-date" data-label="Data">${formatDate(getInvoiceDate(invoice))}</td>
      <td class="col-title" data-label="Tytuł">
        <div>
          <strong>${escapeHtml(invoice.title || invoice.vendor || invoice.number || '-')}</strong>
          ${invoice.kind === 'external' && invoice.vendor && invoice.title ? `<span class="table-subline">${escapeHtml(invoice.vendor)}</span>` : ''}
          <span class="table-subline">${paymentLabel}</span>
          ${budgetFlag}
          ${renderInvoiceEditLockStatus(invoice)}
        </div>
      </td>
      <td class="col-number" data-label="Nr FV">${escapeHtml(invoice.number || '-')}</td>
      <td class="col-amount" data-label="Kwota"><div>${renderInvoiceAmount(invoice, firm)}</div></td>
      <td class="col-kind" data-label="Typ">
        <span class="kind-badge kind-${invoice.kind}" title="${escapeHtml(kindTitle)}">${kindLabel}</span>
      </td>
      ${!showActions ? '' : `
        <td class="col-actions" data-label="Akcje">
          <div class="actions-dropdown">
            <button class="mini-button actions-toggle" type="button" data-action="toggle-actions" title="Akcje">⋯</button>
            <div class="actions-menu">
              <button class="table-action-btn" type="button" data-action="preview-invoice" data-id="${invoice.id}" title="Podglad faktury">${icon('eye')} Podglad</button>
              ${own ? renderInvoiceExportActions(invoice, firm) : ''}
              <button class="table-action-btn" type="button" data-action="view-invoice" data-id="${invoice.id}" title="Szczegoly">${icon('file')} Szczegoly</button>
              ${!own || invoice.attachmentIds?.length ? `<button class="table-action-btn" type="button" data-action="download-attachment" data-id="${invoice.id}">${icon('download')} ${own ? 'Pobierz załączniki' : 'Pobierz'}</button>` : ''}
              ${renderInvoiceEditActions(invoice, firm)}
              ${invoice.status !== 'cancelled' ? `<button class="table-action-btn tone-amber" type="button" data-action="cancel-invoice" data-id="${invoice.id}">${icon('x-circle')} Anuluj</button>` : ''}
              <button class="table-action-btn tone-danger" type="button" data-action="delete-invoice" data-id="${invoice.id}" title="Usun">${icon('trash')} Usun</button>
            </div>
          </div>
        </td>
      `}
    </tr>
  `;
}

export function renderInvoiceTable(invoices, emptyMessage, showActions = false, groupByMonth = false, account = receivables(firm)) {
  if (invoices.length === 0) {
    return `
      <div class="empty-block compact">
        <p>${emptyMessage}</p>
      </div>
    `;
  }
  return `
    <div class="table-wrap">
      <table class="data-table invoice-table">
        <thead>
          <tr>
            <th class="col-lp">Lp.</th>
            <th class="col-date">Data</th>
            <th class="col-title">Tytuł</th>
            <th class="col-number">Nr FV</th>
            <th class="col-amount">Kwota</th>
            <th class="col-kind">Z/W</th>
            ${showActions ? '<th class="col-actions">Akcje</th>' : ''}
          </tr>
        </thead>
        <tbody>
          ${(() => {
            let currentMonth = '';
            return invoices.map((invoice, index) => {
              const month = getInvoiceMonthKey(invoice);
              const separator = groupByMonth && month !== currentMonth
                ? `<tr class="month-separator-row"><td colspan="${showActions ? 7 : 6}">${monthLabel(month)}</td></tr>`
                : '';
              currentMonth = month;
              return separator + renderInvoiceRow(invoice, index, showActions, account.byKey.get('invoice:' + invoice.id));
            }).join('');
          })()}
        </tbody>
      </table>
    </div>
  `;
}

function getFilteredInvoices(kind) {
  const selectedMonth = state.ui.selectedMonth;
  let allInvoices = [...firm.invoices];
  allInvoices = filterInvoicesByMonth(allInvoices, selectedMonth);
  allInvoices.sort((a, b) => getInvoiceDate(b).localeCompare(getInvoiceDate(a)));

  if (kind === 'own') {
    return allInvoices.filter((inv) => inv.kind === 'own' && inv.status !== 'cancelled');
  }
  if (kind === 'external') {
    return allInvoices.filter((inv) => inv.kind === 'external' && inv.status !== 'cancelled');
  }
  if (kind === 'cancelled') {
    return allInvoices.filter((inv) => inv.status === 'cancelled');
  }
  return [];
}

function openInvoicesKindModal(kind) {
  const titles = { own: 'Faktury wlasne', external: 'Faktury zewnetrzne', cancelled: 'Faktury anulowane' };
  const invoices = getFilteredInvoices(kind);
  const title = titles[kind] || 'Faktury';
  openModal(title, `<div data-invoice-kind-filter="${kind}">${renderInvoiceTable(invoices, 'Brak faktur tego typu.', true)}</div>`, { wide: true });
}

function monthLabelSafe(value) {
  if (value === '__all__') return 'Razem';
  if (value === '__year__') return 'Ten rok';
  if (value === '__quarter__') return 'Ten kwartał';
  return monthLabel(value);
}

function invoiceStatusFilterLabel(value) {
  if (value === 'unpaid') return 'Do zapłaty';
  if (value === 'paid') return 'Opłacone';
  return 'Wszystko';
}

function renderInvoiceStatusFilter(active) {
  const options = [
    { value: 'all', label: 'Wszystko' },
    { value: 'unpaid', label: 'Do zapłaty' },
    { value: 'paid', label: 'Opłacone' },
  ];
  return `
    <div class="segmented-filter" role="group" aria-label="Filtr statusu faktur">
      ${options.map((option) => `
        <button
          class="segmented-filter-button ${active === option.value ? 'is-active' : ''}"
          type="button"
          data-action="set-invoice-status-filter"
          data-filter="${option.value}"
        >${option.label}</button>
      `).join('')}
    </div>
  `;
}

function filterInvoicesByMonth(invoices, selectedMonth) {
  const ledger = calculateFirmLedger(firm);
  const scopeMonths = new Set(getScopeMonthKeys(ledger, selectedMonth));
  if (scopeMonths.size === 0) {
    return selectedMonth && !String(selectedMonth).startsWith('__')
      ? invoices.filter((inv) => getInvoiceMonthKey(inv) === selectedMonth)
      : invoices;
  }
  return invoices.filter((inv) => scopeMonths.has(getInvoiceMonthKey(inv)));
}

function renderInvoices() {
  const selectedMonth = state.ui.selectedMonth;
  const statusFilter = state.ui.invoiceStatusFilter || 'all';
  let allInvoices = [...firm.invoices];
  allInvoices = filterInvoicesByMonth(allInvoices, selectedMonth);
  allInvoices.sort((a, b) => getInvoiceDate(b).localeCompare(getInvoiceDate(a)));

  const account = receivables(firm);
  const unpaidInvoices = allInvoices.filter((inv) => account.byKey.get('invoice:' + inv.id)?.remainingCents > 0
    || (invoicePaymentMode(inv) === 'unknown' && !isZeroAccountingInvoice(inv, firm)));
  const paidInvoices = allInvoices.filter((inv) => invoicePaymentMode(inv) !== 'cancelled' && !unpaidInvoices.includes(inv));
  return `
    <section class="section-band">
      <div class="panel-head panel-head-3col">
        <div>
          <p class="eyebrow">Firma</p>
          <h3>${escapeHtml(firmDisplayName(firm))}</h3>
        </div>
        <div class="panel-head-center">
          <p class="eyebrow">Okres rozliczeniowy</p>
          <h3>${monthLabelSafe(selectedMonth)}</h3>
        </div>
        <div class="panel-head-right">
          <div class="display-dropdown">
            <button class="ghost-button" type="button" data-action="toggle-display-filter">
              ${icon('eye')} Wyswietl
            </button>
            <div class="display-menu" data-display-menu>
              <button class="table-action-btn" type="button" data-action="show-filter-own">Faktury wlasne</button>
              <button class="table-action-btn" type="button" data-action="show-filter-external">Faktury zewnetrzne</button>
              <button class="table-action-btn" type="button" data-action="show-filter-cancelled">Faktury anulowane</button>
            </div>
          </div>
        </div>
      </div>

      <div class="invoice-filter-row">
        <div>
          <p class="eyebrow">Status</p>
          <h4>${invoiceStatusFilterLabel(statusFilter)}</h4>
        </div>
        ${renderInvoiceStatusFilter(statusFilter)}
      </div>

      <hr class="section-hr">

      ${statusFilter !== 'paid' && unpaidInvoices.length > 0 ? `
        <div class="invoices-section invoices-unpaid">
          <div class="invoices-section-head">
            <h4 class="invoices-section-title tone-rose">● NIEOPLACONE</h4>
            <span class="invoices-section-count">${unpaidInvoices.length}</span>
          </div>
          ${renderInvoiceTable(unpaidInvoices, 'Brak nieoplaconych faktur.', true, selectedMonth === '__all__')}
        </div>
      ` : ''}

        ${statusFilter !== 'unpaid' && paidInvoices.length ? `<div class="invoices-section"><h4>Rozliczone faktury</h4>
          ${renderInvoiceTable(paidInvoices, '', true, selectedMonth === '__all__', account)}</div>` : ''}
        ${statusFilter === 'unpaid' && unpaidInvoices.length === 0 ? '<div class="empty-block"><p>Brak faktur do zapłaty w tym zakresie.</p></div>' : ''}
        ${statusFilter === 'paid' && paidInvoices.length === 0 ? '<div class="empty-block"><p>Brak opłaconych faktur w tym zakresie.</p></div>' : ''}


    </section>
  `;
}

// --- Firm selector rendering ---
function renderFirmSelector() {
  return `
    <div class="firm-detail-page">
      <section class="main-area">
        ${renderInvoices()}
      </section>
      ${renderFabMenu('issue-invoice')}
    </div>
  `;
}

// --- Modals ---
function openInvoiceEdit(invoice, invoiceFirm = firm) {
  if (!invoiceFirm) return;
  if (invoice.kind === 'own') {
    return openOwnInvoiceForm({
      state,
      firm: invoiceFirm,
      invoice,
      onSave: () => {
        persist();
        render();
      },
    });
  }
  openExternalInvoiceForm(invoice, invoiceFirm);
}

function openExternalInvoiceForm(existingInvoice = null, fixedFirm = firm) {
  if (!fixedFirm && !state.firms.length) return;
  const fixedFirmId = fixedFirm?.id;
  const isEdit = Boolean(existingInvoice);
  const addedDate = warsawDateKey();
  const currentMonth = addedDate.slice(0, 7);
  const previousMonthEnd = new Date(currentMonth + '-01T00:00:00Z');
  previousMonthEnd.setUTCDate(0);
  const defaultMonth = previousMonthEnd.toISOString().slice(0, 7);
  function availableMonths(company) {
    return getInvoiceMonthOptions(company, currentMonth, defaultMonth);
  }
  const monthOptions = availableMonths(fixedFirm);

  openModal(
    isEdit ? 'Edytuj fakturę zewnętrzną' : 'Dodaj fakturę zewnętrzną',
    `
      <form id="externalInvoiceForm" class="form-grid form-grid--single">
        <fieldset class="external-invoice-fields">
          ${isEdit ? '' : `
            <div class="invoice-drop-zone" data-invoice-drop tabindex="0" aria-label="Pole załącznika faktury">
              <strong>Przeciągnij lub wklej fakturę</strong>
              <span>${ATTACHMENT_HELP}</span>
              <div class="invoice-file-actions">
                <button type="button" class="ghost-button" data-file-picker>Wybierz plik</button>
                <button type="button" class="ghost-button" data-clear-file hidden>Usuń plik</button>
              </div>
              <input type="file" name="file" accept="${ATTACHMENT_ACCEPT}" hidden />
              <span data-invoice-file role="status" hidden></span>
            </div>
          `}
          ${fixedFirm ? '' : labeledInput({ name: 'firmId', label: 'Firma', type: 'select', required: true,
            options: [{ value: '', label: 'Wybierz firmę' }, ...state.firms.map((item) => ({
              value: escapeHtml(item.id), label: escapeHtml(firmDisplayName(item)),
            }))],
          })}
          ${labeledInput({ name: 'title', label: 'Nazwa faktury', value: existingInvoice?.title || '', required: true })}
          <div class="form-row">
            ${labeledInput({ name: 'number', label: 'Nr FV', value: existingInvoice?.number || '', required: true })}
            ${labeledInput({ name: 'amount', label: 'Kwota', type: 'number', value: existingInvoice?.amount ?? '', min: '0.01', step: '0.01', required: true })}
          </div>
          ${isEdit ? '' : labeledInput({ name: 'month', label: 'Okres rozliczeniowy', type: 'select',
            value: defaultMonth,
            options: monthOptions.map((month) => ({ value: month, label: monthLabel(month) })),
          })}
          ${labeledInput({ name: 'issueDate', label: 'Data wystawienia', type: 'date',
            value: existingInvoice?.issueDate || existingInvoice?.recordedDate || addedDate, required: true })}
          ${invoiceAccountingFields(existingInvoice)}
          <p class="form-warning" data-invoice-error role="alert" hidden></p>
          ${modalActions(isEdit ? 'Zapisz zmiany' : 'Dodaj fakturę')}
        </fieldset>
      </form>
    `,
    { wide: true }
  );

  const form = document.getElementById('externalInvoiceForm');
  const firmSelect = form.elements.namedItem('firmId');
  const monthSelect = form.elements.namedItem('month');
  const fieldset = form.querySelector('fieldset');
  const dialogClose = form.closest('.modal-card').querySelector('[data-action="close-modal"]');
  const submitButton = form.querySelector('[type="submit"]');
  const dropZone = form.querySelector('[data-invoice-drop]');
  const fileInput = form.elements.namedItem('file');
  const titleInput = form.elements.namedItem('title');
  const fileStatus = form.querySelector('[data-invoice-file]');
  const clearFileButton = form.querySelector('[data-clear-file]');
  const errorMessage = form.querySelector('[data-invoice-error]');
  let file = null;

  function showError(message = '') {
    errorMessage.textContent = message;
    errorMessage.hidden = !message;
  }

  firmSelect?.addEventListener('change', () => {
    const company = state.firms.find((item) => item.id === firmSelect.value);
    const months = availableMonths(company);
    const selected = monthSelect.value;
    monthSelect.replaceChildren(...months.map((month) => new Option(monthLabel(month), month)));
    monthSelect.value = months.includes(selected) ? selected : defaultMonth;
    showError();
  });

  function selectFile(files) {
    if (!files.length || fieldset.disabled) return;
    if (files.length !== 1) {
      showError('Dodaj jeden dokument na fakturę.');
      return;
    }
    const selectedFile = files[0];
    const supported = /\.(pdf|zip|jpe?g|png|webp|gif|hei[cf])$/i.test(selectedFile.name)
      || /^(image\/|application\/(pdf|zip|x-zip-compressed)$)/i.test(selectedFile.type);
    if (!supported || !selectedFile.size || selectedFile.size > MAX_ATTACHMENT_BYTES) {
      showError(`Wybierz plik w obsługiwanym formacie. ${ATTACHMENT_HELP}.`);
      return;
    }
    file = selectedFile;
    titleInput.value = file.name.replace(/\.[^.]+$/, '') || file.name;
    titleInput.setCustomValidity('');
    fileStatus.textContent = file.name;
    fileStatus.hidden = false;
    clearFileButton.hidden = false;
    showError();
  }

  titleInput.addEventListener('input', () => titleInput.setCustomValidity(''));

  if (dropZone) {
    dropZone.querySelector('[data-file-picker]').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => {
      selectFile(fileInput.files);
      fileInput.value = '';
    });
    clearFileButton.addEventListener('click', () => {
      file = null;
      fileStatus.hidden = true;
      fileStatus.textContent = '';
      clearFileButton.hidden = true;
      showError();
      dropZone.focus();
    });
    dropZone.addEventListener('dragover', (event) => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      dropZone.classList.add('is-dragover');
    });
    dropZone.addEventListener('dragleave', (event) => {
      if (!dropZone.contains(event.relatedTarget)) dropZone.classList.remove('is-dragover');
    });
    dropZone.addEventListener('drop', (event) => {
      event.preventDefault();
      dropZone.classList.remove('is-dragover');
      selectFile(event.dataTransfer.files);
    });
    form.addEventListener('paste', (event) => {
      const clipboard = event.clipboardData;
      const files = clipboard?.files.length ? clipboard.files : [...(clipboard?.items || [])]
        .filter((item) => item.kind === 'file')
        .map((item) => item.getAsFile())
        .filter(Boolean);
      if (!files?.length) return;
      event.preventDefault();
      selectFile(files);
    });
    dropZone.focus();
  } else {
    titleInput.focus();
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (fieldset.disabled) return;
    const data = new FormData(form);
    const firmId = fixedFirmId || data.get('firmId');
    let company = state.firms.find((item) => item.id === firmId);
    if (!company) {
      showError('Wybierz firmę z listy.');
      return;
    }
    const title = String(data.get('title') || '').trim();
    if (!title) {
      titleInput.setCustomValidity('Podaj nazwę faktury.');
      titleInput.reportValidity();
      return;
    }
    const number = String(data.get('number') || '').trim();
    const amount = roundCurrency(data.get('amount'));
    if (!number || !Number.isFinite(amount) || amount <= 0) {
      showError('Podaj numer faktury i kwotę większą od zera.');
      return;
    }
    const month = existingInvoice ? getInvoiceMonthKey(existingInvoice) : String(data.get('month') || '');
    if (!isEdit && !availableMonths(company).includes(month)) return;

    const skipAccounting = data.has('skipAccounting');
    const attachmentId = file ? uid() : null;
    const createdAt = new Date().toISOString();
    if (file) {
      fieldset.disabled = true;
      dialogClose.disabled = true;
      submitButton.textContent = 'Zapisywanie…';
      showError();
      try {
        await storeAttachment({ id: attachmentId, name: file.name, type: file.type, blob: file });
      } catch {
        showError('Nie udało się zapisać załącznika. Spróbuj ponownie.');
        return;
      } finally {
        fieldset.disabled = false;
        dialogClose.disabled = false;
        submitButton.textContent = 'Dodaj fakturę';
      }
    }

    company = state.firms.find((item) => item.id === firmId);
    if (!form.isConnected || !company || (fixedFirmId && firm?.id !== fixedFirmId)) {
      if (attachmentId) void deleteAttachment(attachmentId);
      if (form.isConnected) showError('Nie znaleziono firmy do zapisania faktury.');
      return;
    }

    const storedInvoice = isEdit ? company.invoices.find((item) => item.id === existingInvoice.id) : null;
    if (isEdit && !storedInvoice) {
      showError('Nie znaleziono faktury do edycji.');
      return;
    }
    const previousInvoice = storedInvoice ? invoiceOperationDetails(storedInvoice) : null;
    const previousFirm = structuredClone(company);
    const previousMonth = state.ui.selectedMonth;
    const invoice = storedInvoice || {
      id: uid(),
      kind: 'external',
      source: 'manual',
      month,
      recordedDate: warsawDateKey(new Date(createdAt)),
      status: 'issued',
      paidBy: null,
      vatMode: 'zw',
      category: 'inne',
      items: [],
      attachmentIds: attachmentId ? [attachmentId] : [],
      createdAt,
    };
    Object.assign(invoice, { title, number, amount, issueDate: data.get('issueDate'), paymentMode: data.get('paymentMode'),
      skipAccounting, subtractFromBudget: !data.has('skipBudget') });

    if (!isEdit) company.invoices.push(invoice);
    company.updatedAt = createdAt;
    if (fixedFirmId) state.ui.selectedMonth = month;
    appendFirmHistory(company, {
      area: 'invoice',
      action: isEdit ? 'edit' : 'create',
      title: isEdit ? 'Zmieniono fakturę kosztową' : 'Dodano fakturę kosztową',
      amount,
      meta: { invoice: invoiceOperationDetails(invoice), ...(previousInvoice ? { previousInvoice } : {}) },
    });
    try {
      persist();
    } catch {
      state.firms = state.firms.map((item) => item.id === firmId ? previousFirm : item);
      state.ui.selectedMonth = previousMonth;
      firm = getSelectedFirm(state);
      if (attachmentId) void deleteAttachment(attachmentId);
      showError('Nie udało się zapisać faktury. Spróbuj ponownie.');
      return;
    }
    if (!fixedFirmId) externalInvoiceNotice = `Faktura zewnętrzna zapisana dla firmy ${firmDisplayName(company)}.`;
    closeModal();
    render();
  });
}

async function openAttachmentById(id) {
  const attachment = await getAttachment(id);
  if (!attachment?.blob) {
    window.alert('Nie udalo sie odczytac pliku.');
    return;
  }
  const url = URL.createObjectURL(attachment.blob);
  window.open(url, '_blank', 'noopener,noreferrer');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function downloadAttachmentById(id) {
  const attachment = await getAttachment(id);
  if (!attachment?.blob) {
    window.alert('Nie udalo sie odczytac pliku.');
    return;
  }
  const url = URL.createObjectURL(attachment.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = attachment.name || 'zalacznik';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function deleteInvoice(id) {
  const invoice = findInvoice(id);
  if (!firm || !invoice) return;

  const canFreeNumber = canReleaseInvoiceNumber(state, invoice);

  const msg = canFreeNumber
    ? 'Usunac ten dokument? Numer faktury zostanie zwolniony i bedzie mogl byc ponownie uzyty.'
    : 'Usunac ten dokument? Numer faktury NIE zostanie zwolniony.';

  if (!window.confirm(msg)) return;

  for (const attachmentId of invoice.attachmentIds || []) {
    await deleteAttachment(attachmentId);
  }
  releaseInvoiceNumber(state, invoice);
  firm.invoices = firm.invoices.filter((item) => item.id !== id);
  removeLinkedWalletEntries(id);
  firm.expenses = firm.expenses.filter((item) => item.linkedInvoiceId !== id);
  firm.updatedAt = new Date().toISOString();
  appendFirmHistory(firm, {
    area: 'invoice',
    action: 'delete',
    title: invoice.kind === 'own' ? 'Usunięto fakturę własną' : 'Usunięto fakturę kosztową',
    amount: invoice.amount,
    meta: { invoice: invoiceOperationDetails(invoice) },
  });

  persist();
  render();
}

// --- Invoice Detail Modal ---
function openInvoiceDetailModal(invoice, owner = firm) {
  const items = invoice.items || [];
  const kindLabel = invoice.kind === 'own' ? 'Wlasna' : 'Zewnetrzna';
  const paidLabel = invoicePaymentLabel(invoice, receivables(owner).byKey.get('invoice:' + invoice.id), owner);
  const budgetLabel = isZeroAccountingInvoice(invoice, owner)
    ? ''
    : invoice.subtractFromBudget === false
      ? 'Nie odejmuje od budżetu'
      : 'Odejmuje od budżetu';
  const itemsHtml = items.length === 0
    ? '<p style="text-align:center;color:var(--text-dim);padding:12px">Brak pozycji.</p>'
    : `<table class="data-table" style="margin:0">
        <thead>
          <tr>
            <th style="width:40px">Lp.</th>
            <th>Opis</th>
            <th style="width:80px;text-align:right">Ilość</th>
            <th style="width:120px;text-align:right">Cena</th>
            <th style="width:120px;text-align:right">Wartość</th>
          </tr>
        </thead>
        <tbody>
          ${items.map((item, i) => `
            <tr>
              <td>${i + 1}</td>
              <td>${escapeHtml(item.description || '-')}</td>
              <td style="text-align:right">${item.quantity || 1}</td>
              <td style="text-align:right">${formatCurrency(item.unitPrice)}</td>
              <td style="text-align:right">${formatCurrency((item.unitPrice || 0) * (item.quantity || 1))}</td>
            </tr>
          `).join('')}
        </tbody>
        <tfoot style="border-top:2px solid var(--border);">
          <tr>
            <td colspan="4" style="text-align:right;font-weight:700">RAZEM:</td>
            <td style="text-align:right;font-weight:700">${formatCurrency(invoice.amount)}</td>
          </tr>
        </tfoot>
      </table>`;

  const attachmentsHtml = invoice.attachmentIds?.length ? `
    <section class="invoice-detail-attachments">
      <div class="invoice-detail-section-head">
        <strong>Załączniki</strong>
        <span>${invoice.attachmentIds.length} ${invoice.attachmentIds.length === 1 ? 'plik' : 'pliki'}</span>
      </div>
      <div class="invoice-attachment-list">
        ${invoice.attachmentIds.map((aid, i) => `
          <button class="attachment-pill invoice-attachment-pill" type="button" data-action="open-attachment" data-attachment-id="${aid}">
            ${icon('file')}
            <span>Załącznik ${i + 1}</span>
          </button>
        `).join('')}
      </div>
    </section>
  ` : '';

  const html = `
    <div class="invoice-detail-stack">
      <div class="invoice-detail-header">
        <div class="invoice-detail-number">
          <strong>${escapeHtml(invoice.number || '-')}</strong>
          <span class="kind-badge kind-${invoice.kind}">${kindLabel}</span>
        </div>
        <div class="invoice-detail-title">
          ${escapeHtml(invoice.title || '')}
          ${invoice.kind === 'external' && invoice.vendor ? '&middot; ' + escapeHtml(invoice.vendor) : ''}
        </div>
        <div class="invoice-detail-meta">
          ${invoice.recordedDate && !invoice.issueDate ? 'Dodano ' : ''}${formatDate(getInvoiceDate(invoice))} &middot; ${paidLabel}
          ${budgetLabel ? '&middot; ' + budgetLabel : ''}
        </div>
      </div>
      ${itemsHtml}
      ${attachmentsHtml}
      ${invoice.notes ? `<div style="border-top:1px solid var(--border);padding-top:8px;font-size:13px;color:var(--text-dim)"><strong>Notatki:</strong> ${escapeHtml(invoice.notes)}</div>` : ''}
    </div>
  `;
  openModal('Szczegóły faktury — ' + (invoice.number || '-'), html, { wide: true });
}

// --- Event Handling ---
export function handleInvoiceClick(event) {
  // Klikniecie w backdrop nie zamyka kreatora
  if (event.target instanceof HTMLElement && event.target.classList.contains('modal-overlay')) {
    return;
  }

  const target = event.target.closest('[data-action]');
  if (!target) return;

  const { action } = target.dataset;

  if (action === 'close-modal') return closeModal();
  // Zamknij menu akcji po kliknieciu dowolnej akcji (oprocz toggle)
  if (action !== 'toggle-actions' && action !== 'toggle-display-filter') {
    document.querySelectorAll('.actions-menu.open').forEach((m) => m.classList.remove('open'));
  }

  if (action === 'issue-invoice') return openExternalInvoiceForm();
  if (action === 'add-global-external-invoice') return openExternalInvoiceForm(null, null);
  if (action === 'open-own-invoice' || action === 'add-global-own-invoice') {
    const invoiceFirm = action === 'open-own-invoice' ? firm : null;
    if (!invoiceFirm && (action === 'open-own-invoice' || !state.firms.length)) return;
    return openOwnInvoiceForm({
      state,
      firm: invoiceFirm,
      onSave: () => {
        persist();
        render();
      },
    });
  }

  if (action === 'select-month-dropdown') {
    // handled by change event
    return;
  }

  if (action === 'set-invoice-status-filter') {
    state.ui.invoiceStatusFilter = target.dataset.filter || 'all';
    persist();
    return render();
  }

  if (action === 'preview-invoice') {
    const invoice = findInvoice(target.dataset.id);
    if (!invoice) return;
    // Dla faktury zewnetrznej otworz zalacznik zamiast podgladu wlasnego wydruku
    if (invoice.kind === 'external' && invoice.attachmentIds?.length) {
      for (const attachmentId of invoice.attachmentIds) {
        void openAttachmentById(attachmentId);
      }
      return;
    }
    openInvoicePreview({
      invoice,
      firm,
      issuer: state.settings.issuer,
      onCancel: () => {},
    });
    return;
  }
  if (action === 'download-attachment') {
    const invoice = findInvoice(target.dataset.id);
    if (!invoice) return;
    if (invoice.attachmentIds?.length) {
      for (const attachmentId of invoice.attachmentIds) {
        void downloadAttachmentById(attachmentId);
      }
    } else {
      openInvoicePreview({
        invoice,
        firm,
        issuer: state.settings.issuer,
        downloadOnLoad: true,
      });
    }
    return;
  }
  if (action === 'download-invoice-pdf' || action === 'print-invoice') {
    const result = findInvoiceGlobal(target.dataset.inv, target.dataset.firm);
    if (result?.invoice.kind !== 'own') return;
    return void exportInvoiceDirect({ ...result, issuer: state.settings.issuer, print: action === 'print-invoice' });
  }
  if (action === 'view-invoice') {
    const invoice = findInvoice(target.dataset.id);
    if (!invoice) return;
    openInvoiceDetailModal(invoice);
    return;
  }
  if (action === 'toggle-actions') {
    const menu = target.closest('.actions-dropdown')?.querySelector('.actions-menu');
    if (!menu) return;
    document.querySelectorAll('.actions-menu.open').forEach((m) => {
      if (m !== menu) m.classList.remove('open');
    });
    if (!menu.classList.toggle('open')) return;
    const rect = target.getBoundingClientRect();
    menu.style.left = '0px';
    const { width, height } = menu.getBoundingClientRect();
    const top = rect.bottom + height + 4 > window.innerHeight - 8 ? rect.top - height - 4 : rect.bottom + 4;
    menu.style.left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)) + 'px';
    menu.style.top = Math.max(8, top) + 'px';
    return;
  }
  if (action === 'preview-global-invoice') {
    const result = findInvoiceGlobal(target.dataset.inv, target.dataset.firm);
    if (!result) return;
    const { invoice, firm: invFirm } = result;
    // Dla faktury zewnetrznej otworz zalacznik
    if (invoice.kind === 'external' && invoice.attachmentIds?.length) {
      for (const attachmentId of invoice.attachmentIds) {
        void openAttachmentById(attachmentId);
      }
      return;
    }
    openInvoicePreview({
      invoice,
      firm: invFirm,
      issuer: state.settings.issuer,
      onCancel: () => {},
    });
    return;
  }
  if (action === 'view-global-invoice') {
    const result = findInvoiceGlobal(target.dataset.inv, target.dataset.firm);
    if (!result) return;
    openInvoiceDetailModal(result.invoice, result.firm);
    return;
  }
  if (action === 'download-global-attachment') {
    const result = findInvoiceGlobal(target.dataset.inv, target.dataset.firm);
    if (!result?.invoice.attachmentIds?.length) return;
    for (const attachmentId of result.invoice.attachmentIds) {
      void downloadAttachmentById(attachmentId);
    }
    return;
  }
  if (action === 'toggle-display-filter') {
    const menu = document.querySelector('[data-display-menu]');
    if (!menu) return;
    // Zamknij wszystkie actions-menu
    document.querySelectorAll('.actions-menu.open').forEach((m) => m.classList.remove('open'));
    const isOpen = menu.classList.contains('open');
    if (!isOpen) {
      const btn = target.closest('button') || target;
      const rect = btn.getBoundingClientRect();
      menu.style.left = Math.max(8, rect.right - 200) + 'px';
      menu.style.top = (rect.bottom + 4) + 'px';
    }
    menu.classList.toggle('open');
    return;
  }
  if (action === 'show-filter-own') {
    closeModal();
    return setTimeout(() => openInvoicesKindModal('own'), 50);
  }
  if (action === 'show-filter-external') {
    closeModal();
    return setTimeout(() => openInvoicesKindModal('external'), 50);
  }
  if (action === 'show-filter-cancelled') {
    closeModal();
    return setTimeout(() => openInvoicesKindModal('cancelled'), 50);
  }
  if (action === 'cancel-invoice') {
    const invoice = findInvoice(target.dataset.id);
    if (!invoice) return;
    if (!window.confirm('Anulowac te fakture? Numer faktury zostanie zachowany, ale faktura zniknie z listy.')) return;
    const previousInvoice = invoiceOperationDetails(invoice);
    invoice.status = 'cancelled';
    invoice.paidBy = null;
    firm.updatedAt = new Date().toISOString();
    appendFirmHistory(firm, {
      area: 'invoice',
      action: 'cancel',
      title: 'Anulowano fakturę',
      amount: invoice.amount,
      meta: { invoice: invoiceOperationDetails(invoice), previousInvoice },
    });
    persist();
    // Zamknij menu
    document.querySelectorAll('.actions-menu.open').forEach((m) => m.classList.remove('open'));
    return render();
  }
  if (action === 'edit-invoice') {
    const result = findInvoiceGlobal(target.dataset.inv, target.dataset.firm);
    if (!result) return;
    closeModal();
    return openInvoiceEdit(result.invoice, result.firm);
  }
  if (action === 'lock-invoice-edit' || action === 'unlock-invoice-edit') {
    const latest = loadState();
    const owner = latest.firms.find((item) => item.id === target.dataset.firm);
    const invoice = owner?.invoices.find((item) => item.id === target.dataset.inv);
    if (invoice?.kind !== 'own') return;

    const locked = action === 'lock-invoice-edit';
    const updatedAt = new Date().toISOString();
    invoice.editLock = { locked, updatedAt };
    owner.updatedAt = updatedAt;
    const filter = target.closest('[data-invoice-kind-filter]')?.dataset.invoiceKindFilter;
    try {
      persist({ ...latest, ui: state.ui });
    } catch {
      window.alert('Nie udało się zmienić blokady edycji faktury. Spróbuj ponownie.');
      return;
    }
    render();
    if (filter) openInvoicesKindModal(filter);
    return;
  }
  if (action === 'delete-invoice') return void deleteInvoice(target.dataset.id);
  if (action === 'open-attachment') return void openAttachmentById(target.dataset.attachmentId);
  if (firm && (action === 'add-wallet-expense' || action === 'add-wallet-income')) return navigateTo('balance', firm.id);
}

// --- Render ---
function render() {
  if (financePage) return financePage.render();
  firm = getSelectedFirm(state);
  const section = state.ui.activeTab;
  if (!firm && section !== 'my-invoices') return window.location.replace(PANEL_HOME_PATH);

  try {
    if (firm) ensureSelectedMonth(firm, state);
    root.innerHTML = firm ? renderFirmSelector() : renderAllOwnInvoicesView();
    updateTopbar(state, section);
    setPanelTitle(section, firm);
    rememberContext(state);
  } catch (e) {
    root.innerHTML = `
      <div style="padding: 40px; color: #f44; font-family: monospace;">
        <h2>Blad renderowania</h2>
        <pre>${escapeHtml(e.message)}</pre>
      </div>
    `;
  }
}

export async function startInvoicePage() {
  state = await loadPanelState();
  firm = getSelectedFirm(state);
  setModalRoot(modalRoot);
  // --- Init ---
  document.body.addEventListener('click', handleInvoiceClick);

  // Zamknij dropdowny po kliknięciu poza menu
  document.body.addEventListener('click', (event) => {
    if (!event.target.closest('.actions-dropdown')) {
      document.querySelectorAll('.actions-menu.open').forEach((m) => m.classList.remove('open'));
    }
    if (!event.target.closest('.display-dropdown')) {
      const dm = document.querySelector('[data-display-menu].open');
      if (dm) dm.classList.remove('open');
    }
  });

  document.body.addEventListener('change', (event) => {
    const firmTarget = event.target.closest('[data-action="select-firm-dropdown"]');
    if (firmTarget) {
      if (!state.firms.some((item) => item.id === firmTarget.value)) return;
      return navigateTo('invoices', firmTarget.value);
    }

    const target = event.target.closest('[data-action="select-month-dropdown"]');
    if (!target) return;
    if (!firm) return;

    state.ui.selectedMonth = target.value;
    persist();
    render();
  });

  render();

  restoreInvoicePreview();
}

export function restoreInvoicePreview() {
  // Przywróć podgląd faktury podczas odświeżenia tego samego widoku.
  const previewKey = 'ijanicki_firma_previewInvoice';
  const rawPreview = sessionStorage.getItem(previewKey);
  if (rawPreview) {
    sessionStorage.removeItem(previewKey);
    try {
      const saved = JSON.parse(rawPreview);
      if (saved.invoice && saved.issuer && (state.ui.activeTab === 'my-invoices' || saved.firm?.id === firm?.id)) {
        const restoredFirm = state.firms.find((item) => item.id === saved.firm?.id) || saved.firm;
        openInvoicePreview({ invoice: saved.invoice, firm: restoredFirm, issuer: saved.issuer });
      }
    } catch (_) { /* ignoruj błędy parsowania */ }
  }
}
