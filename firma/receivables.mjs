import { getCompensationPayments, warsawDateKey } from './compensation-reminders.mjs?v=4';

// Accounting starts fresh without changing the original invoices or deposits.
export const SETTLEMENT_START_DATE = '2027-01-01';

const cents = (value) => Math.round((Number(value) || 0) * 100);

export function invoicePaymentMode(invoice) {
  if (!invoice) return 'unpaid';
  if (invoice.status === 'cancelled') return 'cancelled';
  if (['client-account', 'unpaid', 'paid'].includes(invoice.paymentMode)) return invoice.paymentMode;
  if (invoice.kind === 'external') {
    if (invoice.paidBy === 'client') return 'client-account';
    if (invoice.paidBy === 'me') return 'unpaid';
    if (!invoice.paidBy && !['paid', 'unpaid'].includes(invoice.status)) return 'unknown';
  }
  return invoice.status === 'paid' || invoice.paidBy ? 'paid' : 'unpaid';
}

export function isClientDeposit(entry) {
  return (entry.type || 'income') === 'income' && !entry.linkedInvoiceId && entry.source !== 'invoice';
}

export function isPreviousSettlement(firm, date) {
  return Boolean(firm?.settlementStartDate && String(date || '').slice(0, 10) < firm.settlementStartDate);
}

export function invoiceSettlementDate(invoice) {
  return invoice.issueDate || invoice.recordedDate || (invoice.month ? invoice.month + '-01' : invoice.createdAt);
}

export function isZeroAccountingInvoice(invoice, firm) {
  return invoice.skipAccounting === true || isPreviousSettlement(firm, invoiceSettlementDate(invoice));
}

function compareItems(a, b) {
  return a.date.localeCompare(b.date) || a.key.localeCompare(b.key);
}

function orderedDeposits(firm) {
  return (firm.walletEntries || []).filter(isClientDeposit).sort((a, b) =>
    String(a.date).localeCompare(String(b.date)) || String(a.createdAt).localeCompare(String(b.createdAt)));
}

function depositSelection(entry, allocations = entry.allocations || []) {
  return {
    selectedKeys: entry.selectedKeys ?? allocations.map((item) => item.key),
    useCredit: entry.useCredit ?? (entry.creditUses ? entry.creditUses.length > 0
      : allocations.reduce((sum, item) => sum + item.amountCents, 0) > cents(entry.amount)),
  };
}

export function receivables(firm, today = warsawDateKey()) {
  if (!firm.settlementStartDate) return calculateReceivables(firm, today);
  const isPrevious = (date) => isPreviousSettlement(firm, date);
  const active = calculateReceivables(firm, today, (date) => !isPrevious(date));
  const previous = calculateReceivables(firm, today, isPrevious);
  const depositDetails = new Map([...previous.depositDetails, ...active.depositDetails]);
  if (today < firm.settlementStartDate) {
    return { byKey: new Map(), outstanding: [], creditSources: [], creditCents: 0, amountDueCents: 0, depositDetails };
  }
  return { ...active, depositDetails };
}

