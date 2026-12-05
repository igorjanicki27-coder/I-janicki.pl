import assert from 'node:assert/strict';
import test from 'node:test';
import { buildFirmOperations, depositOperationDetails, filterFirmOperations, invoiceOperationDetails } from '../firma/operations.mjs';
import { receivables } from '../firma/receivables.mjs';

const today = '2026-12-05';

test('invoice search finds each partial payment with companion invoices and the source of credit', () => {
  const deposit = { id: 'first', date: '2026-12-02', amount: 70, allocations: [
    { key: 'invoice:work', label: 'FV/18/26 · Łódź', amountCents: 5000 },
    { key: 'invoice:ad', label: 'FV/19/26 · Reklamy', amountCents: 2000 },
  ] };
  const firm = {
    invoices: [
      { id: 'work', number: 'FV/18/26', title: 'Łódź', amount: 100, issueDate: '2026-12-01' },
      { id: 'ad', number: 'FV/19/26', title: 'Reklamy', amount: 20, issueDate: '2026-12-01' },
    ],
    walletEntries: [
      { id: 'credit', date: '2026-12-01', amount: 30, allocations: [] },
      deposit,
      { id: 'last', date: '2026-12-04', amount: 20, allocations: [
        { key: 'invoice:work', label: 'FV/18/26 · Łódź', amountCents: 5000 },
      ], creditUses: [{ sourceId: 'credit', amountCents: 3000 }] },
    ],
    history: [{ area: 'wallet', action: 'create', at: '2026-12-02T10:00:00Z' }],
  };
  firm.history[0].meta = { deposit: depositOperationDetails(deposit, receivables(firm, today).depositDetails.get(deposit)) };
  const operations = buildFirmOperations(firm, today);
  const payments = filterFirmOperations(operations, 'fv/18/26 lodz').filter((row) => row.area === 'wallet');
  assert.deepEqual(payments.map((entry) => entry.at), ['2026-12-04', '2026-12-02']);
  assert.deepEqual(payments[0].sections.find((section) => section.title === 'Wykorzystana nadpłata').lines,
    [['Wpłata 30,00 zł z 01.12.2026', '30,00 zł']]);
  assert.match(payments[1].sections.find((section) => section.title === 'Pozycje opłacone razem').lines[1][0], /FV\/19\/26/);
  assert.deepEqual(filterFirmOperations(operations, 'FV/18/26').find(({ area }) => area === 'invoice')
    .sections[0].lines.find(([label]) => label === 'Aktualny stan płatności'), ['Aktualny stan płatności', 'Opłacona']);
  assert.equal(filterFirmOperations(operations, 'FV/18/26 02.12.2026').length, 1);
});

test('older operations and corrected or removed payments can be searched under their recorded invoice numbers', () => {
  const invoice = { id: 'work', number: 'FV/18/26', amount: 100, issueDate: '2026-12-01' };
  const before = { id: 'removed', date: '2026-12-03', amount: 50, allocations: [
    { key: 'invoice:work', label: 'FV/18/26', amountCents: 5000 },
  ] };
  const replacement = { ...invoice, number: 'FV/20/26' };
  const firm = {
    invoices: [replacement],
    walletEntries: [],
    history: [
      { area: 'invoice', action: 'edit', at: today, title: 'Zmieniono numer', meta: {
        invoice: invoiceOperationDetails(replacement), previousInvoice: invoiceOperationDetails(invoice),
      } },
      { area: 'wallet', action: 'delete', at: today, title: 'Usunięto wpłatę', meta: { previousDeposit: before } },
      { area: 'wallet', action: 'edit', at: today, title: 'Skorygowano wpłatę', meta: { pozycje: 'ZZ/01 · 12 zł' } },
    ],
  };
  const operations = buildFirmOperations(firm, today);
  assert.equal(filterFirmOperations(operations, 'FV/18/26').length, 2);
  assert.equal(filterFirmOperations(operations, 'FV/20/26').length, 2);
  assert.equal(filterFirmOperations(operations, 'zz/01').length, 1);
  assert.deepEqual(filterFirmOperations(operations, 'brak wyniku'), []);
});
