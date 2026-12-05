import { isZeroAccountingInvoice } from './receivables.mjs?v=2';
import { warsawDateKey } from './compensation-reminders.mjs?v=4';
import { getInvoiceDate, roundCurrency } from './logic.js?v=27';

export function summarizeOwnInvoices(firms, today = warsawDateKey()) {
  const entries = [];
  const totals = { month: 0, quarter: 0, year: 0, all: 0 };
  const currentMonth = today.slice(0, 7);
  const currentYear = currentMonth.slice(0, 4);
  const quarter = (month) => Math.floor((Number(month.slice(5)) - 1) / 3);
  const currentQuarter = quarter(currentMonth);

  for (const firm of firms) {
    for (const invoice of firm.invoices) {
      if (invoice.kind !== 'own' || invoice.status === 'cancelled') continue;
      entries.push({ invoice, firm });

      const cents = Math.round(roundCurrency(invoice.amount) * 100);
      if (isZeroAccountingInvoice(invoice, firm) || (firm.settlementStartDate && today < firm.settlementStartDate)
        || !Number.isFinite(cents)) continue;
      totals.all += cents;

      const month = getInvoiceDate(invoice).slice(0, 7);
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month.slice(0, 4) !== currentYear) continue;
      totals.year += cents;
      if (quarter(month) === currentQuarter) totals.quarter += cents;
      if (month === currentMonth) totals.month += cents;
    }
  }

  entries.sort((a, b) => getInvoiceDate(b.invoice).localeCompare(getInvoiceDate(a.invoice)));
  return { entries, totals };
}
