import assert from 'node:assert/strict';
import test from 'node:test';
import { receivables, planDeposit, correctDeposit, removeDeposit, depositEditContext } from '../firma/receivables.mjs';
import { financeInvoiceGroups, financeSummary } from '../firma/finance-summary.mjs';
import { summarizeOwnInvoices } from '../firma/own-invoices.mjs';
import { compensationPeriodRange, compensationWeekKey, getCompensationPayments, normalizeCompensationSchedule } from '../firma/compensation-reminders.mjs';

test('own invoice totals follow issue dates and calendar quarters and exclude external, cancelled and zero-accounting invoices', () => {
  const invoice = (issueDate, amount, options = {}) => ({ kind: 'own', status: 'issued', issueDate, amount, ...options });
  const invoices = [
    invoice('2026-07-12', 100.15, { status: 'paid', month: '2026-06' }),
    invoice('2026-08-01', 200.20),
    invoice('2026-06-30', 300.30),
    invoice('2025-12-31', 400.40),
    invoice('2026-07-02', 900, { kind: 'external' }),
    invoice('2026-07-03', 800, { status: 'cancelled' }),
    invoice('', 50, { recordedDate: '2026-07-03', skipAccounting: true }),
  ];
  const result = summarizeOwnInvoices([{ invoices: invoices.slice(0, 3) }, { invoices: invoices.slice(3) }], '2026-07-12');
  assert.deepEqual(result.totals, { month: 10015, quarter: 30035, year: 60065, all: 100105 });
  assert.equal(result.entries.length, 5);
  assert.deepEqual(summarizeOwnInvoices([], '2026-01-01').totals, { month: 0, quarter: 0, year: 0, all: 0 });
});

test('invoice overview shows at most three rows and archives the rest under their accounting months', () => {
  const invoice = (day, status = 'paid') => ({
    kind: 'external', issueDate: day, status, paidBy: status === 'paid' ? 'client' : null,
  });
  const pending = invoice('2026-10-01', 'issued');
  const pendingNext = invoice('2026-10-02', 'issued');
  const rows = ['2026-12-01', '2026-12-04', '2026-12-03', '2026-12-02', '2026-11-28'].map((day) => invoice(day));
  rows.push(pending, pendingNext, { ...invoice('2026-11-01'), month: '2026-09' });
  const { recent, months } = financeInvoiceGroups(rows);
  assert.deepEqual(recent, [pendingNext, pending, rows[1]]);
  assert.deepEqual(months, [
    ['2026-12', [rows[2], rows[3], rows[0]]],
    ['2026-11', [rows[4]]],
    ['2026-09', [rows.at(-1)]],
  ]);
  assert.deepEqual(financeInvoiceGroups(rows.slice(0, 2)), { recent: [rows[1], rows[0]], months: [] });
});

test('only manual deposits reduce invoice reimbursement and all-time budget excludes future plans', () => {
  const plan = { frequency: 'annual', amountCents: 50000, overrides: {} };
  const firm = {
    budgetSchedules: { 2025: plan, 2026: plan, 2027: plan },
    invoices: [{ id:'paid', kind:'external', paidBy:'me', issueDate:'2026-12-01', amount:150 }],
    walletEntries: [{ type:'income', date:'2026-12-03', amount:40 }],
  };
  const summary = financeSummary(firm, '2026-12-05');
  assert.equal(summary.refundDue, 110);
  assert.deepEqual(summary.budgetRows[2], ['Łącznie', 100000, 15000]);
  assert.equal(summary.deposits.length, 1);
});

test('finite salary schedules survive normalization and a single month does not truncate earlier recurring terms', () => {
  const compensationSchedule = normalizeCompensationSchedule([
    { startDate:'2026-10-01', frequency:'monthly', amountCents:10000, endDate:'2026-12-31' },
    { startDate:'2026-11-15', frequency:'once', amountCents:5000, endDate:'2026-11-15' },
  ]);
  assert.deepEqual(getCompensationPayments({compensationSchedule}, '2027-01-31').map((p) => p.dueDate),
    ['2026-10-01','2026-11-01','2026-11-15','2026-12-01']);
});

