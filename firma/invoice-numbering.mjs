function invoiceSequence(invoice) {
  if (invoice?.kind !== 'own') return null;
  const match = String(invoice.number || '').match(/^(\d+)\/(?:i-JANICKI\/)?(\d{4})$/);
  if (!match) return null;
  const number = Number(match[1]);
  return Number.isSafeInteger(number) && number > 0 ? { number, year: match[2] } : null;
}

function scanInvoices(state, year, excludedInvoice = null) {
  let highestNumber = 0;
  let lastDate = '';
  for (const firm of state.firms || []) {
    for (const invoice of firm.invoices || []) {
      if (invoice === excludedInvoice) continue;
      const sequence = invoiceSequence(invoice);
      if (!sequence || sequence.year !== year) continue;
      // An existing document reserves its number, including cancelled invoices.
      highestNumber = Math.max(highestNumber, sequence.number);
      if (invoice.issueDate > lastDate) lastDate = invoice.issueDate;
    }
  }
  return { highestNumber, lastDate };
}

export function getInvoiceNumberingState(state, year) {
  const existing = scanInvoices(state, year);
  const savedCounter = Number(state.invoiceCounters?.[year]);
  const counter = Number.isSafeInteger(savedCounter) && savedCounter > 0 ? savedCounter : 0;
  const savedDate = state.invoiceCounterDates?.[year] || '';
  return {
    counter: Math.max(counter, existing.highestNumber),
    lastDate: savedDate > existing.lastDate ? savedDate : existing.lastDate,
  };
}

export function nextInvoiceNumber(state, issueDate, commit = false) {
  const year = String(issueDate).slice(0, 4);
  const { counter, lastDate } = getInvoiceNumberingState(state, year);
  if (lastDate && issueDate < lastDate) return null;
  const current = counter + 1;
  if (commit) {
    state.invoiceCounters ||= {};
    state.invoiceCounterDates ||= {};
    state.invoiceCounters[year] = current;
    state.invoiceCounterDates[year] = issueDate;
  }
  return `${current}/i-JANICKI/${year}`;
}

export function canReleaseInvoiceNumber(state, invoice) {
  const sequence = invoiceSequence(invoice);
  if (!sequence || invoice.status === 'cancelled') return false;
  const current = getInvoiceNumberingState(state, sequence.year);
  const remaining = scanInvoices(state, sequence.year, invoice);
  return sequence.number === current.counter
    && remaining.highestNumber < sequence.number
    && remaining.lastDate <= invoice.issueDate;
}

// Call before removing the invoice so eligibility is checked against the full state.
export function releaseInvoiceNumber(state, invoice) {
  const sequence = invoiceSequence(invoice);
  if (!sequence) return false;
  const { number, year } = sequence;
  const canRelease = canReleaseInvoiceNumber(state, invoice);
  const current = getInvoiceNumberingState(state, year);
  state.invoiceCounters ||= {};
  state.invoiceCounterDates ||= {};
  if (!canRelease) {
    // Preserve the reserved number even if the saved counter was already stale.
    state.invoiceCounters[year] = current.counter;
    if (current.lastDate) state.invoiceCounterDates[year] = current.lastDate;
    return false;
  }
  const remaining = scanInvoices(state, year, invoice);
  if (number > 1) state.invoiceCounters[year] = number - 1;
  else delete state.invoiceCounters[year];
  if (remaining.lastDate) state.invoiceCounterDates[year] = remaining.lastDate;
  else delete state.invoiceCounterDates[year];
  return true;
}
