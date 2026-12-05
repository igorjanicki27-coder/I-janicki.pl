import {
  calculateFirmLedger,
  currentMonthKey,
  formatCurrency,
  monthLabel,
  roundCurrency,
  uid,
  VAT_OPTIONS,
} from './logic.js?v=25';
import {
  appendFirmHistory,
  closeModal,
  escapeHtml,
  firmDisplayName,
  labeledInput,
  modalActions,
  openModal,
} from './core.js?v=52';
import { openInvoicePreview } from './invoice.js?v=28';
import { getInvoiceNumberingState, nextInvoiceNumber } from './invoice-numbering.mjs?v=1';

export function getInvoiceMonthOptions(firm, selectedMonth) {
  const firmMonths = firm ? calculateFirmLedger(firm).months : [];
  const exactSelectedMonth = selectedMonth && !String(selectedMonth).startsWith('__') ? selectedMonth : null;
  const months = firmMonths.length ? [...firmMonths] : [exactSelectedMonth || currentMonthKey()];
  const selected = exactSelectedMonth && months.includes(exactSelectedMonth)
    ? exactSelectedMonth
    : months[0];

  return {
    months,
    selectedMonth: selected,
  };
}

export function bindInvoiceCheckboxes(containerId) {
  const container = document.getElementById(containerId);
  if (!container) return;

  const skipBudget = container.querySelector('[name="skipBudget"]');
  const skipAccounting = container.querySelector('[name="skipAccounting"]');
  if (!skipBudget || !skipAccounting) return;

  const syncState = () => {
    if (skipAccounting.checked) skipBudget.checked = true;
    const budgetOption = skipBudget.closest('.checkbox-opt');
    budgetOption?.classList.toggle('is-locked', skipAccounting.checked);
    skipBudget.setAttribute('aria-checked', String(skipBudget.checked));
  };

  container.addEventListener('change', (event) => {
    const target = event.target;
    if (target !== skipBudget && target !== skipAccounting) return;

    if (target === skipBudget && skipAccounting.checked && !skipBudget.checked) {
      skipBudget.checked = true;
    }
    syncState();
  });

  container.addEventListener('click', (event) => {
    const option = event.target.closest('.checkbox-opt');
    if (!option || !option.contains(skipBudget)) return;
    if (skipAccounting.checked && event.target !== skipAccounting) {
      event.preventDefault();
      skipBudget.checked = true;
      syncState();
    }
  });

  syncState();
}

export function openOwnInvoiceForm(context) {
  const { firm, invoice } = context;
  if (invoice) {
    return openOwnInvoicePositions(context, {
      firmId: firm.id,
      title: invoice.title,
      issueDate: invoice.issueDate,
      vatMode: invoice.vatMode || 'zw',
      month: invoice.month,
    }, invoice);
  }
  openOwnInvoiceDetails(context);
}

function openOwnInvoiceDetails(context, prefill = null) {
  const { state, firm: fixedFirm } = context;
  const firm = fixedFirm || state.firms.find((item) => item.id === prefill?.firmId);
  const issueDate = prefill?.issueDate || new Date().toISOString().slice(0, 10);
  const { months, selectedMonth } = getInvoiceMonthOptions(firm, fixedFirm ? state.ui.selectedMonth : null);
  const month = prefill?.month || selectedMonth;
  const defaultTitle = (period) => 'Uslugi marketingowe - ' + monthLabel(period);
  let suggestedTitle = defaultTitle(month);
  const firmField = fixedFirm ? '' : labeledInput({
    name: 'firmId',
    label: 'Firma',
    type: 'select',
    value: firm?.id || '',
    required: true,
    options: [
      { value: '', label: 'Wybierz firmę' },
      ...state.firms.map((item) => ({ value: escapeHtml(item.id), label: escapeHtml(firmDisplayName(item)) })),
    ],
  });

  openModal(
    'Nowa faktura własna – dane',
    `
      <form id="ownInvoiceStep2Form" class="form-grid form-grid--single">
        ${firmField}
        <div class="form-row">
          ${labeledInput({ name: 'title', label: 'Opis (nazwa) faktury', value: prefill?.title || suggestedTitle, required: true })}
          ${labeledInput({ name: 'issueDate', label: 'Data wystawienia', type: 'date', value: issueDate, required: true })}
        </div>
        <div class="form-row">
          ${labeledInput({ name: 'vatMode', label: 'Typ faktury', type: 'select', value: prefill?.vatMode || 'zw', options: VAT_OPTIONS })}
          ${labeledInput({ name: 'month', label: 'Okres rozliczeniowy', type: 'select', value: month, options: months.map((m) => ({ value: m, label: monthLabel(m) })) })}
        </div>
        ${modalActions('Dalej →')}
      </form>
    `,
    { wide: true }
  );

  const form = document.getElementById('ownInvoiceStep2Form');
  const firmSelect = form.elements.namedItem('firmId');
  firmSelect?.addEventListener('change', () => {
    firmSelect.setCustomValidity('');
    const company = state.firms.find((item) => item.id === firmSelect.value);
    const { months, selectedMonth } = getInvoiceMonthOptions(company);
    const monthSelect = form.elements.namedItem('month');
    monthSelect.replaceChildren(...months.map((value) => new Option(monthLabel(value), value)));
    monthSelect.value = selectedMonth;
    const title = form.elements.namedItem('title');
    const nextTitle = defaultTitle(selectedMonth);
    if (title.value === suggestedTitle) title.value = nextTitle;
    suggestedTitle = nextTitle;
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const company = fixedFirm || state.firms.find((item) => item.id === data.get('firmId'));
    if (!company) {
      firmSelect.setCustomValidity('Wybierz firmę z listy.');
      firmSelect.reportValidity();
      return;
    }

    const issueDate = String(data.get('issueDate'));
    const { lastDate } = getInvoiceNumberingState(state, issueDate.slice(0, 4));
    if (lastDate && issueDate < lastDate) {
      window.alert(`Nie można wystawić faktury z datą ${issueDate}. Ostatnia faktura z tego roku ma datę ${lastDate}.`);
      return;
    }

    openOwnInvoicePositions(context, {
      firmId: company.id,
      title: String(data.get('title') || '').trim(),
      issueDate,
      vatMode: String(data.get('vatMode')),
      month: String(data.get('month')),
    });
  });
}