function calculateReceivables(firm, today, includesDate = () => true, replanFrom = null) {
  const items = [];
  const alreadyPaid = new Set();
  function add(key, type, label, date, amountCents, legacyRefund = false) {
    if (amountCents > 0) items.push({ key, type, label, date: date || '', amountCents, remainingCents: amountCents, legacyRefund });
  }
  for (const invoice of firm.invoices || []) {
    const mode = invoicePaymentMode(invoice);
    if (!includesDate(invoiceSettlementDate(invoice)) || invoice.skipAccounting || (mode !== 'unpaid' && mode !== 'paid')) continue;
    if (mode === 'paid') alreadyPaid.add('invoice:' + invoice.id);
    const external = invoice.kind === 'external';
    const label = [invoice.number, invoice.title].filter(Boolean).join(' · ') || 'Faktura';
    add('invoice:' + invoice.id, external ? 'external' : 'own', label, invoice.issueDate || invoice.recordedDate,
      cents(invoice.amount), external && invoice.paidBy === 'me');
  }
  for (const payment of getCompensationPayments(firm, today)) {
    const legacyId = firm.compensationPayments?.[payment.dueDate]?.legacyEntryId;
    if (!payment.paid && includesDate(payment.dueDate)) add(legacyId ? 'manual:' + legacyId : 'salary:' + payment.dueDate, 'salary', 'Wynagrodzenie', payment.dueDate, payment.amountCents);
  }
  const imported = new Set(Object.values(firm.compensationPayments || {}).map((p) => p?.legacyEntryId).filter(Boolean));
  for (const entry of firm.compensationEntries || []) {
    if (!imported.has(entry.id) && entry.date <= today && includesDate(entry.date)) {
      add('manual:' + entry.id, 'salary', entry.title || 'Wynagrodzenie', entry.date, cents(entry.amount));
    }
  }
  items.sort(compareItems);
  const byKey = new Map(items.map((item) => [item.key, item]));
  const sources = new Map();
  const depositDetails = new Map();
  let recalculate = false;
  let modernIndex = 0;
  for (const payment of orderedDeposits(firm)) {
    if (!includesDate(payment.date)) continue;
    const depositCents = cents(payment.amount);
    if (payment === replanFrom) recalculate = true;
    if (!Array.isArray(payment.allocations)) {
      // Earlier versions applied deposits only to invoices paid personally.
      let available = depositCents;
      const allocations = [];
      for (const item of items) {
        if (!item.legacyRefund || !available) continue;
        const covered = Math.min(item.remainingCents, available);
        if (!covered) continue;
        allocations.push({ key: item.key, label: item.label, date: item.date, amountCents: covered });
        item.remainingCents -= covered;
        available -= covered;
      }
      depositDetails.set(payment, { allocations, usedSources: [], createdCents: 0 });
      continue;
    }
    let allocations = payment.allocations;
    let creditUses = payment.creditUses;
    if (recalculate) {
      const selection = depositSelection(payment);
      const creditSources = [...sources.values()].filter((source) => source.remainingCents > 0);
      // A manually settled invoice can retain the part historically covered by this deposit.
      const saved = new Map(allocations.map((allocation) => [allocation.key, allocation.amountCents]));
      const outstanding = items.map((item) => alreadyPaid.has(item.key)
        ? { ...item, remainingCents: Math.min(item.remainingCents, saved.get(item.key) || 0) } : item);
      const creditCents = creditSources.reduce((sum, source) => sum + source.remainingCents, 0);
      const plan = planDeposit({ outstanding, creditCents, creditSources }, new Set(selection.selectedKeys), depositCents, selection.useCredit);
      allocations = plan.allocations;
      creditUses = plan.creditUses;
    }
    const requested = allocations.reduce((sum, allocation) => sum + (Number.isSafeInteger(allocation.amountCents)
      && allocation.amountCents > 0 ? allocation.amountCents : 0), 0);
    // Older deposits recorded the selected costs only. Reconstruct their funding in deposit order.
    const uses = creditUses ?? takeCredit(sources.values(), requested - depositCents);
    const availableUses = uses.flatMap(({ sourceId, amountCents }) => {
      const source = sources.get(sourceId);
      return source && amountCents > 0 ? [{ source, limit: Math.min(source.remainingCents, amountCents) }] : [];
    });
    let applied = 0;
    const available = depositCents + availableUses.reduce((sum, use) => sum + use.limit, 0);
    const appliedAllocations = [];
    for (const allocation of allocations) {
      const item = byKey.get(allocation.key);
      if (!item || !Number.isSafeInteger(allocation.amountCents) || allocation.amountCents <= 0) continue;
      const covered = Math.min(available - applied, item.remainingCents, allocation.amountCents);
      item.remainingCents -= covered;
      applied += covered;
      if (covered) appliedAllocations.push({ ...allocation, amountCents: covered });
    }
    let fromCredit = Math.max(0, applied - depositCents);
    const usedSources = [];
    for (const { source, limit } of availableUses) {
      const usedCents = Math.min(fromCredit, limit);
      if (!usedCents) continue;
      source.remainingCents -= usedCents;
      fromCredit -= usedCents;
      usedSources.push({ ...source, usedCents });
    }
    const createdCents = Math.max(0, depositCents - applied);
    const source = { sourceId: payment.id || 'old:' + modernIndex, date: payment.date, createdAt: payment.createdAt,
      depositCents, createdCents, remainingCents: createdCents };
    modernIndex++;
    if (createdCents) sources.set(source.sourceId, source);
    depositDetails.set(payment, { allocations: appliedAllocations, usedSources, createdCents });
  }
  const creditSources = [...sources.values()].filter((source) => source.remainingCents > 0);
  const creditCents = creditSources.reduce((sum, source) => sum + source.remainingCents, 0);
  // Marking an invoice as settled in its form also covers any balance left after deposits.
  // Keep the money already applied to that invoice in place.
  for (const key of alreadyPaid) {
    const item = byKey.get(key);
    if (item) item.remainingCents = 0;
  }
  const outstanding = items.filter((item) => item.remainingCents > 0);
  const openCents = outstanding.reduce((total, item) => total + item.remainingCents, 0);
  return { byKey, outstanding, creditSources, depositDetails, creditCents, amountDueCents: Math.max(0, openCents - creditCents) };
}

