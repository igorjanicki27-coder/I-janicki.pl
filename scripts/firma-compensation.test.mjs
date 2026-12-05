import assert from 'node:assert/strict';
import test from 'node:test';
import {
  changeCompensationSchedule,
  compensationAmountCents,
  earliestCompensationChangeDate,
  getCompensationPayments,
  getCompensationReminderStatus,
  matchLegacyCompensationEntries,
  warsawDateKey,
} from '../firma/compensation-reminders.mjs';
import { calculateFirmLedger, formatCurrency, summarizeLedgerScope } from '../firma/logic.js';
import { buildReminderDigest, findCompensationReminders, findSettlementReminders } from './check-firma-post-deadlines.mjs';

const terms = (startDate, frequency = 'monthly', amountCents = 100_00) => ({ startDate, frequency, amountCents });

test('changing the rate on the next due date keeps the monthly anchor and older amounts', () => {
  const firm = { compensationSchedule: [terms('2026-01-31')] };
  firm.compensationSchedule = changeCompensationSchedule(firm, terms('2026-02-28', 'monthly', 125_50));
  assert.deepEqual(getCompensationPayments(firm, '2026-02-28', 2).map(({ dueDate, amountCents }) => [dueDate, amountCents]), [
    ['2026-01-31', 100_00],
    ['2026-02-28', 125_50],
    ['2026-03-31', 125_50],
    ['2026-04-30', 125_50],
  ]);
  firm.compensationSchedule = changeCompensationSchedule(firm, terms('2026-04-08', 'weekly', 50_00));
  assert.deepEqual(getCompensationPayments(firm, '2026-04-15').map(({ dueDate }) => dueDate),
    ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-08', '2026-04-15']);
});

test('arrears exclude paid, waived and current-day payments and use the exact edited amount', () => {
  const firm = {
    compensationSchedule: [terms('2026-11-09', 'weekly')],
    compensationPayments: {
      '2026-11-09': { paid: true },
      '2026-11-16': { amountCents: 0 },
      '2026-11-23': { amountCents: compensationAmountCents('19,99') },
      '2026-12-14': { amountCents: 120_00 },
    },
  };
  const status = getCompensationReminderStatus(firm, '2026-12-07');
  assert.deepEqual(status.overdueItems.map(({ dueDate }) => dueDate), ['2026-11-23', '2026-11-30']);
  assert.equal(status.overdueTotalCents, 119_99);
  assert.equal(earliestCompensationChangeDate(firm, '2026-12-07'), '2026-12-15');
  assert.equal(warsawDateKey(new Date('2026-12-06T23:30:00Z')), '2026-12-07');
});

test('legacy matching prefers the exact date, permits unique months and leaves ambiguous records alone', () => {
  const firm = {
    compensationSchedule: [terms('2026-11-09', 'weekly'), terms('2026-12-01')],
    compensationEntries: [
      { id: 'precise', date: '2026-11-16', amount: 85 },
      { id: 'ambiguous', date: '2026-11-11', amount: 90 },
      { id: 'monthly', date: '2027-01-04', period: '2026-12', amount: 102.50 },
      { id: 'outside', date: '2026-11-23', period: '__out_of_period__', amount: 110 },
    ],
  };
  assert.deepEqual(matchLegacyCompensationEntries(firm, '2027-01-06'), {
    '2026-11-16': { amountCents: 85_00, paid: true, legacyEntryId: 'precise' },
    '2026-12-01': { amountCents: 102_50, paid: true, legacyEntryId: 'monthly' },
  });
});

test('settlement counts generated payments once, retains gross amounts and reflects paid reversals', () => {
  const firm = {
    compensationSchedule: [terms('2026-10-15')],
    compensationEntries: [
      { id: 'linked', date: '2026-10-15', amount: 80 },
      { id: 'manual', date: '2026-10-02', amount: 20 },
    ],
    compensationPayments: {
      '2026-10-15': { paid: true, amountCents: 80_00, legacyEntryId: 'linked' },
      '2026-11-15': { amountCents: 65_30 },
    },
  };
  const today = '2026-11-15';
  const ledger = calculateFirmLedger(firm, today);
  assert.equal(ledger.totals.totalCompensation, 165.30);
  assert.equal(ledger.totals.amountDue, 85.30);
  assert.equal(summarizeLedgerScope(ledger, '2026-11').settlementBalance, 65.30);
  firm.compensationPayments['2026-11-15'].paid = true;
  assert.equal(calculateFirmLedger(firm, today).totals.amountDue, 20);
  firm.compensationPayments['2026-11-15'].paid = false;
  assert.equal(calculateFirmLedger(firm, today).totals.amountDue, 85.30);
});

test('the Monday digest reports each company once with all overdue periods and their total', () => {
  const firm = {
    id: 'example',
    name: 'Firma testowa',
    compensationSchedule: [terms('2026-11-23', 'weekly')],
    compensationPayments: { '2026-11-30': { amountCents: 150_19 } },
  };
  assert.deepEqual(findCompensationReminders([firm], '2026-12-06'), []);
  const reminders = findCompensationReminders([firm], '2026-12-07');
  assert.equal(reminders.length, 1);
  const digest = buildReminderDigest({ reminders: [] }, [], reminders, '2026-12-07');
  assert.ok(digest.includes(`Firma testowa — zaległe okresy: 2, łączna kwota: ${formatCurrency(250.19)}`));
  firm.compensationReminderKeys = [reminders[0].reminderKey];
  assert.deepEqual(findCompensationReminders([firm], '2026-12-07'), []);
  assert.equal(findCompensationReminders([firm], '2026-12-14')[0].overdueCount, 3);
});

test('the header separates receivables while the Monday digest shows only positive combined balances', () => {
  const today = '2026-12-07';
  const month = '2026-12';
  const invoice = { kind: 'own', status: 'issued', month, issueDate: '2026-12-01', amount: 300 };
  const firm = {
    name: 'Klient z należnością',
    invoices: [
      { ...invoice, id: 'unpaid' },
      { ...invoice, id: 'paid', status: 'paid', paidBy: 'client', amount: 99 },
      { ...invoice, id: 'void', status: 'cancelled' },
      { ...invoice, id: 'excluded', skipAccounting: true },
      { ...invoice, id: 'vendor', kind: 'external' },
      { ...invoice, id: 'paid-vendor', kind: 'external', status: 'paid', paidBy: 'me', amount: 60 },
    ],
    expenses: [{ id: 'expenses', month, payer: 'my_funds', amount: 75 }],
    compensationSchedule: [terms('2026-12-01', 'monthly', 120_00)],
    compensationEntries: [{ id: 'legacy', date: '2026-12-01', amount: 40 }],
    balanceEntries: [{ date: '2026-12-01', amount: -10 }],
    adBudgetEntries: [{ amount: 25, billClient: true }],
    walletEntries: [{ date: '2026-12-01', type: 'income', amount: 100 }],
  };
  const { totals } = calculateFirmLedger(firm, today);
  assert.equal(totals.totalUnpaidOwnInvoices, 300);
  assert.equal(totals.totalOutstandingCompensation, 160);
  assert.equal(totals.refundDue, 0);
  assert.equal(totals.amountDue, 460);

  const sameWeek = { ...firm, name: 'Już wysłane', settlementReminderKeys: ['settlement-weekly:2026-12-07'] };
  const zeroBalance = { invoices: [firm.invoices.at(-1)], name: 'Wyzerowany', walletEntries: [{ date: '2026-12-01', type: 'income', amount: 610 }] };
  const overpaid = { ...zeroBalance, name: 'Nadpłacony', walletEntries: [{ date: '2026-12-01', type: 'income', amount: 615 }] };
  const firms = [firm, sameWeek, zeroBalance, overpaid];
  assert.deepEqual(findSettlementReminders(firms, '2026-12-08'), []);
  const reminders = findSettlementReminders(firms, today);
  assert.deepEqual(reminders.map(({ firm, amountDue }) => [firm.name, amountDue]), [['Klient z należnością', 460]]);
  const digest = buildReminderDigest({ reminders: [] }, [], findCompensationReminders([firm], today), today, reminders);
  assert.ok(digest.includes(`Klient z należnością — do zapłaty: ${formatCurrency(460)}`));
  assert.ok(digest.includes('Zaległe wynagrodzenia:'));
  assert.doesNotMatch(digest, /Wyzerowany|Nadpłacony|Już wysłane/);
});

test('the reminder calculates the same balance for legacy records before and after browser defaults are saved', () => {
  const date = '2026-12-01';
  const firm = {
    invoices: [{ id: 'legacy-invoice', issueDate: date, amount: 100 }],
    expenses: [{ date, amount: 20 }],
    payments: [{ date, amount: -10 }],
    walletEntries: [{ date, amount: 40 }],
  };
  const saved = {
    invoices: [{ ...firm.invoices[0], kind: 'own', status: 'issued' }],
    expenses: [{ ...firm.expenses[0], payer: 'my_funds' }],
    balanceEntries: firm.payments,
    walletEntries: [{ ...firm.walletEntries[0], type: 'income' }],
  };
  assert.deepEqual(findSettlementReminders([firm, saved], '2026-12-07').map(({ amountDue }) => amountDue), [100, 100]);
});