function openOwnInvoicePositions(context, details, existingInvoice = null) {
  const { state, onSave } = context;
  const firm = state.firms.find((item) => item.id === details.firmId);
  if (!firm) return openOwnInvoiceDetails(context, details);

  const isEdit = !!existingInvoice;
  let items = existingInvoice?.items?.length
    ? existingInvoice.items.map((it) => ({ id: it.id || uid(), description: it.description || '', quantity: it.quantity || 1, unitPrice: it.unitPrice ?? '' }))
    : [{ id: uid(), description: details.title, quantity: 1, unitPrice: '' }];

  function renderItems() {
    const total = items.reduce((sum, it) => sum + (parseFloat(it.unitPrice) || 0) * (it.quantity || 1), 0);
    return `
      <div class="items-table-wrap">
        <table class="data-table invoice-items-table">
          <thead>
            <tr>
              <th class="col-lp">Lp.</th>
              <th class="col-desc">Nazwa</th>
              <th class="col-qty">Ilosc</th>
              <th class="col-price">Cena</th>
              <th class="col-sum">Wartosc</th>
              <th></th>
            </tr>
          </thead>
          <tbody id="itemsBody">
            ${items.map((item, i) => `
              <tr>
                <td class="col-lp">${i + 1}</td>
                <td><input type="text" class="item-desc" data-idx="${i}" value="${escapeHtml(item.description)}" /></td>
                <td><input type="number" class="item-qty" data-idx="${i}" value="${item.quantity}" min="1" style="width:70px" /></td>
                <td><input type="number" class="item-price" data-idx="${i}" value="${item.unitPrice}" min="0" step="0.01" style="width:110px" /></td>
                <td class="col-sum">${item.unitPrice ? formatCurrency(parseFloat(item.unitPrice) * item.quantity) : '—'}</td>
                <td class="col-remove"><button type="button" class="item-remove-btn" data-action="remove-item" data-idx="${i}" ${items.length <= 1 ? 'disabled' : ''}>✕</button></td>
              </tr>
            `).join('')}
          </tbody>
          <tfoot>
            <tr>
              <td colspan="4"><strong>SUMA</strong></td>
              <td class="col-sum"><strong>${formatCurrency(total)}</strong></td>
              <td></td>
            </tr>
          </tfoot>
        </table>
        <div class="add-item-wrap"><button type="button" class="add-item-btn" data-action="add-item">+ Dodaj pozycje</button></div>
      </div>
    `;
  }

  openModal(
    isEdit ? 'Edytuj fakturę własną' : 'Nowa faktura własna – pozycje',
    `
      <form id="ownInvoiceStep3Form" class="form-grid form-grid--single">
        ${context.firm ? '' : `<div class="invoice-detail-meta">Firma: ${escapeHtml(firmDisplayName(firm))}</div>`}
        <div id="itemsContainer">${renderItems()}</div>
        <label class="field">
          <span>Uwagi</span>
          <textarea name="notes" rows="2">${isEdit ? escapeHtml(existingInvoice.notes || '') : ''}</textarea>
        </label>
        <div class="field checkbox-row field-span-2" id="ownInvoiceCheckboxes">
          <label class="checkbox-opt">
            <input type="checkbox" name="skipBudget" value="1" id="skipBudgetOwn" ${isEdit && existingInvoice.subtractFromBudget === false ? 'checked' : ''} />
            <span>Nie odejmuj od budżetu</span>
          </label>
          <label class="checkbox-opt">
            <input type="checkbox" name="skipAccounting" value="1" id="skipAccountingOwn" ${isEdit && existingInvoice.skipAccounting ? 'checked' : ''} />
            <span>Pomiń w rozliczeniach</span>
          </label>
        </div>
        ${isEdit ? modalActions('Zapisz zmiany') : `
          <div class="modal-actions is-split">
            <button class="ghost-button" type="button" data-action="back-own-invoice-step2">Cofnij</button>
            <div class="modal-actions-group">
              <button class="ghost-button" type="button" data-action="close-modal">Anuluj</button>
              <button class="primary-button" type="submit">Wystaw fakture</button>
            </div>
          </div>
        `}
      </form>
    `,
    { wide: true }
  );

  const itemsContainer = document.getElementById('itemsContainer');
  bindInvoiceCheckboxes('ownInvoiceCheckboxes');

  function refreshItemsUI() {
    itemsContainer.innerHTML = renderItems();
  }

  itemsContainer.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'add-item') {
      items.push({ id: uid(), description: '', quantity: 1, unitPrice: '' });
      refreshItemsUI();
    } else if (btn.dataset.action === 'remove-item') {
      const idx = parseInt(btn.dataset.idx, 10);
      if (items.length > 1 && !isNaN(idx)) {
        items.splice(idx, 1);
        refreshItemsUI();
      }
    }
  });

  // Delegacja input – aktualizacja w pamieci i tylko wartosc wiersza + suma
  itemsContainer.addEventListener('input', (event) => {
    const input = event.target.closest('.item-desc, .item-qty, .item-price');
    if (!input) return;
    const idx = parseInt(input.dataset.idx, 10);
    if (isNaN(idx) || !items[idx]) return;
    if (input.classList.contains('item-desc')) items[idx].description = input.value;
    else if (input.classList.contains('item-qty')) items[idx].quantity = parseInt(input.value, 10) || 1;
    else if (input.classList.contains('item-price')) items[idx].unitPrice = parseFloat(input.value) || '';
    // Odswiez tylko wartosc w danym wierszu
    const row = input.closest('tr');
    if (row) {
      const qty = parseFloat(items[idx].quantity) || 1;
      const price = parseFloat(items[idx].unitPrice) || 0;
      const sumCell = row.querySelector('.col-sum');
      if (sumCell) sumCell.textContent = price > 0 ? formatCurrency(price * qty) : '—';
    }
    // Odswiez SUMA w stopce
    const total = items.reduce((sum, it) => sum + (parseFloat(it.unitPrice) || 0) * (it.quantity || 1), 0);
    const tfoot = itemsContainer.querySelector('tfoot .col-sum strong');
    if (tfoot) tfoot.textContent = formatCurrency(total);
  });

  const form = document.getElementById('ownInvoiceStep3Form');
  form.querySelector('[data-action="back-own-invoice-step2"]')?.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    openOwnInvoiceDetails(context, details);
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const itemsData = items.filter((it) => parseFloat(it.unitPrice) > 0).map((it) => ({
      description: it.description || details.title,
      quantity: it.quantity || 1,
      unitPrice: parseFloat(it.unitPrice) || 0,
    }));

    if (itemsData.length === 0) {
      window.alert('Dodaj co najmniej jedna pozycje z kwota > 0.');
      return;
    }

    const total = itemsData.reduce((s, it) => s + it.unitPrice * it.quantity, 0);
    const formData = new FormData(form);
    const notes = String(formData.get('notes') || '').trim();
    const skipAccounting = !!formData.get('skipAccounting');
    const subtractFromBudget = skipAccounting ? false : !formData.get('skipBudget');

    const invoice = {
      ...(isEdit ? existingInvoice : {
        id: uid(),
        kind: 'own',
        source: 'system',
        number: nextInvoiceNumber(state, details.issueDate),
        dueDate: null,
        status: 'issued',
        paidBy: null,
        createdAt: new Date().toISOString(),
      }),
      title: details.title,
      month: details.month,
      issueDate: details.issueDate,
      saleDate: details.issueDate,
      vatMode: details.vatMode,
      buyerSnapshot: {
        name: firm.name,
        nip: firm.nip,
        address1: firm.address1,
        address2: firm.address2,
        phone: firm.phone,
        email: firm.email,
      },
      issuerSnapshot: { ...state.settings.issuer },
      notes,
      subtractFromBudget,
      skipAccounting,
      amount: roundCurrency(total),
      items: itemsData,
      attachmentIds: existingInvoice?.attachmentIds || [],
    };

    closeModal();
    openInvoicePreview({
      invoice,
      firm,
      issuer: state.settings.issuer,
      onSave: () => {
        if (isEdit) {
          Object.assign(existingInvoice, invoice);
        } else {
          const number = nextInvoiceNumber(state, invoice.issueDate, true);
          if (!number) {
            window.alert('Nie można zapisać faktury z datą wcześniejszą niż ostatnia faktura w tym roku.');
            return;
          }
          invoice.number = number;
          firm.invoices.push(invoice);
        }
        firm.updatedAt = new Date().toISOString();
        appendFirmHistory(firm, {
          area: 'invoice',
          action: isEdit ? 'edit' : 'create',
          title: isEdit ? 'Zmieniono fakturę własną' : 'Dodano fakturę własną',
          amount: invoice.amount,
          meta: { period: monthLabel(invoice.month) },
        });
        onSave();
      },
      onCancel: () => openOwnInvoicePositions(context, details, existingInvoice),
    });
  });
}

