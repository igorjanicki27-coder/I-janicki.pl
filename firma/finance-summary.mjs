import { invoicePaymentMode, isClientDeposit, isZeroAccountingInvoice } from './receivables.mjs?v=2';
import { calculateFirmLedger, getBudgetExpenses, getInvoiceDate, getInvoiceMonthKey } from './logic.js?v=27';
import { getBudgetPlan, getBudgetSpent } from './budget-schedule.mjs?v=1';

export function financeSummary(firm, today) {
  const ledger = calculateFirmLedger(firm, today);
  const year = Number(today.slice(0, 4));
  const years = new Set([year, ...Object.keys(firm.budgetSchedules || {}).map(Number)]);
  for (const month of ledger.months) years.add(Number(month.slice(0, 4)));
  for (const entry of ledger.adBudgetEntries) years.add(Number(entry.date.slice(0, 4)));
  const plan = getBudgetPlan(firm, year, today);
  const expenses = getBudgetExpenses(firm, year);
  let totalBudget = 0;
  let totalSpent = 0;
  for (const y of years) {
    if (!Number.isInteger(y) || y < 1000 || y > year) continue;
    totalBudget += y === year ? plan.annualAmountCents : getBudgetPlan(firm, y, today).annualAmountCents;
    totalSpent += getBudgetSpent(y === year ? expenses : getBudgetExpenses(firm, y));
  }
  const period = plan.activePeriod;
  const budgetRows = [
    ['Okres', period?.amountCents || 0, period ? getBudgetSpent(expenses, period) : 0],
    ['Rok', plan.annualAmountCents, getBudgetSpent(expenses)],
    ['Łącznie', totalBudget, totalSpent],
  ];
  const deposits = (firm.walletEntries || [])
    .filter(isClientDeposit)
    .sort((a, b) => b.date.localeCompare(a.date) || String(b.createdAt).localeCompare(String(a.createdAt)));
  return { account: ledger.account, totals: ledger.totals, budgetRows, deposits, refundDue: ledger.totals.refundDue };
}

export function financeInvoiceGroups(invoices, firm = {}) {
  const sorted = [...invoices].sort((a, b) => getInvoiceDate(b).localeCompare(getInvoiceDate(a))
    || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  // Keep invoices that still need a payment status at the top of the overview.
  const pending = sorted.filter((invoice) => !isZeroAccountingInvoice(invoice, firm) && invoicePaymentMode(invoice) === 'unknown');
  const pendingSet = new Set(pending);
  const recent = [...pending, ...sorted.filter((invoice) => !pendingSet.has(invoice))].slice(0, 3);
  const visible = new Set(recent);
  const months = new Map();
  for (const invoice of sorted) {
    if (visible.has(invoice)) continue;
    const month = getInvoiceMonthKey(invoice);
    if (!months.has(month)) months.set(month, []);
    months.get(month).push(invoice);
  }
  return { recent, months: [...months].sort(([a], [b]) => b.localeCompare(a)) };
}
