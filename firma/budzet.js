import { buildFirmOperations, depositOperationDetails, filterFirmOperations, operationAreas } from './operations.mjs?v=2';
import { receivables, planDeposit, correctDeposit, removeDeposit, depositEditContext, isClientDeposit, isPreviousSettlement } from './receivables.mjs?v=2';
import { financeInvoiceGroups, financeSummary } from './finance-summary.mjs?v=2';
import { bindFinanceInvoices, handleInvoiceClick, renderInvoiceTable, restoreInvoicePreview } from './faktury.js?v=69';
import {
  formatCurrency,
  formatDate,
  getBudgetExpenses,
  monthFromDate,
  monthLabel,
  roundCurrency,
  uid,
} from './logic.js?v=27';
import {
  flushSync,
  loadState,
} from './storage.js?v=42';
import {
  icon,
  escapeHtml,
  firmDisplayName,
  statCard,
  loadPanelState,
  persistState,
  getSelectedFirm,
  setModalRoot,
  closeModal,
  openModal,
  labeledInput,
  modalActions,
  updateTopbar,
  renderFirmList,
  navigateTo,
  rememberContext,
  setPanelTitle,
  appendFirmHistory,
} from './core.js?v=57';
import {
  COMPENSATION_FREQUENCY_OPTIONS,
  compensationAmountCents,
  compensationFrequencyLabel,
  compensationPeriodRange,
  compensationWeekKey,
  getCompensationPayments,
  matchLegacyCompensationEntries,
  normalizeCompensationReminder,
  warsawDateKey,
} from './compensation-reminders.mjs?v=4';
import {
  BUDGET_FREQUENCY_OPTIONS,
  MAX_BUDGET_AMOUNT_CENTS,
  getBudgetPeriods,
  getBudgetPlan,
  getBudgetSpent,
  hasBudgetPlan,
  removeBudgetPlan,
} from './budget-schedule.mjs?v=2';
import { LOGIN_PATH, PANEL_HOME_PATH } from './routes.mjs?v=4';
import { logout } from './auth.js?v=20';

// --- State ---
let state = await loadPanelState();

const root = document.getElementById('app');
const modalRoot = document.getElementById('modalRoot');
setModalRoot(modalRoot);
let budgetYear = null;
let financeList = null;
let openGroups = new Set();


function persist() {
  state = persistState(state);
  rememberContext(state);
}

function persistAndFlush() {
  persist();
  return flushSync();
}

function findCompensationEntry(id) {
  return getSelectedFirm(state)?.compensationEntries?.find((item) => item.id === id) || null;
}

// --- Rendering ---
const operationDateTime = new Intl.DateTimeFormat('pl-PL', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Warsaw',
});

function operationTimestamp(value) {
  const date = new Date(value);
  return value?.includes('T') && Number.isFinite(date.getTime()) ? operationDateTime.format(date) : formatDate(value);
}

function renderOperationResults(operations, query = '') {
  const matches = filterFirmOperations(operations, query);
  return matches.map((entry) => {
    const area = escapeHtml(operationAreas[entry.area] || entry.area || 'Zmiana');
    const heading = `<span class="history-badge">${area}</span>
      <span class="operation-title"><strong>${escapeHtml(entry.title || 'Zmiana')}</strong>
        <span class="operation-subtitle"><time datetime="${escapeHtml(entry.at)}">${operationTimestamp(entry.at)}</time>
          ${entry.reference ? `<span>${escapeHtml(entry.reference)}</span>` : ''}</span></span>
      ${entry.amount == null ? '' : `<strong class="operation-amount">${formatCurrency(entry.amount)}</strong>`}`;
    const details = entry.sections.filter(({ lines }) => lines.length).map(({ title, lines }) => `
      ${title ? `<h2>${escapeHtml(title)}</h2>` : ''}
      <dl>${lines.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl>`).join('');
    return details
      ? `<details class="operation-row" ${query.trim() ? 'open' : ''}>
        <summary class="operation-heading">${heading}</summary><div class="operation-details">${details}</div></details>`
      : `<article class="operation-row"><div class="operation-heading">${heading}</div></article>`;
  }).join('') || `<p class="operation-empty">${query.trim() ? 'Brak pasujących operacji.' : 'Brak zapisanych operacji dla tej firmy.'}</p>`;
}

function renderHistoryPanel() {
  return `<section class="section-band overview-panel history-panel">
    <h1>Operacje</h1>
    <div class="operation-search">
      <label class="field"><span>Szukaj operacji</span>
        <input type="search" autocomplete="off" placeholder="Numer faktury, tytuł lub data" aria-controls="operationResults">
      </label>
    </div>
    <div id="operationResults" class="history-list"></div>
  </section>`;
}