test('salary is due on the first day of each chosen period, including ISO weeks across years', () => {
  function dates(frequency, first, last) {
    const range = compensationPeriodRange(frequency, first, last);
    const firm = { compensationSchedule: [{ ...range, frequency, amountCents: 100 }] };
    return getCompensationPayments(firm, '2030-01-01').map((item) => item.dueDate);
  }
  assert.equal(compensationWeekKey('2027-01-01'), '2026-W53');
  assert.deepEqual(dates('weekly', '2026-W53', '2027-W01'), ['2026-12-28', '2027-01-04']);
  assert.deepEqual(dates('weekly', '2026-W49', '2026-W49'), ['2026-11-30']);
  assert.deepEqual(dates('monthly', '2026-12', '2027-02'), ['2026-12-01', '2027-01-01', '2027-02-01']);
  assert.deepEqual(dates('quarterly', '2026-Q4', '2027-Q1'), ['2026-10-01', '2027-01-01']);
  assert.deepEqual(dates('annual', '2026-04', '2026-04'), ['2026-04-01']);
  assert.deepEqual(compensationPeriodRange('annual', '2026-04'), { startDate: '2026-04-01', endDate: '2027-03-31' });
  assert.deepEqual(compensationPeriodRange('annual', '2026-01'), { startDate: '2026-01-01', endDate: '2026-12-31' });
  assert.equal(compensationPeriodRange('weekly', '2027-W53'), null);
  assert.equal(compensationPeriodRange('quarterly', '2026-Q4', '2026-Q3'), null);
});

test('own invoices are immediately due and deposits only reimburse external invoices paid personally', () => {
  const date = '2026-12-01';
  const base = { issueDate: date, amount: 140.25, kind: 'own', status: 'issued' };
  const firm = {
    invoices: [
      { ...base, id: 'due' }, { ...base, id: 'paid', status: 'paid' }, { ...base, id: 'legacy', paidBy: 'client' },
      { ...base, id: 'skipped', skipAccounting: true }, { ...base, id: 'void', status: 'cancelled' },
      { ...base, id: 'refund', kind: 'external', paidBy: 'me', amount: 90.78 },
      { ...base, id: 'client-expense', kind: 'external', paidBy: 'client' },
    ],
    compensationSchedule: [{ frequency: 'monthly', ...compensationPeriodRange('monthly', '2026-12', '2027-01'), amountCents: 22022 }],
    walletEntries: [{ date, amount: 30.50 }, { date, linkedInvoiceId: 'old-removed-invoice', amount: 500 }],
    balanceEntries: [{ date, amount: -999 }], adBudgetEntries: [{ date, billClient: true, amount: 800 }],
  };
  assert.equal(financeInvoiceGroups(firm.invoices).recent.length, 3);
  const totals = () => financeSummary(firm, date).totals;
  assert.equal(totals().refundDue, 60.28);
  assert.equal(totals().amountDue, 420.75);
  firm.walletEntries.push({ date, amount: 100 });
  assert.equal(totals().amountDue, 360.47);
  firm.invoices[0].status = 'paid';
  assert.equal(totals().amountDue, 220.22);
  firm.compensationPayments = { [date]: { paid: true } };
  assert.equal(totals().amountDue, 0);
});

