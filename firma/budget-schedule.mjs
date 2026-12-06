import { warsawDateKey } from './compensation-reminders.mjs?v=4';

export const BUDGET_FREQUENCY_OPTIONS = [
  { value: 'daily', label: 'Dzień' },
  { value: 'weekly', label: 'Tydzień' },
  { value: 'monthly', label: 'Miesiąc' },
  { value: 'quarterly', label: 'Kwartał' },
  { value: 'annual', label: 'Rok' },
];

const DAY = 86_400_000;
export const MAX_BUDGET_AMOUNT_CENTS = Math.floor(Number.MAX_SAFE_INTEGER / 366);
const frequencies = new Set(BUDGET_FREQUENCY_OPTIONS.map(({ value }) => value));

function validAmount(amount) {
  return Number.isSafeInteger(amount) && amount >= 0 && amount <= MAX_BUDGET_AMOUNT_CENTS;
}

function dateKey(time) {
  return new Date(time).toISOString().slice(0, 10);
}

export function normalizeBudgetSchedules(value) {
  const schedules = {};
  for (const [year, schedule] of Object.entries(value || {})) {
    if (!/^[1-9]\d{3}$/.test(year) || Number(year) > 9998) continue;
    if (!frequencies.has(schedule?.frequency) || !validAmount(schedule.amountCents)) continue;
    const overrides = Object.fromEntries(Object.entries(schedule.overrides || {}).filter(([start, amount]) =>
      /^\d{4}-\d{2}-\d{2}$/.test(start) && start.startsWith(year) && validAmount(amount)
    ));
    schedules[year] = { frequency: schedule.frequency, amountCents: schedule.amountCents, overrides };
  }
  return schedules;
}

export function hasBudgetPlan(firm, year) {
  return Boolean(firm.budgetSchedules?.[year]
    || (firm.months || []).some(({ month, budget }) => month?.startsWith(year + '-') && Number(budget) > 0)
    || (firm.adBudgetEntries || []).some(({ date }) => date?.startsWith(year + '-')));
}

export function removeBudgetPlan(firm, year) {
  const budgetSchedules = { ...firm.budgetSchedules };
  delete budgetSchedules[year];
  return {
    budgetSchedules,
    months: (firm.months || []).map((entry) => entry.month?.startsWith(year + '-') ? { ...entry, budget: 0 } : entry),
    adBudgetEntries: (firm.adBudgetEntries || []).filter(({ date }) => !date?.startsWith(year + '-')),
  };
}

export function getBudgetPeriods(year, schedule) {
  if (!schedule) return [];
  const yearEnd = Date.UTC(year + 1, 0, 1);
  const periods = [];
  let start = Date.UTC(year, 0, 1);
  while (start < yearEnd) {
    const date = new Date(start);
    const month = date.getUTCMonth();
    let next;
    switch (schedule.frequency) {
      case 'daily':
        next = start + DAY;
        break;
      case 'weekly':
        next = start + (7 - (date.getUTCDay() + 6) % 7) * DAY;
        break;
      case 'monthly':
        next = Date.UTC(year, month + 1, 1);
        break;
      case 'quarterly':
        next = Date.UTC(year, month + 3, 1);
        break;
      case 'annual':
        next = yearEnd;
        break;
      default:
        return [];
    }

    next = Math.min(next, yearEnd);
    const startDate = dateKey(start);
    const endDate = dateKey(next - DAY);
    periods.push({
      startDate,
      endDate,
      amountCents: schedule.overrides?.[startDate] ?? schedule.amountCents,
    });
    start = next;
  }
  return periods;
}

export function getBudgetPlan(firm, year, today = warsawDateKey()) {
  const schedule = firm.budgetSchedules?.[year] || null;
  const periods = schedule
    ? getBudgetPeriods(year, schedule)
    : (firm.months || [])
      .filter(({ month }) => /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && Number(month.slice(0, 4)) === year)
      .filter(({ budget }) => Number(budget) > 0)
      .map(({ month, budget }) => ({
        startDate: month + '-01',
        endDate: dateKey(Date.UTC(year, Number(month.slice(5)), 1) - DAY),
        amountCents: Math.round(Number(budget) * 100),
      }))
      .sort((left, right) => left.startDate.localeCompare(right.startDate));
  const activePeriod = periods.find(({ startDate, endDate }) => startDate <= today && today <= endDate) || null;
  const legacyAnnualExtras = schedule ? 0 : (firm.adBudgetEntries || [])
    .filter(({ date }) => date?.startsWith(year + '-'))
    .reduce((total, { amount }) => total + Math.round((Number(amount) || 0) * 100), 0);
  const annualAmountCents = periods.reduce((total, period) => total + period.amountCents, legacyAnnualExtras);
  return { schedule, periods, activePeriod, annualAmountCents };
}

export function getBudgetSpent(expenses, period) {
  return expenses.reduce((total, { date, amountCents }) =>
    !period || (date >= period.startDate && date <= period.endDate) ? total + amountCents : total, 0);
}