function bindOperationSearch(firm) {
  const operations = buildFirmOperations(firm, warsawDateKey());
  const search = root.querySelector('.operation-search input');
  const results = root.querySelector('#operationResults');
  const update = () => { results.innerHTML = renderOperationResults(operations, search.value); };
  search.addEventListener('input', update);
  update();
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
                <th>Przeznaczenie</th>
              </tr>
            </thead>
            <tbody>
              ${entries.map((entry) => `
                <tr>
                  <td data-label="Data">${formatDate(entry.date)}</td>
                  <td data-label="Opis">${escapeHtml(entry.description || '-')}</td>
                  <td data-label="Kwota" class="tone-mint">${formatCurrency(entry.amount)}</td>
                  <td data-label="Przeznaczenie">${entry.billClient ? 'Budżet reklamowy (dawniej doliczany klientowi)' : 'Tylko pula reklamowa'}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
    </section>
  `;
}

function renderCompensationAmount(firm, date, amount) {
  return isPreviousSettlement(firm, date)
    ? `<strong>${formatCurrency(0)}</strong><span class="table-subline">Pierwotnie: ${formatCurrency(amount)}</span>`
    : `<strong>${formatCurrency(amount)}</strong>`;
}

function renderCompensationPaymentRow(firm, payment) {
  const { dueDate, amountCents } = payment;
  const formattedDate = formatDate(dueDate);
  return `<tr>
      <td data-label="Termin"><time datetime="${dueDate}">${formattedDate}</time></td>
      <td data-label="Kwota"><div>${renderCompensationAmount(firm, dueDate, amountCents / 100)}</div></td>
      <td data-label="Akcje" class="table-actions">
        <button class="mini-button" type="button" data-action="edit-compensation-payment" data-date="${dueDate}" aria-label="Edytuj kwotę płatności z ${formattedDate}">${icon('edit')}</button>
      </td>
    </tr>
  `;
}

function renderLegacyCompensationEntries(firm, matchesPeriod) {
  const entries = firm.compensationEntries
    .filter((entry) => matchesPeriod(entry.period || monthFromDate(entry.date)))
    .sort((a, b) => b.date.localeCompare(a.date));
  if (!entries.length) return '';
  const imported = new Set(Object.values(firm.compensationPayments).map((payment) => payment.legacyEntryId));
  return `
    <details class="section-band overview-panel compensation-history" data-finance-group="manual">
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
                <td data-label="Kwota"><div>${renderCompensationAmount(firm, entry.date, entry.amount)}</div></td>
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
              ${schedule
                ? financeIconButton('edit-budget-schedule', 'Zmień harmonogram na ' + year, 'edit')
                  + financeIconButton('add-budget-schedule', 'Dodaj budżet na inny rok', 'plus')
                : financeIconButton('edit-budget-schedule', 'Ustaw budżet na ' + year, 'plus')}
              ${hasBudgetPlan(firm, year) ? financeIconButton('delete-budget-schedule', 'Usuń budżet na ' + year, 'trash', `data-year="${year}"`) : ''}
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
                <thead><tr><th>Okres</th><th>Budżet</th><th>Wykorzystano</th><th>Pozostało</th><th aria-label="Akcje"></th></tr></thead>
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
                      <td data-label="Akcje" class="table-actions">
                        <button class="mini-button" type="button" data-action="edit-budget-period" data-start="${period.startDate}" aria-label="Zmień kwotę za okres ${label}">${icon('edit')}</button>
                      </td>
                    </tr>`;
                  }).join('')}
                </tbody>
              </table>
            </div>
          ` : '<div class="empty-block"><p>Ustaw częstotliwość i kwotę, aby wygenerować harmonogram na wybrany rok.</p></div>'}
        </section>
        ${renderAdBudgetEntriesPanel(firm, year)}
      </section>
    </div>
  `;
}

function financeIconButton(action, label, symbol, attributes = '') {
  return `<button class="icon-button finance-icon-button${symbol === 'trash' ? ' finance-icon-danger' : ''}"
    type="button" data-action="${action}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}" ${attributes}>
    ${symbol === 'more' ? '<span aria-hidden="true" class="finance-more-icon">⋯</span>' : icon(symbol)}
  </button>`;
}

function financeSectionHeader(title, action) {
  return `<header class="finance-section-head"><h2>${title}</h2>
    ${financeIconButton('finance-more', 'Więcej — ' + title, 'more', `data-finance-list="${action}"`)}</header>`;
}

function renderFinanceInvoices(firm, account) {
  const { recent } = financeInvoiceGroups(firm.invoices, firm);
  return `<section class="section-band finance-invoices">${financeSectionHeader('Faktury', 'invoices')}
    ${renderInvoiceTable(recent, 'Brak faktur.', true, false, account)}</section>`;
}

function paymentTable(firm, payments) {
  return `<div class="table-wrap responsive-table-wrap"><table class="data-table responsive-table">
    <thead><tr><th>Termin</th><th>Kwota</th><th>Edytuj</th></tr></thead>
    <tbody>${payments.map((payment) => renderCompensationPaymentRow(firm, payment)).join('')}</tbody></table></div>`;
}

function renderCompensationList(firm, today) {
  const lastYear = Math.max(Number(today.slice(0, 4)), ...firm.compensationSchedule.map((phase) =>
    Number((phase.endDate || phase.startDate).slice(0, 4))));
  const payments = getCompensationPayments(firm, `${lastYear}-12-31`);
  const years = [...new Set(payments.map((payment) => payment.dueDate.slice(0, 4)))].reverse();
  return `<div class="finance-list-toolbar">${financeIconButton('edit-compensation-schedule', 'Dodaj harmonogram', 'plus')}</div>
    ${years.map((year) => `<details data-finance-group="${year}"><summary>${year}</summary>
      <div class="finance-list-toolbar">${financeIconButton('compensation-year-amount', 'Zmień stawkę za wszystkie okresy w ' + year, 'edit', `data-year="${year}"`)}</div>
      ${paymentTable(firm, payments.filter((payment) => payment.dueDate.startsWith(year)))}
    </details>`).join('')}
    ${renderLegacyCompensationEntries(firm, () => true)}
    ${!payments.length && !firm.compensationEntries.length ? '<p>Brak wynagrodzeń.</p>' : ''}`;
}

function creditSourceLabel(source) {
  const time = source.createdAt && new Date(source.createdAt);
  const hour = time && Number.isFinite(time.getTime())
    ? time.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Warsaw' }) : '';
  return `Wpłata ${formatCurrency(source.depositCents / 100)} z ${formatDate(source.date)}${hour ? ', godz. ' + hour : ''}`;
}

function renderCreditSources(sources, creditUses = null) {
  if (!sources.length) return '';
  const uses = new Map((creditUses || []).map((use) => [use.sourceId, use.amountCents]));
  return `<ul class="credit-sources">${sources.map((source) => {
    const used = uses.get(source.sourceId) || 0;
    const previous = source.createdCents - source.remainingCents;
    const money = (value) => formatCurrency(value / 100);
    return `<li><strong>${escapeHtml(creditSourceLabel(source))}</strong>
      <span>Nadpłata z wpłaty: ${money(source.createdCents)}${previous ? ' · Wcześniej wykorzystano: ' + money(previous) : ''}</span>
      ${creditUses ? `<span>Do wykorzystania teraz: ${money(used)} · Pozostanie: ${money(source.remainingCents - used)}</span>`
        : `<span>Dostępne: ${money(source.remainingCents)}</span>`}</li>`;
  }).join('')}</ul>`;
}