test('deposits cover only selected items oldest first and the next deposit uses the remaining cents', () => {
  const firm = {
    invoices: [
      { id: 'later', kind: 'own', issueDate: '2026-12-03', paymentMode: 'unpaid', amount: 350 },
      { id: 'older', kind: 'external', issueDate: '2026-12-01', paymentMode: 'unpaid', amount: 650 },
      { id: 'unselected', kind: 'own', issueDate: '2026-11-01', amount: 1.01 },
    ], walletEntries: [],
  };
  const account = () => receivables(firm, '2026-12-05');
  const keys = new Set(['invoice:later', 'invoice:older']);
  const pay = (amountCents, selected, useCredit = false) => {
    const plan = planDeposit(account(), selected, amountCents, useCredit);
    firm.walletEntries.push({ amount: amountCents / 100, allocations: plan.allocations, date: '2026-12-05' });
    return plan;
  };
  const first = pay(90000, keys);
  assert.deepEqual(first.allocations.map((x) => [x.key, x.amountCents]), [['invoice:older', 65000], ['invoice:later', 25000]]);
  assert.equal(first.differenceCents, -10000);
  assert.equal(account().byKey.get('invoice:later').remainingCents, 10000);
  assert.equal(account().amountDueCents, 10101);
  assert.equal(pay(10500, keys).differenceCents, 500);
  assert.equal(account().creditCents, 500);
  assert.equal(account().byKey.get('invoice:unselected').remainingCents, 101);
  assert.equal(pay(0, new Set(['invoice:unselected']), true).allocations[0].amountCents, 101);
  assert.equal(account().creditCents, 399);
  assert.equal(account().outstanding.length, 0);
});

test('budget and payment status are independent of each other and zero accounting retains the invoice value', () => {
  const base = { issueDate: '2026-12-01', amount: 80, kind: 'external' };
  const firm = { invoices: [
    { ...base, id: 'bank', paymentMode: 'client-account' },
    { ...base, id: 'paid', paymentMode: 'paid' },
    { ...base, id: 'unpaid', paymentMode: 'unpaid', subtractFromBudget: false },
    { ...base, id: 'zero', paymentMode: 'unpaid', skipAccounting: true },
  ], compensationSchedule: [{ startDate: '2026-12-01', endDate: '2026-12-31', frequency: 'monthly', amountCents: 5000 }] };
  const summary = financeSummary(firm, '2026-12-05');
  assert.equal(summary.budgetRows[1][2], 16000);
  assert.deepEqual(summary.account.outstanding.map((row) => row.key), ['invoice:unpaid', 'salary:2026-12-01']);
  const plan = planDeposit(summary.account, new Set(['salary:2026-12-01']), 4050);
  firm.walletEntries = [{ amount: 40.50, allocations: plan.allocations }];
  assert.equal(financeSummary(firm, '2026-12-05').totals.amountDue, 89.5);
  assert.equal(firm.invoices[3].amount, 80);
});

test('marking a partly covered invoice paid preserves the deposit already applied to it', () => {
  const invoice = { id: 'existing', issueDate: '2026-12-01', paymentMode: 'unpaid', amount: 100 };
  const firm = { invoices: [invoice], walletEntries: [{ amount: 40, allocations: [{ key: 'invoice:existing', amountCents: 4000 }] }] };
  assert.equal(receivables(firm).amountDueCents, 6000);
  invoice.paymentMode = 'paid';
  assert.equal(receivables(firm).creditCents, 0);
  assert.equal(receivables(firm).outstanding.length, 0);
  invoice.skipAccounting = true;
  assert.equal(receivables(firm).creditCents, 4000);
});