function takeCredit(sources, neededCents) {
  const uses = [];
  for (const source of sources) {
    if (neededCents <= 0) break;
    const amountCents = Math.min(neededCents, source.remainingCents);
    if (amountCents > 0) uses.push({ sourceId: source.sourceId, amountCents });
    neededCents -= amountCents;
  }
  return uses;
}

export function planDeposit(account, selectedKeys, amountCents, useCredit = false) {
  const credit = useCredit ? account.creditCents : 0;
  let available = amountCents + credit;
  let selectedCents = 0;
  const allocations = [];
  for (const item of account.outstanding) {
    if (!selectedKeys.has(item.key)) continue;
    selectedCents += item.remainingCents;
    const applied = Math.min(item.remainingCents, available);
    if (applied > 0) allocations.push({ key: item.key, label: item.label, date: item.date, amountCents: applied });
    available -= applied;
  }
  const creditUses = useCredit ? takeCredit(account.creditSources, selectedCents - amountCents) : [];
  return { allocations, creditUses, selectedCents, differenceCents: amountCents + credit - selectedCents };
}

export function depositEditContext(firm, entry) {
  const includesDate = (date) => isPreviousSettlement(firm, date) === isPreviousSettlement(firm, entry.date);
  const deposits = orderedDeposits(firm).filter((deposit) => includesDate(deposit.date));
  const position = deposits.indexOf(entry);
  if (position < 0) throw new Error('Nie znaleziono wpłaty.');
  const allocations = entry.allocations ?? receivables(firm, entry.date).depositDetails.get(entry).allocations;
  const selection = depositSelection(entry, allocations);
  const paidAmounts = new Map(allocations.map((item) => [item.key, item.amountCents]));
  const invoices = (firm.invoices || []).map((invoice) => {
    const covered = paidAmounts.get('invoice:' + invoice.id);
    return covered && invoicePaymentMode(invoice) === 'paid' ? { ...invoice, paymentMode: 'unpaid' } : invoice;
  });
  const account = calculateReceivables({ ...firm, invoices, walletEntries: deposits.slice(0, position) }, entry.date, includesDate);
  for (const invoice of firm.invoices || []) {
    const item = account.byKey.get('invoice:' + invoice.id);
    if (item && invoicePaymentMode(invoice) === 'paid') item.remainingCents = Math.min(item.remainingCents, paidAmounts.get(item.key) || 0);
  }
  account.outstanding = account.outstanding.filter((item) => item.remainingCents > 0);
  return { account, ...selection };
}

export function correctDeposit(firm, entry, changes, today = warsawDateKey()) {
  return reviseDeposits(firm, entry, { ...entry, ...changes }, today);
}

export function removeDeposit(firm, entry, today = warsawDateKey()) {
  return reviseDeposits(firm, entry, null, today);
}

function reviseDeposits(firm, entry, replacement, today) {
  const includesDate = (date) => isPreviousSettlement(firm, date) === isPreviousSettlement(firm, entry.date);
  const ordered = orderedDeposits(firm).filter((deposit) => includesDate(deposit.date));
  const position = ordered.indexOf(entry);
  if (position < 0) throw new Error('Nie znaleziono wpłaty.');
  const revised = new Map();
  if (replacement) revised.set(entry, replacement);
  for (const later of ordered.slice(position + 1)) {
    if (Array.isArray(later.allocations)) revised.set(later, { ...later, ...depositSelection(later) });
  }
  const walletEntries = firm.walletEntries.filter((original) => replacement || original !== entry)
    .map((original) => revised.get(original) ?? original);
  if (!revised.size) return walletEntries;
  const firstRevised = revised.values().next().value;
  const account = calculateReceivables({ ...firm, walletEntries }, today, includesDate, firstRevised);
  for (const updated of revised.values()) {
    const detail = account.depositDetails.get(updated);
    updated.allocations = detail.allocations;
    updated.creditUses = detail.usedSources.map(({ sourceId, usedCents }) => ({ sourceId, amountCents: usedCents }));
  }
  return walletEntries;
}