function renderDeposit(entry, firm, account) {
  const index = firm.walletEntries.indexOf(entry);
  const detail = account.depositDetails.get(entry);
  const date = formatDate(entry.date);
  const amount = formatCurrency(entry.amount);
  const isCreditSettlement = !entry.amount && detail?.usedSources.length;
  const heading = `<time datetime="${escapeHtml(entry.date)}">${date}
    ${isPreviousSettlement(firm, entry.date) ? '<small class="table-subline">Archiwum</small>' : ''}</time>
    <strong>${isCreditSettlement ? 'Rozliczenie nadpłaty' : amount}</strong>`;
  const lines = [
    ...(detail?.allocations || []).map((item) => [`${item.label} · ${formatDate(item.date)}`, item.amountCents]),
    ...(detail?.usedSources || []).map((source) => [`Wykorzystano nadpłatę · ${creditSourceLabel(source)}`, source.usedCents]),
    ...(detail?.createdCents ? [['Nadpłata z tej wpłaty', detail.createdCents]] : []),
  ];
  return `<div class="deposit-history-row">
    ${lines.length ? `<details data-finance-group="deposit-${escapeHtml(entry.id || String(index))}">
      <summary class="deposit-heading">${heading}</summary>
      <dl class="deposit-breakdown">${lines.map(([label, cents]) =>
        `<div><dt>${escapeHtml(label)}</dt><dd>${formatCurrency(cents / 100)}</dd></div>`).join('')}</dl>
    </details>` : `<div class="deposit-heading">${heading}</div>`}
    <div class="deposit-actions">
      ${financeIconButton('edit-wallet-income', 'Edytuj wpłatę', 'edit', `data-index="${index}"`)}
      ${financeIconButton('delete-wallet-entry', 'Usuń wpłatę', 'trash', `data-index="${index}"`)}
    </div></div>`;
}

function renderFirmDetail() {
  const firm = getSelectedFirm(state);
  if (state.ui.activeTab === 'operations') return renderHistoryPanel();
  const today = warsawDateKey();
  const { account, totals, budgetRows, deposits, refundDue } = financeSummary(firm, today);
  const summary = [
    ['Budżet okres', budgetRows[0][1] / 100],
    ['Budżet roczny', budgetRows[1][1] / 100],
    ['Zwrot dla mnie', refundDue],
    ['Wynagrodzenia do zapłaty', totals.totalOutstandingCompensation],
    ...(totals.credit ? [['Dostępna nadpłata', totals.credit]] : []),
    ['Łącznie do zapłaty', totals.amountDue],
  ];
  return `<div class="finance-page"><header class="finance-heading"><h1>Finanse</h1>
    ${financeIconButton('edit-firm', 'Edytuj firmę', 'edit')}</header>
    ${firm.settlementStartDate ? `<p class="table-note finance-opening-note">Nowe rozliczenia od ${formatDate(firm.settlementStartDate)} · saldo początkowe ${formatCurrency(0)}.</p>` : ''}
    <section class="section-band finance-summary" aria-label="Podsumowanie finansów">
      ${summary.map(([label, amount]) => `<div><span>${label}</span><strong>${formatCurrency(amount)}</strong></div>`).join('')}
    </section>
    ${account.creditCents ? `<section class="section-band">${financeSectionHeader('Nadpłata', 'credit')}
      <strong class="finance-balance">${formatCurrency(totals.credit)}</strong></section>` : ''}
    ${renderFinanceInvoices(firm, account)}
    <section class="section-band">${financeSectionHeader('Wpłaty', 'deposits')}
      ${deposits.slice(0, 3).map((entry) => renderDeposit(entry, firm, account)).join('') || '<p>Brak wpłat.</p>'}
    </section>
    <section class="section-band">${financeSectionHeader('Budżet reklamowy', 'budget')}
      <button type="button" class="finance-budget" data-action="view-budget" aria-label="Otwórz harmonogram budżetu reklamowego">
        <span class="finance-budget-head"><span>Okres</span><span>Budżet</span><span>Pozostało</span></span>
        ${budgetRows.map(([label, amount, spent]) => `<span class="finance-budget-row"><span>${label === 'Okres' ? 'Bieżący' : label}</span>
          <span>${formatCurrency(amount / 100)}</span><strong>${formatCurrency((amount - spent) / 100)}</strong></span>`).join('')}
      </button></section>
    <section class="section-band">${financeSectionHeader('Wynagrodzenia', 'compensation')}
      <div class="finance-balance"><span>Do zapłaty</span><strong>${formatCurrency(totals.totalOutstandingCompensation)}</strong></div>
    </section>
    <details class="finance-add"><summary aria-label="Dodaj" title="Dodaj">${icon('plus')}</summary><div>
      ${[['open-own-invoice','Faktura własna'],['issue-invoice','Faktura cudza'],['add-wallet-income','Wpłata'],['add-budget-schedule','Harmonogram budżetu reklamowego'],['edit-compensation-schedule','Harmonogram wynagrodzeń']].map(([action,label]) =>
        `<button type="button" data-action="${action}">${label}</button>`).join('')}
    </div></details>
  </div>`;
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
        <div class="field checkbox-row field-span-2">
          <label class="checkbox-opt">
            <input type="checkbox" name="isOwnFirm" value="1" ${firm?.isOwnFirm ? 'checked' : ''}>
            <span>Firma własna</span>
          </label>
        </div>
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
      isOwnFirm: data.has('isOwnFirm'),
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
      postTabs: firm?.postTabs || [],
      posts: firm?.posts || [],
      postReminderKeys: firm?.postReminderKeys || [],
      deletedPostTabs: firm?.deletedPostTabs || {},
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
    if (state.ui.activeTab === 'firms') {
      state.ui.selectedMonth = '__all__';
      closeModal();
      await persistAndFlush();
      return navigateTo('budget', firmId);
    }
    persist();
    closeModal();
    render();
  });

  if (firm) {
    document.getElementById('deleteFirmButton')?.addEventListener('click', async () => {
      if (!window.confirm(`Usunac firme "${firmDisplayName(firm)}" razem z miesiacami, saldem, wydatkami i fakturami?`)) {
        return;
      }
      state.firms = state.firms.filter((item) => item.id !== firm.id);
      state.ui.selectedFirmId = null;
      await persistAndFlush();
      closeModal();
      if (state.ui.activeTab !== 'firms') return window.location.replace(PANEL_HOME_PATH);
      render();
    });
  }
}