test('credit retains its deposit of origin through partial use, reload and historical payments', () => {
  const firm = {
    invoices: [{ id: 'a', amount: 80, issueDate: '2026-12-01' }],
    compensationSchedule: [{ startDate: '2026-12-02', endDate: '2026-12-31', frequency: 'monthly', amountCents: 5000 }],
    walletEntries: [
      { id: 'first', date: '2026-11-20', amount: 42, allocations: [] },
      { id: 'second', date: '2026-11-21', amount: 73, allocations: [] },
    ],
  };
  const date = '2026-12-05';
  const account = receivables(firm, date);
  assert.deepEqual(account.outstanding.map((item) => item.key), ['invoice:a', 'salary:2026-12-02']);
  const keys = new Set(['invoice:a']);
  assert.deepEqual(planDeposit(account, keys, 1000, false).creditUses, []);
  const plan = planDeposit(account, keys, 1000, true);
  assert.deepEqual(plan.creditUses, [{ sourceId: 'first', amountCents: 4200 }, { sourceId: 'second', amountCents: 2800 }]);
  firm.walletEntries.push({ id: 'third', date, amount: 10, allocations: plan.allocations, creditUses: plan.creditUses });
  for (const hasSavedSources of [true, false]) {
    const stored = JSON.parse(JSON.stringify(firm));
    const payment = stored.walletEntries.at(-1);
    if (!hasSavedSources) delete payment.creditUses;
    const replay = receivables(stored, date);
    assert.deepEqual(replay.depositDetails.get(payment).usedSources.map((s) => [s.sourceId, s.usedCents]),
      [['first', 4200], ['second', 2800]]);
    assert.deepEqual(replay.creditSources.map((s) => [s.sourceId, s.createdCents, s.remainingCents]), [['second', 7300, 4500]]);
    assert.equal(replay.amountDueCents, 500);
  }
});

test('correcting an older deposit reapplies later selections and moves credit to the correct source', () => {
  const date = '2026-12-05';
  const invoices = ['a', 'b', 'c'].map((id, i) => ({ id, amount: 100, issueDate: '2026-12-0' + (i + 1) }));
  const firm = { invoices, walletEntries: [] };
  function add(id, day, amount, selectedKeys, useCredit = false) {
    const plan = planDeposit(receivables(firm, day), new Set(selectedKeys), amount * 100, useCredit);
    firm.walletEntries.push({ id, date: day, amount, selectedKeys, useCredit, allocations: plan.allocations, creditUses: plan.creditUses });
  }
  add('first', '2026-12-03', 160, ['invoice:a']);
  add('second', '2026-12-04', 45, []);
  add('third', date, 5, ['invoice:c'], true);
  const original = structuredClone(firm);
  const first = firm.walletEntries[0];
  const edit = depositEditContext(firm, first);
  assert.equal(edit.account.creditCents, 0);
  assert.deepEqual(edit.selectedKeys, ['invoice:a']);
  const selectedKeys = ['invoice:b'];
  const plan = planDeposit(edit.account, new Set(selectedKeys), 12000);
  const changes = { amount: 120, allocations: plan.allocations, creditUses: plan.creditUses, selectedKeys, useCredit: false };
  const revised = correctDeposit(firm, first, changes, date);
  assert.deepEqual(firm, original);
  assert.deepEqual(revised.map((e) => [e.id, e.date]), original.walletEntries.map((e) => [e.id, e.date]));
  assert.deepEqual(revised[2].creditUses, [{ sourceId: 'first', amountCents: 2000 }, { sourceId: 'second', amountCents: 4500 }]);
  assert.equal(revised[2].allocations[0].amountCents, 7000);
  firm.walletEntries = JSON.parse(JSON.stringify(revised));
  const result = receivables(firm, date);
  assert.deepEqual(result.outstanding.map((i) => [i.key, i.remainingCents]), [['invoice:a', 10000], ['invoice:c', 3000]]);
  assert.equal(result.amountDueCents, 13000);
  assert.equal(result.creditCents, 0);
  const laterEdit = depositEditContext(firm, firm.walletEntries[2]);
  assert.deepEqual(laterEdit.account.creditSources.map((s) => [s.sourceId, s.remainingCents]), [['first', 2000], ['second', 4500]]);
  assert.deepEqual(laterEdit.selectedKeys, ['invoice:c']);
  const noItems = correctDeposit(firm, firm.walletEntries[2], {
    amount: 5, allocations: [], creditUses: [], selectedKeys: [], useCredit: false,
  }, date);
  const again = receivables({ ...firm, walletEntries: noItems }, date);
  assert.deepEqual(again.creditSources.map((s) => [s.sourceId, s.remainingCents]), [['first', 2000], ['second', 4500], ['third', 500]]);
  assert.equal(again.byKey.get('invoice:c').remainingCents, 10000);
});

