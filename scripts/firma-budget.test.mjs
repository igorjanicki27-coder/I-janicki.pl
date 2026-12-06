import assert from 'node:assert/strict';
import test from 'node:test';
import { getBudgetPeriods, getBudgetPlan, getBudgetSpent, hasBudgetPlan, normalizeBudgetSchedules, removeBudgetPlan } from '../firma/budget-schedule.mjs';
import { getBudgetExpenses } from '../firma/logic.js';

test('budget periods cover the whole calendar year without overlaps', () => {
  for (const [frequency, count] of [['daily', 366], ['weekly', 53], ['monthly', 12], ['quarterly', 4], ['annual', 1]]) {
    const periods = getBudgetPeriods(2024, { frequency, amountCents: 5000 });
    assert.equal(periods.length, count);
    assert.equal(periods[0].startDate, '2024-01-01');
    assert.equal(periods.at(-1).endDate, '2024-12-31');
    periods.slice(1).forEach(({ startDate }, index) => {
      assert.equal(Date.parse(startDate) - Date.parse(periods[index].endDate), 86_400_000);
    });
  }
  const [first, second] = getBudgetPeriods(2026, { frequency: 'weekly', amountCents: 5000 });
  assert.equal(first.endDate, '2026-01-04');
  assert.equal(second.startDate, '2026-01-05');
});

test('annual and current budget amounts include manual overrides, even when set to zero', () => {
  const budgetSchedules = normalizeBudgetSchedules({
    2026: { frequency: 'quarterly', amountCents: 20000, overrides: { '2026-04-01': 0, '2026-10-01': 22000 } },
    2027: { frequency: 'unknown', amountCents: 20000 },
  });
  assert.equal(budgetSchedules[2027], undefined);
  const firm = { budgetSchedules, months: [{ month: '2025-01', budget: 50 }, { month: '2026-01', budget: 500 }] };
  const plan = getBudgetPlan(firm, 2026, '2026-04-01');
  assert.equal(plan.activePeriod.amountCents, 0);
  assert.equal(plan.annualAmountCents, 62000);
  assert.equal(getBudgetPlan(firm, 2025, '2026-04-01').annualAmountCents, 5000);
});

test('budget spending respects recorded date, accounting month and opted-out invoices', () => {
  const invoice = { kind: 'external', month: '2026-12', amount: 125.50, recordedDate: '2026-12-05' };
  const firm = {
    invoices: [
      { ...invoice, id: 'counts' },
      { ...invoice, id: 'excluded', subtractFromBudget: false, paidBy: 'me' },
      { ...invoice, id: 'skipped', skipAccounting: true },
      { ...invoice, id: 'cancelled', status: 'cancelled' },
    ],
    expenses: [
      { linkedInvoiceId: 'counts', month: '2026-12', amount: 125.50 },
      { month: '2026-11', date: '2026-12-05', amount: 14.50 },
    ],
  };
  const expenses = getBudgetExpenses(firm, 2026);
  const [current] = getBudgetPeriods(2026, { frequency: 'daily', amountCents: 10000 })
    .filter(({ startDate }) => startDate === '2026-12-05');
  assert.equal(getBudgetSpent(expenses, current), 12550);
  assert.equal(getBudgetSpent(expenses), 14000);
});


test('deleting a single year removes its budget and overrides without reviving older budget entries', () => {
  const invoice = { kind: 'external', issueDate: '2027-01-03', amount: 25 };
  const firm = {
    budgetSchedules: {
      2026: { frequency: 'annual', amountCents: 50000, overrides: {} },
      2027: { frequency: 'quarterly', amountCents: 80000, overrides: { '2027-01-01': 90000 } },
      2028: { frequency: 'annual', amountCents: 30000, overrides: {} },
    },
    months: [{ month: '2027-01', budget: 40, note: 'Zachowaj notatkę' }],
    adBudgetEntries: [{ date: '2027-01-01', amount: 25 }, { date: '2026-01-01', amount: 40 }],
    invoices: [invoice],
  };
  assert.equal(hasBudgetPlan(firm, 2027), true);
  const updated = { ...firm, ...removeBudgetPlan(firm, 2027) };
  assert.equal(hasBudgetPlan(updated, 2027), false);
  assert.equal(getBudgetPlan(updated, 2027).annualAmountCents, 0);
  assert.equal(getBudgetPlan(updated, 2028).annualAmountCents, 30000);
  assert.equal(getBudgetPlan(updated, 2026).annualAmountCents, 50000);
  assert.equal(updated.months[0].note, 'Zachowaj notatkę');
  assert.equal(updated.invoices[0], invoice);
  assert.equal(getBudgetSpent(getBudgetExpenses(updated, 2027)), 2500);
  assert.equal(firm.budgetSchedules[2027].overrides['2027-01-01'], 90000);

  updated.budgetSchedules = normalizeBudgetSchedules({
    ...updated.budgetSchedules,
    2027: { frequency: 'monthly', amountCents: 12000, overrides: {} },
  });
  assert.equal(getBudgetPlan(updated, 2027).annualAmountCents, 144000);
});
