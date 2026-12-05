import { formatCurrency, formatDate, getInvoiceMonthKey, monthLabel } from './logic.js?v=27';
import { invoicePaymentMode, invoiceSettlementDate, isPreviousSettlement, receivables } from './receivables.mjs?v=2';

export const operationAreas = {
  budget: 'Budżet',
  compensation: 'Wynagrodzenie',
  invoice: 'Faktura',
  wallet: 'Wpłata',
  firm: 'Klient',
  post: 'Publikacje',
  system: 'System',
};

const paymentModes = {
  unpaid: 'Nieopłacona',
  paid: 'Opłacona',
  unknown: 'Do określenia płatności',
  'client-account': 'Pobrano z konta klienta',
  cancelled: 'Anulowana',
};

export function invoiceOperationDetails(invoice) {
  return {
    id: invoice.id || '',
    number: invoice.number || '',
    title: invoice.title || invoice.vendor || '',
    date: invoice.issueDate || '',
    recordedDate: invoice.recordedDate || '',
    period: monthLabel(getInvoiceMonthKey(invoice)),
    status: paymentModes[invoicePaymentMode(invoice)],
    amount: invoice.amount,
    skipAccounting: invoice.skipAccounting === true,
    skipBudget: invoice.subtractFromBudget === false,
  };
}

export function depositOperationDetails(entry, detail) {
  return {
    id: entry.id || '',
    date: entry.date,
    amount: entry.amount,
    legacy: !Array.isArray(entry.allocations),
    allocations: detail?.allocations || [],
    usedSources: (detail?.usedSources || []).map(({ date, depositCents, usedCents }) => ({ date, depositCents, usedCents })),
    createdCents: detail?.createdCents || 0,
  };
}

function invoiceFields(invoice, statusLabel = 'Stan przy zapisie') {
  return [
    ['Numer faktury', invoice.number],
    ['Opis', invoice.title],
    ['Data wystawienia', invoice.date && formatDate(invoice.date)],
    ['Data dodania', !invoice.date && invoice.recordedDate && formatDate(invoice.recordedDate)],
    ['Okres', invoice.period],
    [statusLabel, invoice.status],
    ['Kwota faktury', invoice.amount != null && formatCurrency(invoice.amount)],
    ['Rozliczenia', invoice.skipAccounting && '0 zł w rozliczeniach'],
    ['Budżet', invoice.skipBudget && 'Cała kwota poza budżetem reklamowym'],
  ].filter(([, value]) => value);
}

function allocationLines(allocations, invoices) {
  return (allocations || []).map((item) => {
    const invoice = invoices.get(item.key);
    const label = item.label || invoice?.number || 'Pozycja rozliczenia';
    const currentNumber = invoice?.number && label !== invoice.number && !label.startsWith(invoice.number + ' · ')
      ? ' · obecny nr ' + invoice.number : '';
    return [label + currentNumber + (item.date ? ' · ' + formatDate(item.date) : ''), formatCurrency(item.amountCents / 100)];
  });
}

function depositSections(deposit, invoices, title = 'Rozliczenie wpłaty') {
  const allocations = allocationLines(deposit.allocations, invoices);
  return [
    { title, lines: [
      ['Data wpłaty', formatDate(deposit.date)],
      ['Kwota wpłaty', formatCurrency(deposit.amount)],
      ['Rozliczono', formatCurrency((deposit.allocations || []).reduce((sum, item) => sum + item.amountCents, 0) / 100)],
      ...(deposit.createdCents ? [['Nadpłata z wpłaty', formatCurrency(deposit.createdCents / 100)]] : []),
    ] },
    { title: deposit.legacy ? 'Pozycje odtworzone z wcześniejszych rozliczeń' : 'Pozycje opłacone razem', lines: allocations },
    { title: 'Wykorzystana nadpłata', lines: (deposit.usedSources || []).map((source) => [
      `Wpłata ${formatCurrency(source.depositCents / 100)} z ${formatDate(source.date)}`, formatCurrency(source.usedCents / 100),
    ]) },
  ].filter(({ lines }) => lines.length);
}

const detailLabels = {
  period: 'Okres',
  frequency: 'Częstotliwość',
  startDate: 'Początek',
  endDate: 'Koniec',
  dueDate: 'Termin',
  pozycje: 'Pozycje zapisane w historii',
};

function normalizeSearch(value) {
  return String(value ?? '').toLocaleLowerCase('pl-PL').replace(/ł/g, 'l').normalize('NFD').replace(/\p{M}/gu, '').trim();
}

