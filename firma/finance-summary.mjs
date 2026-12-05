import { invoicePaymentMode, isClientDeposit } from './receivables.mjs';
import { calculateFirmLedger, getBudgetExpenses, getInvoiceDate, getInvoiceMonthKey } from './logic.js?v=26';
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

export function financeInvoiceGroups(invoices, today) {
  const sorted = [...invoices].sort((a, b) => getInvoiceDate(b).localeCompare(getInvoiceDate(a))
    || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const month = today.slice(0, 7);
  const current = sorted.filter((invoice) => getInvoiceMonthKey(invoice) === month);
  const visible = new Set(current.length >= 3 ? current : sorted.slice(0, 3));
  const pending = [];
  const months = new Map();
  for (const invoice of sorted) {
    if (!invoice.skipAccounting && invoicePaymentMode(invoice) === 'unknown') {
      pending.push(invoice);
      continue;
    }
    const key = getInvoiceMonthKey(invoice);
    if (!months.has(key)) months.set(key, { visible: [], hidden: [] });
    months.get(key)[visible.has(invoice) ? 'visible' : 'hidden'].push(invoice);
  }
  return { pending, months: [...months].sort(([a], [b]) => b.localeCompare(a)) };
}
