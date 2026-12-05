import assert from 'node:assert/strict';
import test from 'node:test';
import { financeInvoiceGroups, financeSummary } from '../firma/finance-summary.mjs';
import { summarizeOwnInvoices } from '../firma/own-invoices.mjs';
import { getBudgetExpenses } from '../firma/logic.js';
import { buildFirmOperations, filterFirmOperations } from '../firma/operations.mjs';
import { receivables, removeDeposit, SETTLEMENT_START_DATE } from '../firma/receivables.mjs';
import { findCompensationReminders, findSettlementReminders } from './check-firma-post-deadlines.mjs';

function exampleFirm() {
  const prior = '2026-12-01';
  return {
    id: 'firm',
    settlementStartDate: SETTLEMENT_START_DATE,
    invoices: [
      { id: 'prev', kind: 'external', paymentMode: 'unpaid', number: 'FV/2026', issueDate: prior, amount: 150 },
      { id: 'unpaid', kind: 'own', number: 'OWN/2026', issueDate: prior, amount: 90 },
      { id: 'unknown', kind: 'external', status: 'issued', number: 'PENDING/2026', issueDate: prior, amount: 20 },
      { id: 'jan', kind: 'own', number: 'FV/2027', issueDate: SETTLEMENT_START_DATE, amount: 80 },
    ],
    compensationSchedule: [{ startDate: prior, endDate: '2027-01-31', frequency: 'monthly', amountCents: 5000 }],
    walletEntries: [
      { id: 'archive', date: '2026-12-02', amount: 200, allocations: [
        { key: 'invoice:prev', label: 'FV/2026', date: prior, amountCents: 15000 },
      ] },
    ],
  };
}

test('the opening balance is zero now and January only includes the new period', () => {
  const firm = exampleFirm();
  const original = structuredClone(firm);
  const december = financeSummary(firm, '2026-12-05');
  assert.equal(december.totals.amountDue, 0);
  assert.equal(december.totals.refundDue, 0);
  assert.equal(december.totals.credit, 0);
  assert.equal(december.totals.totalOutstandingCompensation, 0);
  assert.equal(december.deposits[0].amount, 200);
  assert.equal(december.account.depositDetails.get(firm.walletEntries[0]).createdCents, 5000);

  const jan = receivables(firm, '2027-01-04');
  assert.deepEqual(jan.outstanding.map((item) => item.key), ['invoice:jan', 'salary:2027-01-01']);
  assert.equal(jan.amountDueCents, 13000);
  assert.equal(jan.creditCents, 0);
  assert.equal(financeInvoiceGroups(firm.invoices, firm).recent[0].number, 'FV/2027');
  assert.deepEqual(firm, original);

  assert.deepEqual(findCompensationReminders([firm], '2026-12-07'), []);
  assert.deepEqual(findSettlementReminders([firm], '2026-12-07'), []);
  assert.equal(findCompensationReminders([firm], '2027-01-04')[0].overdueTotalCents, 5000);
  assert.equal(findSettlementReminders([firm], '2027-01-04')[0].amountDue, 130);
});

test('historic payments remain searchable and their old credit is isolated from new payments', () => {
  const firm = exampleFirm();
  const januaryPayment = { id: 'j-pay', date: '2027-01-04', amount: 20,
    allocations: [{ key: 'invoice:jan', label: 'FV/2027', amountCents: 5000 }],
    creditUses: [{ sourceId: 'archive', amountCents: 3000 }] };
  firm.walletEntries.push(januaryPayment);
  const today = '2027-01-04';
  const account = receivables(firm, today);
  assert.equal(account.byKey.get('invoice:jan').remainingCents, 6000);
  assert.equal(account.amountDueCents, 11000);
  assert.deepEqual(account.depositDetails.get(januaryPayment).usedSources, []);

  const result = filterFirmOperations(buildFirmOperations(firm, today), 'FV/2026').find(({ area }) => area === 'wallet');
  assert.equal(result.at, '2026-12-02');
  assert.equal(result.sections[0].title, 'Rozliczenie archiwalne');
  assert.equal(removeDeposit(firm, firm.walletEntries[0], today)[0], januaryPayment);
});


test('old invoices and compensation count as zero in the budget and financial totals, with originals retained', () => {
  const firm = exampleFirm();
  const prior = '2026-12-01';
  firm.budgetSchedules = { 2026: { frequency: 'annual', amountCents: 50000, overrides: {} } };
  firm.compensationEntries = [{ id: 'legacy-salary', date: prior, amount: 25 }];
  firm.expenses = [{ id: 'legacy-cost', date: prior, amount: 35 }];
  firm.balanceEntries = [{ date: prior, amount: 10 }];
  firm.adBudgetEntries = [{ date: prior, amount: 30, billClient: true }];
  firm.invoices.push({ id: 'j-cost', issueDate: SETTLEMENT_START_DATE, kind: 'external', paymentMode: 'client-account', amount: 50 });

  const december = financeSummary(firm, '2026-12-05');
  assert.equal(december.totals.amountDue, 0);
  assert.equal(december.totals.totalPaymentsReceived, 0);
  assert.equal(december.totals.totalCompensation, 0);
  assert.equal(december.totals.totalBalanceAdded, 0);
  assert.equal(december.totals.totalChargeableAdBudget, 0);
  assert.deepEqual(december.budgetRows[1], ['Rok', 50000, 0]);
  assert.deepEqual(getBudgetExpenses(firm, 2026), []);
  assert.deepEqual(getBudgetExpenses(firm, 2027), [{ date: SETTLEMENT_START_DATE, amountCents: 5000 }]);
  assert.deepEqual(summarizeOwnInvoices([firm], '2026-12-05').totals, { month: 0, quarter: 0, year: 0, all: 0 });
  assert.deepEqual(summarizeOwnInvoices([firm], '2027-01-04').totals, { month: 8000, quarter: 8000, year: 8000, all: 8000 });
  assert.equal(firm.invoices[0].amount, 150);
  assert.equal(firm.compensationEntries[0].amount, 25);
});