function indexOperation(operation, searchValues) {
  const { area, at, title, amount, sections } = operation;
  const values = [title, operationAreas[area] || area, at, formatDate(at), amount,
    amount == null ? '' : formatCurrency(amount), ...searchValues,
    ...sections.flatMap((section) => [section.title, ...section.lines.flat()])];
  return { ...operation, searchText: values.map(normalizeSearch).filter(Boolean).join('\n') };
}

export function filterFirmOperations(operations, query) {
  const terms = normalizeSearch(query).split(/\s+/).filter(Boolean);
  return operations.filter(({ searchText }) => terms.every((term) => searchText.includes(term)));
}

export function buildFirmOperations(firm, today) {
  const account = receivables(firm, today);
  const invoices = new Map((firm.invoices || []).map((invoice) => ['invoice:' + invoice.id, invoice]));
  const operations = [];
  const recordedInvoices = new Set();
  const activeDeposits = new Set([...account.depositDetails.keys()].map((entry) => entry.id).filter(Boolean));
  for (const entry of firm.history || []) {
    const meta = entry.meta || {};
    if (meta.invoice?.id) recordedInvoices.add(meta.invoice.id);
    if (entry.area === 'wallet' && entry.action === 'create' && activeDeposits.has(meta.deposit?.id)) continue;
    const sections = [];
    if (meta.invoice) sections.push({ title: '', lines: invoiceFields(meta.invoice) });
    if (meta.previousInvoice) sections.push({ title: 'Przed zmianą', lines: invoiceFields(meta.previousInvoice) });
    if (meta.deposit) sections.push(...depositSections(meta.deposit, invoices));
    if (meta.previousDeposit) sections.push(...depositSections(meta.previousDeposit, invoices, entry.action === 'delete' ? 'Przed usunięciem' : 'Przed zmianą'));
    const lines = Object.entries(detailLabels).flatMap(([key, label]) => {
      if (!meta[key] || (key === 'period' && meta.invoice)) return [];
      return [[label, key.endsWith('Date') ? formatDate(meta[key]) : meta[key]]];
    });
    if (lines.length) sections.push({ title: '', lines });
    operations.push(indexOperation({ ...entry, sections, reference: meta.invoice?.number }, [meta.deposit?.date, meta.previousDeposit?.date, meta.invoice?.date]));
  }

  for (const [entry, detail] of account.depositDetails) {
    const deposit = depositOperationDetails(entry, detail);
    const sections = depositSections(deposit, invoices, isPreviousSettlement(firm, entry.date)
      ? 'Rozliczenie archiwalne' : 'Rozliczenie wpłaty');
    // Keep an invoice searchable if a saved allocation ceased to count after a change to that invoice.
    const applied = new Map(detail.allocations.map((item) => [item.key, item.amountCents]));
    const excluded = (entry.allocations || []).flatMap((item) => {
      const remaining = item.amountCents - (applied.get(item.key) || 0);
      return remaining > 0 ? [{ ...item, amountCents: remaining }] : [];
    });
    if (excluded.length) sections.push({ title: 'Zapisane pozycje poza aktualnym rozliczeniem', lines: allocationLines(excluded, invoices) });
    operations.push(indexOperation({
      area: 'wallet', at: entry.date, sortAt: entry.createdAt, amount: entry.amount, sections,
      title: entry.amount ? 'Wpłata klienta' : 'Rozliczenie nadpłaty',
    }, deposit.allocations.map((item) => item.date)));
  }

  for (const invoice of invoices.values()) {
    if (recordedInvoices.has(invoice.id)) continue;
    const details = invoiceOperationDetails(invoice);
    const item = account.byKey.get('invoice:' + invoice.id);
    if (item?.remainingCents === 0) details.status = 'Opłacona';
    else if (['unpaid', 'unknown'].includes(invoicePaymentMode(invoice)) && isPreviousSettlement(firm, invoiceSettlementDate(invoice))) {
      details.status = 'Rozliczona przed otwarciem salda';
    } else if (item && item.remainingCents < item.amountCents) {
      details.status = 'Częściowo opłacona · pozostało ' + formatCurrency(item.remainingCents / 100);
    }
    operations.push(indexOperation({
      area: 'invoice', at: details.date || details.recordedDate, amount: invoice.amount, reference: details.number,
      title: invoice.kind === 'external' ? 'Faktura zewnętrzna' : 'Faktura własna',
      sections: [{ title: 'Dane faktury', lines: invoiceFields(details, 'Aktualny stan płatności') }],
    }, []));
  }
  return operations.sort((a, b) => String(b.at || '').slice(0, 10).localeCompare(String(a.at || '').slice(0, 10))
    || String(b.sortAt || b.at || '').localeCompare(String(a.sortAt || a.at || '')));
}