test('legacy deposit editor restores inferred items and a correction converts only the selected legacy deposit', () => {
  const date = '2026-12-05';
  const firm = { invoices: [{ id: 'vendor', kind: 'external', paidBy: 'me', amount: 60, issueDate: date }],
    walletEntries: [{ id: 'old', amount: 50, date }, { id: 'later', amount: 5, date }] };
  const old = firm.walletEntries[0];
  const edit = depositEditContext(firm, old);
  assert.deepEqual(edit.selectedKeys, ['invoice:vendor']);
  assert.equal(edit.account.byKey.get('invoice:vendor').remainingCents, 6000);
  const plan = planDeposit(edit.account, new Set(edit.selectedKeys), 1000);
  firm.walletEntries = correctDeposit(firm, old, { amount: 10, selectedKeys: edit.selectedKeys, allocations: plan.allocations, useCredit: false }, date);
  assert.equal(firm.walletEntries[1].allocations, undefined);
  assert.equal(receivables(firm, date).amountDueCents, 4500);
});

test('deleting one duplicate preserves the other and replays downstream partial payments and credit sources', () => {
  const date = '2026-12-05';
  const invoices = ['a', 'b', 'c'].map((id) => ({ id, amount: 100, issueDate: date }));
  const unrelated = { type: 'expense', amount: 75, date };
  const firm = { invoices, walletEntries: [unrelated] };
  function add(id, amount, selectedKeys, useCredit = false) {
    const { allocations, creditUses } = planDeposit(receivables(firm, date), new Set(selectedKeys), amount * 100, useCredit);
    const entry = { id, amount, date, selectedKeys, useCredit, allocations, creditUses };
    firm.walletEntries.push(entry);
    return entry;
  }
  add('genuine', 130, ['invoice:a']);
  const duplicate = add('duplicate', 130, ['invoice:a']);
  add('partial', 20, ['invoice:b'], true);
  add('advance', 10, []);
  assert.equal(receivables(firm, date).amountDueCents, 1000);

  const snapshot = structuredClone(firm);
  const remaining = removeDeposit(firm, duplicate, date);
  assert.deepEqual(firm, snapshot);
  assert.deepEqual(remaining.map((e) => e.id), [undefined, 'genuine', 'partial', 'advance']);
  assert.deepEqual(remaining[2].creditUses, [{ sourceId: 'genuine', amountCents: 3000 }]);
  assert.equal(remaining[2].allocations[0].amountCents, 5000);
  firm.walletEntries = JSON.parse(JSON.stringify(remaining));
  const result = financeSummary(firm, date);
  assert.equal(result.totals.amountDue, 140);
  assert.equal(result.account.byKey.get('invoice:b').remainingCents, 5000);
  assert.deepEqual(result.account.creditSources.map((s) => [s.sourceId, s.remainingCents]), [['advance', 1000]]);
  assert.throws(() => removeDeposit(firm, duplicate, date), /Nie znaleziono wpłaty/);
  assert.throws(() => removeDeposit(firm, firm.walletEntries[0], date), /Nie znaleziono wpłaty/);
});

test('removing a credit-only settlement restores the original deposit as available credit', () => {
  const date = '2026-12-05';
  const source = { id: 'source', date, amount: 80, allocations: [] };
  const settlement = { id: 'settled', date, amount: 0, allocations: [{ key: 'invoice:fv', amountCents: 6000 }],
    creditUses: [{ sourceId: 'source', amountCents: 6000 }] };
  const firm = { invoices: [{ id: 'fv', amount: 60, issueDate: date }], walletEntries: [source, settlement] };
  firm.walletEntries = removeDeposit(firm, settlement, date);
  const result = receivables(firm, date);
  assert.equal(result.byKey.get('invoice:fv').remainingCents, 6000);
  assert.deepEqual(result.creditSources.map((s) => [s.sourceId, s.remainingCents]), [['source', 8000]]);
  firm.walletEntries = removeDeposit(firm, source, date);
  assert.equal(receivables(firm, date).amountDueCents, 6000);
});
