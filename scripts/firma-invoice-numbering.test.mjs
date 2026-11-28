import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canReleaseInvoiceNumber,
  getInvoiceNumberingState,
  nextInvoiceNumber,
  releaseInvoiceNumber,
} from '../firma/invoice-numbering.mjs';

const date = '2026-11-28';
const invoice = (number, extra = {}) => ({
  id: number, kind: 'own', number, status: 'issued', issueDate: date, ...extra,
});
const stateWith = (...invoices) => ({
  firms: invoices.map((item, i) => ({ id: `client-${i}`, invoices: [item] })),
  invoiceCounters: {}, invoiceCounterDates: {},
});
function removeInvoice(state, target) {
  const released = releaseInvoiceNumber(state, target);
  for (const firm of state.firms) firm.invoices = firm.invoices.filter((item) => item !== target);
  return released;
}

test('an existing third invoice prevents duplicates even with a stale or missing counter', () => {
  for (const number of ['3/2026', '3/i-JANICKI/2026']) {
    for (const counter of [undefined, 0, 2, '2', 'invalid']) {
      const state = stateWith(invoice(number));
      state.invoiceCounters[2026] = counter;
      const before = structuredClone(state);
      assert.equal(nextInvoiceNumber(state, date), '4/i-JANICKI/2026');
      assert.deepEqual(state, before, 'preview must not reserve a number');
      assert.equal(nextInvoiceNumber(state, date, true), '4/i-JANICKI/2026');
      assert.equal(state.invoiceCounters[2026], 4);
      assert.equal(nextInvoiceNumber(state, date), '5/i-JANICKI/2026');
    }
  }
});

test('deleting the fourth invoice frees exactly four while three remains with another client', () => {
  const third = invoice('3/i-JANICKI/2026', { issueDate: '2026-11-27' });
  const fourth = invoice('4/i-JANICKI/2026');
  const state = stateWith(third, fourth);
  state.invoiceCounters[2026] = 4;
  state.invoiceCounterDates[2026] = date;
  assert.equal(removeInvoice(state, fourth), true);
  assert.equal(state.invoiceCounters[2026], 3);
  assert.equal(state.invoiceCounterDates[2026], third.issueDate);
  assert.equal(nextInvoiceNumber(state, date), '4/i-JANICKI/2026');
});

test('deletion repairs a stale counter instead of decrementing it below existing invoices', () => {
  const fourth = invoice('4/2026');
  const state = stateWith(invoice('3/2026'), fourth);
  state.invoiceCounters[2026] = 3;
  assert.equal(removeInvoice(state, fourth), true);
  assert.equal(nextInvoiceNumber(state, date), '4/i-JANICKI/2026');
});

test('an older number cannot be released when another client has a higher number on the same date', () => {
  const third = invoice('3/2026');
  const state = stateWith(third, invoice('10/i-JANICKI/2026'));
  state.invoiceCounters[2026] = 10;
  assert.equal(canReleaseInvoiceNumber(state, third), false);
  assert.equal(removeInvoice(state, third), false);
  assert.equal(nextInvoiceNumber(state, date), '11/i-JANICKI/2026');
});

test('a reserved higher number survives deletion and gaps are not collapsed', () => {
  const fourth = invoice('4/2026');
  const state = stateWith(invoice('1/2026'), fourth);
  state.invoiceCounters[2026] = 5;
  assert.equal(removeInvoice(state, fourth), false);
  assert.equal(nextInvoiceNumber(state, date), '6/i-JANICKI/2026');

  const fifth = invoice('5/2026');
  state.firms[0].invoices.push(fifth);
  assert.equal(removeInvoice(state, fifth), true);
  assert.equal(nextInvoiceNumber(state, date), '5/i-JANICKI/2026');
});

test('cancelled documents and existing duplicate numbers remain reserved', () => {
  const third = invoice('3/2026');
  const cancelled = invoice('4/2026', { status: 'cancelled' });
  const state = stateWith(third, cancelled);
  assert.equal(nextInvoiceNumber(state, date), '5/i-JANICKI/2026');
  assert.equal(canReleaseInvoiceNumber(state, third), false);
  assert.equal(canReleaseInvoiceNumber(state, cancelled), false);

  const duplicate = invoice('4/i-JANICKI/2026');
  state.firms[0].invoices.push(duplicate);
  assert.equal(canReleaseInvoiceNumber(state, duplicate), false);
});

test('deleting without release preserves the reserved number even with a stale counter', () => {
  const cancelled = invoice('4/2026', { status: 'cancelled' });
  const state = stateWith(invoice('3/2026'), cancelled);
  state.invoiceCounters[2026] = 2;
  assert.equal(removeInvoice(state, cancelled), false);
  assert.equal(nextInvoiceNumber(state, date), '5/i-JANICKI/2026');
});

test('external invoices, other years and unsupported formats do not advance this series', () => {
  const state = stateWith(
    invoice('99/i-JANICKI/2026', { kind: 'external' }),
    invoice('80/i-JANICKI/2025'),
    invoice('70/OTHER/2026'),
    invoice('bad/2026'),
    invoice('0/2026'),
  );
  assert.equal(nextInvoiceNumber(state, date), '1/i-JANICKI/2026');
  assert.equal(canReleaseInvoiceNumber(state, state.firms[0].invoices[0]), false);
});

test('releasing the first invoice clears its counter and date without affecting another year', () => {
  const first = invoice('1/2026');
  const state = stateWith(first);
  state.invoiceCounters = { 2025: 12, 2026: 1 };
  state.invoiceCounterDates = { 2025: '2025-12-31', 2026: date };
  assert.equal(removeInvoice(state, first), true);
  assert.deepEqual(state.invoiceCounters, { 2025: 12 });
  assert.deepEqual(state.invoiceCounterDates, { 2025: '2025-12-31' });
  assert.equal(nextInvoiceNumber(state, date), '1/i-JANICKI/2026');
});

test('existing invoices restore the date guard when the saved date is missing', () => {
  const state = stateWith(invoice('3/2026'));
  const before = structuredClone(state);
  assert.equal(nextInvoiceNumber(state, '2026-11-27', true), null);
  assert.deepEqual(state, before);
  assert.deepEqual(getInvoiceNumberingState(state, '2026'), { counter: 3, lastDate: date });
  assert.equal(nextInvoiceNumber(state, date), '4/i-JANICKI/2026');
});