function openBudgetModal(firm, { year = budgetYear ?? Number(warsawDateKey().slice(0, 4)), periodStart = '', create = false } = {}) {
  const schedule = create ? null : firm.budgetSchedules[year];
  const period = periodStart ? getBudgetPlan(firm, year).periods.find(({ startDate }) => startDate === periodStart) : null;
  if (periodStart && !period) return;
  const amountCents = period?.amountCents ?? schedule?.amountCents;
  const title = period ? 'Zmień kwotę okresu' : schedule ? 'Zmień harmonogram' : 'Dodaj budżet reklamowy';
  openModal(title, `
    <form id="budgetForm" class="form-grid form-grid--single">
      ${period || schedule ? `<p class="form-hint">${period ? budgetPeriodLabel(period) : 'Rok ' + year}</p>`
        : `<label class="field"><span>Rok budżetu</span>
          <input type="number" name="year" min="1000" max="9998" step="1" value="${year}" required />
        </label>`}
      ${period ? '' : labeledInput({
        name: 'frequency', label: 'Częstotliwość', type: 'select',
        value: schedule?.frequency || 'monthly', options: BUDGET_FREQUENCY_OPTIONS.filter(({ value }) => ['monthly', 'quarterly', 'annual', schedule?.frequency].includes(value)),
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
  const yearInput = form.elements.namedItem('year');
  amountInput.addEventListener('input', () => amountInput.setCustomValidity(''));
  yearInput?.addEventListener('input', () => yearInput.setCustomValidity(''));
  (yearInput || form.elements.namedItem(period ? 'amount' : 'frequency')).focus();

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const targetYear = yearInput ? yearInput.valueAsNumber : year;
    if (yearInput && firm.budgetSchedules[targetYear]) {
      yearInput.setCustomValidity('Harmonogram na ten rok już istnieje. Wybierz inny rok lub edytuj go na liście budżetów.');
      yearInput.reportValidity();
      return;
    }
    const amount = compensationAmountCents(data.get('amount'));
    if (amount === null || amount > MAX_BUDGET_AMOUNT_CENTS) {
      amountInput.setCustomValidity('Wpisz kwotę z dokładnością do grosza.');
      amountInput.reportValidity();
      return;
    }

    let changes;
    if (period && !schedule) {
      changes = { months: firm.months.map((entry) => entry.month === period.startDate.slice(0, 7)
        ? { ...entry, budget: amount / 100 } : entry) };
    } else {
      const frequency = period ? schedule.frequency : String(data.get('frequency'));
      if (!BUDGET_FREQUENCY_OPTIONS.some(({ value }) => value === frequency)) return;
      const draft = { frequency, amountCents: period ? schedule.amountCents : amount, overrides: { ...schedule?.overrides } };
      if (period) {
        if (amount === schedule.amountCents) delete draft.overrides[period.startDate];
        else draft.overrides[period.startDate] = amount;
      } else if (schedule && frequency !== schedule.frequency && Object.keys(draft.overrides).length) {
        const newEnds = new Map(getBudgetPeriods(targetYear, draft).map(({ startDate, endDate }) => [startDate, endDate]));
        const obsolete = getBudgetPeriods(targetYear, schedule).filter(({ startDate, endDate }) =>
          Object.hasOwn(draft.overrides, startDate) && newEnds.get(startDate) !== endDate);
        if (obsolete.length && !window.confirm('Zmiana częstotliwości usunie ręczne kwoty okresów, których daty się zmienią. Zapisać harmonogram?')) return;
        for (const { startDate } of obsolete) delete draft.overrides[startDate];
      }
      changes = { budgetSchedules: { ...firm.budgetSchedules, [targetYear]: draft } };
    }

    if (!saveFirmFinanceChange(firm, changes, {
      area: 'budget',
      action: period ? 'edit-period' : 'schedule',
      title: period ? 'Zmieniono kwotę okresu' : schedule ? 'Zmieniono harmonogram budżetu' : 'Ustawiono harmonogram budżetu',
      amount: amount / 100,
      meta: { period: period ? budgetPeriodLabel(period) : String(targetYear) },
    })) return;
    budgetYear = targetYear;
    financeList = 'budget';
    render();
  });
}

function openDeleteBudgetModal(firm, year) {
  if (!hasBudgetPlan(firm, year)) return;
  const { annualAmountCents } = getBudgetPlan(firm, year);
  openModal('Usuń budżet na ' + year, `
    <form id="deleteBudgetForm">
      <p>Potwierdź usunięcie budżetu reklamowego na ${year} r. wraz z kwotami jego okresów.</p>
      ${modalActions('Usuń budżet')}
    </form>`);
  document.getElementById('deleteBudgetForm').addEventListener('submit', (event) => {
    event.preventDefault();
    if (!saveFirmFinanceChange(firm, removeBudgetPlan(firm, year), {
      area: 'budget', action: 'delete', title: 'Usunięto budżet reklamowy', amount: annualAmountCents / 100,
      meta: { period: String(year) },
    })) return;
    render();
    void flushSync();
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

const calendarMonthFormatter = new Intl.DateTimeFormat('pl-PL', { month: 'long', timeZone: 'UTC' });

function renderCompensationMonthField(name, label, value, calendarYear = Number(value.slice(0, 4))) {
  return `<details class="field compensation-month-field" data-month-field="${name}">
    <summary><span>${label}</span><strong>${monthLabel(value)}</strong></summary>
    <input type="hidden" name="${name}" value="${value}">
    <div class="compensation-month-calendar">
      ${renderCompensationMonthCalendar(calendarYear, value)}
    </div>
  </details>`;
}

function renderCompensationMonthCalendar(year, selected) {
  return `<div class="compensation-month-year">
    <button class="icon-button" type="button" data-month-year="${year - 1}" aria-label="Poprzedni rok" ${year === 1000 ? 'disabled' : ''}>${icon('arrowLeft')}</button>
    <strong aria-live="polite">${year}</strong>
    <button class="icon-button" type="button" data-month-year="${year + 1}" aria-label="Następny rok" ${year === 9998 ? 'disabled' : ''}>${icon('arrowLeft')}</button>
  </div>
  <div class="compensation-month-grid">
    ${Array.from({ length: 12 }, (_, index) => {
      const key = `${year}-${String(index + 1).padStart(2, '0')}`;
      const label = calendarMonthFormatter.format(Date.UTC(year, index, 1));
      return `<button class="ghost-button" type="button" data-compensation-month="${key}" aria-pressed="${selected === key}">${label}</button>`;
    }).join('')}
  </div>`;
}

function openCompensationScheduleModal(firm) {
  const today = warsawDateKey();
  const currentTerms = firm.compensationSchedule.at(-1);
  const frequencies = COMPENSATION_FREQUENCY_OPTIONS.filter(({ value }) => ['weekly', 'monthly', 'quarterly', 'annual'].includes(value));
  const recentFrequency = currentTerms?.frequency || firm.compensationReminder?.frequency;
  const month = today.slice(0, 7);
  const year = today.slice(0, 4);
  const quarter = Math.ceil(Number(month.slice(5)) / 3);
  openModal('Dodaj harmonogram wynagrodzeń', `
    <form id="compensationScheduleForm" class="form-grid">
      ${labeledInput({ name: 'frequency', label: 'Częstotliwość', type: 'select', required: true,
        value: frequencies.some((f) => f.value === recentFrequency) ? recentFrequency : 'monthly', options: frequencies })}
      ${labeledInput({ name: 'amount', label: 'Kwota za okres (PLN)', type: 'number', min: '0.01', step: '0.01', required: true,
        value: currentTerms ? currentTerms.amountCents / 100 : '' })}
      <div id="compensationRange" class="field-span-2 form-grid"></div>
      <p class="form-help field-span-2" id="compensationPreview" aria-live="polite"></p>
      ${modalActions('Zapisz harmonogram')}
    </form>`);
  const form = document.getElementById('compensationScheduleForm');
  const range = form.querySelector('#compensationRange');
  const preview = form.querySelector('#compensationPreview');
  let endPeriodEdited = false;
  function periodField(name, label, frequency) {
    if (frequency === 'quarterly') return `<fieldset class="field"><legend>${label}</legend>
      <label>Rok <input name="${name}Year" type="number" value="${year}" min="1000" max="9998" required></label>
      <label>Kwartał <select name="${name}Quarter">${['I', 'II', 'III', 'IV'].map((q, i) =>
        `<option value="${i+1}" ${(name === 'last' ? 4 : quarter) === i + 1 ? 'selected' : ''}>${q}</option>`).join('')}</select></label></fieldset>`;
    if (frequency === 'monthly') return renderCompensationMonthField(name, label, name === 'last' ? year + '-12' : month);
    return labeledInput({ name, label, type: 'week', required: true, value: compensationWeekKey(today), placeholder: 'RRRR-W01' });
  }
  function showFields() {
    endPeriodEdited = false;
    const frequency = form.elements.frequency.value;
    if (frequency === 'annual') {
      range.innerHTML = labeledInput({ name: 'yearMode', label: 'Okres roczny', type: 'select',
        options: [{ value: 'calendar', label: 'Rok kalendarzowy (styczeń–grudzień)' }, { value: 'rolling', label: '12 kolejnych miesięcy' }] })
        + '<div id="annualPeriod"></div>';
      showAnnualField();
    } else {
      const unit = { weekly: 'tydzień', monthly: 'miesiąc', quarterly: 'kwartał' }[frequency];
      range.innerHTML = periodField('first', 'Pierwszy ' + unit, frequency) + periodField('last', 'Ostatni ' + unit, frequency);
    }
  }
  function showAnnualField() {
    range.querySelector('#annualPeriod').innerHTML = form.elements.yearMode.value === 'calendar'
      ? labeledInput({ name: 'year', label: 'Rok kalendarzowy', type: 'number', step: '1', min: '1000', value: year, required: true })
      : periodField('first', 'Miesiąc początkowy', 'monthly');
  }
  function readTerms() {
    const data = new FormData(form);
    const frequency = data.get('frequency');
    const key = (name) => frequency === 'quarterly'
      ? data.get(name + 'Year') + '-Q' + data.get(name + 'Quarter') : data.get(name);
    const first = data.get('yearMode') === 'calendar' ? data.get('year') + '-01' : key('first');
    const dates = compensationPeriodRange(frequency, first, frequency === 'annual' ? first : key('last'));
    return dates && { ...dates, frequency, amountCents: compensationAmountCents(data.get('amount')) };
  }
  function updatePreview() {
    const terms = readTerms();
    if (!terms) {
      preview.textContent = 'Wybierz prawidłowy zakres. Ostatni okres może być taki sam jak pierwszy lub późniejszy.';
      return;
    }
    preview.textContent = `Od ${formatDate(terms.startDate)} do ${formatDate(terms.endDate)}. Wynagrodzenie jest należne pierwszego dnia każdego okresu.`;
    if (!currentTerms && firm.compensationEntries.length) {
      const candidate = { ...firm, compensationSchedule: [{ ...terms, amountCents: terms.amountCents || 0 }] };
      const matched = Object.keys(matchLegacyCompensationEntries(candidate, today)).length;
      preview.textContent += ` Wpisy do powiązania z harmonogramem: ${matched}. Pozostałe wpisy ręczne: ${firm.compensationEntries.length - matched}.`;
    }
  }
  showFields();
  updatePreview();
  function setMonth(field, value) {
    field.querySelector('input').value = value;
    field.querySelector('summary strong').textContent = monthLabel(value);
    field.querySelector('.compensation-month-calendar').innerHTML = renderCompensationMonthCalendar(Number(value.slice(0, 4)), value);
  }

  range.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    const field = button.closest('[data-month-field]');
    if (!field) return;
    const input = field.querySelector('input');
    if (button.dataset.monthYear) {
      const year = Number(button.dataset.monthYear);
      const direction = year < Number(field.querySelector('.compensation-month-year strong').textContent) ? -1 : 1;
      field.querySelector('.compensation-month-calendar').innerHTML = renderCompensationMonthCalendar(year, input.value);
      const next = field.querySelector(`[data-month-year="${year + direction}"]:enabled`);
      (next || field.querySelector('.compensation-month-grid button')).focus();
      return;
    }
    const selected = button.dataset.compensationMonth;
    if (!selected) return;
    setMonth(field, selected);
    field.open = false;
    field.querySelector('summary').focus();
    if (input.name === 'last') endPeriodEdited = true;
    const last = range.querySelector('[data-month-field="last"]');
    if (input.name === 'first' && last && !endPeriodEdited) setMonth(last, selected.slice(0, 4) + '-12');
    updatePreview();
  });
  form.addEventListener('change', (event) => {
    const { name, value } = event.target;
    if (name === 'frequency') showFields();
    if (name === 'yearMode') showAnnualField();
    if (name === 'lastYear' || name === 'lastQuarter') endPeriodEdited = true;
    if (name === 'firstYear' && !endPeriodEdited) form.elements.lastYear.value = value;
    updatePreview();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const terms = readTerms();
    if (!terms) { updatePreview(); return; }
    if (!(terms.amountCents > 0)) {
      window.alert('Podaj kwotę większą od 0, z dokładnością do grosza.');
      return;
    }
    const alreadyScheduled = new Set(getCompensationPayments(firm, terms.endDate).map((payment) => payment.dueDate));
    const newPayments = getCompensationPayments({ compensationSchedule: [terms] }, terms.endDate);
    if (newPayments.some((payment) => alreadyScheduled.has(payment.dueDate))) {
      window.alert('Płatność w tym terminie już istnieje. Jej kwotę możesz zmienić na liście wynagrodzeń.');
      return;
    }
    firm.compensationSchedule = [...firm.compensationSchedule, terms].sort((a, b) => a.startDate.localeCompare(b.startDate));
    if (!currentTerms) {
      const matched = matchLegacyCompensationEntries(firm, today);
      for (const [date, entry] of Object.entries(matched)) firm.compensationPayments[date] = { ...entry, paid: false };
    }
    firm.updatedAt = new Date().toISOString();
    appendFirmHistory(firm, {
      area: 'compensation',
      action: 'schedule',
      title: 'Dodano harmonogram wynagrodzeń',
      amount: terms.amountCents / 100,
      meta: { frequency: compensationFrequencyLabel(terms.frequency), startDate: terms.startDate, endDate: terms.endDate },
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
  const schedule = firm.compensationSchedule.find((terms) => terms.startDate === payment.scheduleStart);
  openModal(
    `Edytuj kwotę · ${formatDate(payment.dueDate)}`,
    `
      <form id="compensationPaymentForm" class="form-grid">
        ${labeledInput({
          name: 'amount', label: 'Kwota (PLN)', type: 'number', min: '0', step: '0.01', required: true,
          value: payment.amountCents / 100,
        })}
        ${schedule?.endDate ? labeledInput({ name: 'scope', label: 'Zastosuj stawkę do', type: 'select',
          options: [{ value: 'single', label: 'Tego terminu' },
            { value: 'schedule', label: 'Całego harmonogramu (' + budgetPeriodLabel(schedule) + ')' }] }) : ''}
        <p class="form-help field-span-2">Stawka z harmonogramu: ${formatCurrency(payment.defaultAmountCents / 100)}.</p>
        ${modalActions('Zapisz kwotę')}
      </form>
    `
  );
  const form = document.getElementById('compensationPaymentForm');
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const amountCents = compensationAmountCents(new FormData(form).get('amount'));
    if (amountCents === null) return;
    if (form.elements.scope?.value === 'schedule' && schedule?.endDate) {
      schedule.amountCents = amountCents;
      for (const { dueDate } of getCompensationPayments({ compensationSchedule: [schedule] }, schedule.endDate)) {
        const override = firm.compensationPayments[dueDate];
        if (override) override.amountCents = null;
      }
      firm.updatedAt = new Date().toISOString();
      appendFirmHistory(firm, { area: 'compensation', action: 'edit-schedule', title: 'Zmieniono stawkę za cały harmonogram',
        amount: amountCents / 100, meta: { startDate: schedule.startDate, endDate: schedule.endDate } });
      persist();
    } else if (amountCents !== payment.amountCents) {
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

function saveFirmFinanceChange(firm, changes, history) {
  const stored = loadState();
  const latest = stored.firms.find((item) => item.id === firm.id);
  if (!latest || latest.updatedAt !== firm.updatedAt) {
    window.alert('Dane firmy zmieniły się. Sprawdź aktualne dane i ponów zmianę.');
    window.location.reload();
    return false;
  }
  const updatedFirm = { ...latest, ...changes, updatedAt: new Date().toISOString() };
  appendFirmHistory(updatedFirm, history);
  try {
    state = persistState({ ...stored, ui: state.ui, firms: stored.firms.map((f) => f.id === firm.id ? updatedFirm : f) });
    return true;
  } catch {
    window.alert('Nie udało się zapisać zmiany. Spróbuj ponownie.');
    return false;
  }
}

function saveDeposits(firm, walletEntries, history, { before, after }) {
  const today = warsawDateKey();
  const meta = {};
  if (before) meta.previousDeposit = depositOperationDetails(before, receivables(firm, today).depositDetails.get(before));
  if (after) {
    const updatedAccount = receivables({ ...firm, walletEntries }, today);
    meta.deposit = depositOperationDetails(after, updatedAccount.depositDetails.get(after));
  }
  return saveFirmFinanceChange(firm, { walletEntries }, { ...history, meta });
}

function openWalletIncomeModal(entry = null, useAvailableCredit = false) {
  const firm = getSelectedFirm(state);
  const date = entry?.date || warsawDateKey();
  const editing = entry ? depositEditContext(firm, entry) : null;
  const account = editing?.account ?? receivables(firm, date);
  const selected = new Set(editing?.selectedKeys);
  const money = (cents) => formatCurrency(cents / 100);
  openModal(entry ? 'Edytuj wpłatę z ' + formatDate(date) : 'Dodaj wpłatę', `<form id="walletIncomeForm" class="form-grid form-grid--single">
    ${labeledInput({ name: 'amount', label: 'Kwota wpłaty (PLN)', type: 'number', required: true,
      value: entry ? String(entry.amount) : (account.creditCents ? '0' : ''), min: (entry || account.creditCents) ? '0' : '0.01', step: '0.01' })}
    ${account.creditCents ? `<label class="checkbox-opt"><input name="useCredit" type="checkbox" ${(editing?.useCredit ?? useAvailableCredit) ? 'checked' : ''}>
      <span>Wykorzystaj dostępną nadpłatę (${money(account.creditCents)})</span></label>` : ''}
    <fieldset class="deposit-items" hidden><legend>Pozycje do opłacenia</legend>
      ${account.outstanding.map((item) => `<label class="deposit-item">
        <input type="checkbox" name="item" value="${escapeHtml(item.key)}" ${selected.has(item.key) ? 'checked' : ''}>
        <span><strong>${escapeHtml(item.label)}</strong><small>${formatDate(item.date)}${item.remainingCents < item.amountCents ? ' · częściowo opłacona' : ''}</small></span>
        <b>${money(item.remainingCents)}</b></label>`).join('') || '<p>Brak pozycji do opłacenia.</p>'}
    </fieldset>
    <div class="deposit-summary" aria-live="polite"></div>
    ${modalActions(entry ? 'Zapisz zmiany' : 'Zapisz wpłatę')}</form>`, { wide: true });
  const form = document.getElementById('walletIncomeForm');
  function readPlan() {
    const data = new FormData(form);
    const amountCents = compensationAmountCents(data.get('amount')) ?? 0;
    const selectedKeys = data.getAll('item');
    const useCredit = data.has('useCredit');
    return { ...planDeposit(account, new Set(selectedKeys), amountCents, useCredit), amountCents, selectedKeys, useCredit };
  }
  function update() {
    const { amountCents, selectedCents, differenceCents, allocations, creditUses } = readPlan();
    const usedCents = creditUses.reduce((sum, use) => sum + use.amountCents, 0);
    const result = differenceCents < 0 ? 'Zostało do opłacenia' : differenceCents > 0 ? 'Nadpłata' : 'Pozostało';
    form.querySelector('.deposit-items').hidden = !entry && !amountCents && !form.elements.useCredit?.checked;
    form.querySelector('.deposit-summary').innerHTML = `
      <div class="finance-line"><span>Kwota wpłacona</span><strong>${money(amountCents)}</strong></div>
      <div class="finance-line"><span>Suma wybranych kosztów</span><strong>${money(selectedCents)}</strong></div>
      ${account.creditCents ? renderCreditSources(account.creditSources, form.elements.useCredit?.checked ? creditUses : null) : ''}
      ${form.elements.useCredit?.checked ? `<div class="finance-line"><span>Wykorzystanie wcześniejszej nadpłaty</span><strong>${money(usedCents)}</strong></div>` : ''}
      <div class="finance-line"><strong>${result}</strong><strong>${money(Math.abs(differenceCents))}</strong></div>`;
    form.querySelector('[type="submit"]').disabled = !entry && !amountCents && !allocations.length;
  }
  form.addEventListener('input', update);
  update();
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const { amountCents, allocations, creditUses, selectedKeys, useCredit } = readPlan();
    if ((!entry && !amountCents && !allocations.length) || !form.isConnected) return;
    const amount = amountCents / 100;
    const updatedAt = new Date().toISOString();
    const changes = { amount, allocations, creditUses, selectedKeys, useCredit };
    const walletEntries = entry ? correctDeposit(firm, entry, changes) : [...firm.walletEntries, {
      id: uid(), type: 'income', title: amount ? 'Wpłata klienta' : 'Rozliczenie nadpłaty', date,
      period: date.slice(0, 7), ...changes, createdAt: updatedAt,
    }];
    const savedEntry = entry ? walletEntries[firm.walletEntries.indexOf(entry)] : walletEntries.at(-1);
    const saved = saveDeposits(firm, walletEntries, { area: 'wallet', action: entry ? 'edit' : 'create',
      title: entry ? 'Skorygowano wpłatę klienta' : (amount ? 'Dodano wpłatę klienta' : 'Rozliczono nadpłatę'),
      amount }, { before: entry, after: savedEntry });
    if (!saved) return;
    closeModal();
    render();
  });
}

function renderFinanceList(firm) {
  const today = warsawDateKey();
  const { account, deposits } = financeSummary(firm, today);
  let title;
  let content;
  switch (financeList) {
    case 'invoices': {
      title = 'Pozostałe faktury';
      const { months } = financeInvoiceGroups(firm.invoices, firm);
      content = months.map(([month, invoices]) => `<details data-finance-group="${escapeHtml(month)}">
        <summary>${escapeHtml(monthLabel(month))} · ${invoices.length}</summary>
        ${renderInvoiceTable(invoices, '', true, false, account)}</details>`).join('')
        || '<p>Wszystkie faktury są widoczne na ekranie Finansów.</p>';
      break;
    }
    case 'deposits':
      title = 'Wpłaty';
      content = `<div class="finance-list-toolbar">${financeIconButton('add-wallet-income', 'Dodaj wpłatę', 'plus')}</div>
        ${deposits.map((entry) => renderDeposit(entry, firm, account)).join('') || '<p>Brak wpłat.</p>'}`;
      break;
    case 'budget':
      title = 'Budżet reklamowy';
      content = renderBudgetPage(firm);
      break;
    case 'compensation':
      title = 'Wynagrodzenia';
      content = renderCompensationList(firm, today);
      break;
    case 'credit':
      title = 'Skąd pochodzi nadpłata';
      content = renderCreditSources(account.creditSources) || '<p>Brak dostępnej nadpłaty.</p>';
      if (account.creditCents) content += financeIconButton('add-wallet-income', 'Wykorzystaj nadpłatę', 'wallet', 'data-use-credit');
      break;
    default:
      return;
  }
  openModal(title, `<div class="finance-list-dialog" data-finance-archive>${content}</div>`, {
    wide: ['invoices', 'budget', 'compensation'].includes(financeList),
  });
  for (const group of modalRoot.querySelectorAll('[data-finance-group]')) group.open = openGroups.has(group.dataset.financeGroup);
  modalRoot.querySelector('[data-action="close-modal"]').focus();
}

function openYearAmount(firm, year) {
  openModal('Stawka za wszystkie okresy w ' + year, `<form id="yearAmountForm" class="form-grid">
    ${labeledInput({ name: 'amount', label: 'Kwota za okres (PLN)', type: 'number', min: '0', step: '0.01', required: true })}
    ${modalActions('Zapisz')}</form>`);
  const form = document.getElementById('yearAmountForm');
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const amountCents = compensationAmountCents(form.elements.amount.value);
    if (amountCents === null) return;
    for (const payment of getCompensationPayments(firm, year + '-12-31')) {
      if (payment.dueDate.startsWith(year)) firm.compensationPayments[payment.dueDate] = {
        ...firm.compensationPayments[payment.dueDate], amountCents,
      };
    }
    firm.updatedAt = new Date().toISOString();
    appendFirmHistory(firm, { area: 'compensation', title: 'Zmieniono stawkę za okresy w ' + year, amount: amountCents / 100 });
    persist();
    closeModal();
    render();
  });
}

// --- Event Handling ---
async function handleClick(event) {
  if (event.target.classList.contains('modal-overlay')) return;

  const target = event.target.closest('[data-action]');
  if (!target) return;

  const { action } = target.dataset;
  const firm = getSelectedFirm(state);

  if (target.closest('.finance-add')) target.closest('.finance-add').open = false;
  const archive = modalRoot.querySelector('[data-finance-archive]');
  if (archive && target.closest('[data-finance-archive]')) {
    openGroups = new Set([...archive.querySelectorAll('[data-finance-group][open]')].map((group) => group.dataset.financeGroup));
  }
  if (firm && (action === 'finance-more' || action === 'view-budget')) {
    financeList = action === 'view-budget' ? 'budget' : target.dataset.financeList;
    openGroups.clear();
    if (financeList === 'budget') budgetYear = Number(warsawDateKey().slice(0, 4));
    return renderFinanceList(firm);
  }
  if (action === 'add-budget-schedule' && firm) {
    let year = Number(warsawDateKey().slice(0, 4));
    while (year < 9998 && hasBudgetPlan(firm, year)) year++;
    return openBudgetModal(firm, { year, create: true });
  }
  if (action === 'compensation-year-amount') return openYearAmount(firm, target.dataset.year);
  if (action === 'logout') {
    logout();
    return window.location.replace(LOGIN_PATH);
  }
  if (action === 'close-modal') {
    if (financeList && !archive && firm) return renderFinanceList(firm);
    const previousList = financeList;
    financeList = null;
    closeModal();
    root.querySelector(`[data-finance-list="${previousList}"]`)?.focus();
    return;
  }
  if (action === 'edit-budget-schedule' && firm) return openBudgetModal(firm);
  if (action === 'edit-budget-period' && firm) return openBudgetModal(firm, { periodStart: target.dataset.start });
  if (action === 'delete-budget-schedule' && firm) return openDeleteBudgetModal(firm, Number(target.dataset.year));
  if (action === 'add-firm') return openFirmModal();
  if (action === 'edit-firm') return openFirmModal(firm);
  if (action === 'edit-compensation-schedule' && firm) return openCompensationScheduleModal(firm);
  if (action === 'edit-compensation-payment' && firm) {
    const payment = findCompensationPayment(firm, target.dataset.date);
    if (payment) openCompensationPaymentModal(firm, payment);
    return;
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
  if (action === 'edit-wallet-income') {
    const entry = firm?.walletEntries[Number(target.dataset.index)];
    if (entry && isClientDeposit(entry)) openWalletIncomeModal(entry);
    return;
  }
  if (action === 'add-wallet-income') {
    openWalletIncomeModal(null, target.hasAttribute('data-use-credit'));
    return;
  }
  if (action === 'delete-wallet-entry') {
    const entry = firm?.walletEntries[Number(target.dataset.index)];
    if (!entry || !isClientDeposit(entry)) return;
    const label = entry.amount ? `wpłatę ${formatCurrency(entry.amount)}` : 'rozliczenie nadpłaty';
    if (!window.confirm(`Usunąć ${label} z ${formatDate(entry.date)} i przeliczyć saldo firmy?`)) return;
    const saved = saveDeposits(firm, removeDeposit(firm, entry), {
      area: 'wallet', action: 'delete', title: 'Usunięto ' + label + ' z ' + formatDate(entry.date), amount: entry.amount,
    }, { before: entry });
    if (!saved) return;
    render();
    await flushSync();
    return;
  }
  if (firm) return handleInvoiceClick(event);
}

// --- Render ---
function render() {
  try {
    const firm = getSelectedFirm(state);
    if (!firm && state.ui.activeTab !== 'firms') return window.location.replace(PANEL_HOME_PATH);

    bindFinanceInvoices(state, { onSave: (next) => { state = next; }, render });
    root.innerHTML = firm ? renderFirmDetail() : renderFirmList(state);
    if (firm && state.ui.activeTab === 'operations') bindOperationSearch(firm);
    updateTopbar(state, state.ui.activeTab);
    setPanelTitle(state.ui.activeTab, firm);
    rememberContext(state);
    if (firm && financeList) renderFinanceList(firm);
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

document.body.addEventListener('change', async (event) => {
  const yearPicker = event.target.closest('[data-action="select-budget-year"]');
  if (yearPicker && yearPicker.selectedOptions.length) {
    budgetYear = Number(yearPicker.value);
    renderFinanceList(getSelectedFirm(state));
    modalRoot.querySelector('[data-action="select-budget-year"]')?.focus();
    return;
  }
  const firmTarget = event.target.closest('[data-action="select-firm-dropdown"]');
  if (firmTarget) {
    const firmId = firmTarget.value;
    if (!state.firms.some((item) => item.id === firmId)) return;
    navigateTo(state.ui.activeTab, firmId);
    return;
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

render();
if (getSelectedFirm(state)) restoreInvoicePreview();
