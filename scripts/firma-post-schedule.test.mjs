import assert from 'node:assert/strict';
import test from 'node:test';
import { overduePostTabs, postSlots, postTodayKey } from '../firma/post-schedule.mjs';
import { hasOverduePublications, migratePublicationTabs, publicationEntriesForYear, setPublicationDone } from '../firma/publication-schedule.mjs';
import { getPostReminderDigest } from './firma-post-reminders.mjs';

const monthly = { id: 'google', name: 'Google', frequency: 'monthly', startDate: '2026-01-31' };
const firm = (tab, posts = []) => ({ id: 'firma', postTabs: [tab], posts });
const publication = (id, publishDate, title, extra = {}) => ({
  id, tabId: 'google', status: 'published', publishDate, title, ...extra,
});

test('a monthly schedule keeps the start day after short months', () => {
  const dates = postSlots(monthly, [], '2026-01-01', '2026-04-30').map(({ date }) => date);
  assert.deepEqual(dates, ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
  assert.equal(postTodayKey(new Date('2026-10-31T23:30:00Z')), '2026-11-01');
});

test('existing titles fill one slot per article and a cleared slot stays empty', () => {
  const weekly = { ...monthly, frequency: 'weekly', startDate: '2026-01-03' };
  const posts = [
    publication('early', '2026-01-08', 'Opublikowano wcześniej'),
    publication('exact', '2026-01-10', 'Na czas'),
    publication('draft', '2026-01-17', 'Szkic', { status: 'scheduled' }),
    publication('cleared', '2026-01-24', '', { slotDate: '2026-01-24' }),
  ];
  const slots = postSlots(weekly, posts, '2026-01-01', '2026-01-31');
  assert.deepEqual(slots.map(({ title }) => title), ['Opublikowano wcześniej', 'Na czas', 'Szkic', '', '']);
  assert.deepEqual(postSlots(weekly, posts, '2026-01-17', '2026-01-31'), slots.slice(2));
  assert.equal(overduePostTabs(firm(weekly, posts), '2026-01-18').length, 0);
});

const checklist = (tab, entries = []) => ({ id: 'firma', publicationTabs: [{ ...tab, entries }] });
const dateEntry = (date, done) => ({ id: date, date, done });

test('company status includes unfinished dates from every tab and year, but ignores today and undated entries', () => {
  const previous = '2025-12-31';
  const today = '2026-01-31';
  const recurring = { ...monthly, startDate: previous, entries: [] };
  const manual = { ...monthly, frequency: 'irregular', entries: [
    { id: 'undated', date: '', year: 2025, done: false },
    dateEntry(today, false),
    dateEntry('2026-02-01', false),
  ] };
  assert.equal(hasOverduePublications([manual, recurring], today), true);

  const completed = setPublicationDone(recurring, previous, previous, true);
  assert.equal(hasOverduePublications([manual, completed], today), false);
  assert.equal(hasOverduePublications([manual, completed], '2026-02-01'), true);

  const oldManual = { ...manual, entries: [dateEntry('2025-01-01', false)] };
  assert.equal(hasOverduePublications([oldManual, completed], today), true);
  assert.equal(hasOverduePublications([], today), false);
});

test('unchecked dates trigger at 14 and 7 days, once per stage, with catch-up', () => {
  const client = checklist({ ...monthly, startDate: '2026-11-23' });
  const scan = (today) => getPostReminderDigest([client], today).reminders;
  assert.equal(scan('2026-11-08').length, 0);
  assert.equal(scan('2026-11-09')[0].days, 14);
  client.postReminderKeys = [scan('2026-11-10')[0].reminderKey];
  assert.equal(scan('2026-11-11').length, 0);
  assert.equal(scan('2026-11-16')[0].days, 7);
  client.publicationTabs[0].entries.push(dateEntry('2026-11-23', true));
  assert.equal(scan('2026-11-16').length, 0);
});

test('Monday summary gives the next empty slot for every firm, and excludes overdue schedules', () => {
  const client = checklist({ ...monthly, startDate: '2026-11-23' }, [dateEntry('2026-11-23', true)]);
  const other = { ...checklist({ ...monthly, frequency: 'irregular' }), id: 'inna' };
  const scan = (today) => getPostReminderDigest([client, other], today);
  const today = '2026-11-09';
  const { allClear } = scan(today);
  assert.deepEqual(allClear.statuses.map(({ next }) => next?.date), ['2026-12-23', undefined]);
  assert.equal(scan('2026-11-10').allClear, null);
  client.postReminderKeys = [allClear.reminderKey];
  assert.equal(scan(today).allClear, null);
  client.publicationTabs[0].entries = [];
  assert.equal(scan('2026-11-30').allClear, null);
  assert.equal(scan('2026-11-30').reminders[0].days, -7);
});

test('manual unchecked dates use the same reminder windows', () => {
  const tab = { ...monthly, frequency: 'irregular', startDate: '2026-12-01' };
  const dateOnly = (id, done) => ({ id, date: '2026-11-23', done });
  const client = checklist(tab, [dateOnly('one', false), dateOnly('two', false), dateOnly('filled', true)]);
  const scan = (today) => getPostReminderDigest([client], today);
  assert.equal(scan('2026-11-02').allClear.statuses[0].next.date, '2026-11-23');
  const first = scan('2026-11-09');
  assert.equal(first.allClear, null);
  assert.deepEqual(first.reminders.map(({ days }) => days), [14, 14]);
  assert.notEqual(first.reminders[0].reminderKey, first.reminders[1].reminderKey);
  client.postReminderKeys = first.reminders.map(({ reminderKey }) => reminderKey);
  assert.equal(scan('2026-11-10').reminders.length, 0);
  assert.deepEqual(scan('2026-11-16').reminders.map(({ days }) => days), [7, 7]);
  assert.equal(scan('2026-11-24').reminders.length, 2);
  client.publicationTabs[0].entries[0].done = true;
  client.publicationTabs[0].entries.splice(1, 1);
  assert.equal(scan('2026-11-16').reminders.length, 0);
});

test('quarterly and annual checklists keep the original anchor and clamp short months', () => {
  const quarterly = { ...monthly, startDate: '2025-08-31', frequency: 'quarterly', entries: [] };
  assert.deepEqual(publicationEntriesForYear(quarterly, 2026).map(({ date }) => date), [
    '2026-02-28', '2026-05-31', '2026-08-31', '2026-11-30',
  ]);
  const annual = { ...monthly, startDate: '2024-02-29', frequency: 'annual', entries: [] };
  assert.equal(publicationEntriesForYear(annual, 2025)[0].date, '2025-02-28');
  assert.equal(publicationEntriesForYear(annual, 2028)[0].date, '2028-02-29');
  const changed = setPublicationDone(annual, '2025-02-28', '2025-02-28', true);
  assert.equal(publicationEntriesForYear(changed, 2025)[0].done, true);
  assert.equal(publicationEntriesForYear(setPublicationDone(changed, '2025-02-28', '2025-02-28', false), 2025)[0].done, false);
});

test('migration preserves completed slots, drafts, cleared slots and undated historical entries', () => {
  const weekly = { ...monthly, frequency: 'weekly', startDate: '2026-01-03' };
  const posts = [
    publication('done', '2026-01-08', 'Gotowe', { slotDate: '2026-01-10' }),
    publication('draft', '2026-01-17', 'Szkic', { status: 'scheduled' }),
    publication('cleared', '2026-01-31', '', { slotDate: '2026-01-31' }),
    publication('undated', '', 'Gotowe', { publicationYear: '2026' }),
  ];
  const [tab] = migratePublicationTabs([weekly], posts);
  assert.deepEqual(tab.entries.map(({ date, done, year }) => [date, done, year]), [
    ['2026-01-10', true, undefined], ['2026-01-17', false, undefined],
    ['2026-01-31', false, undefined], ['', true, 2026],
  ]);
  const irregular = { ...monthly, frequency: 'irregular' };
  const [manual] = migratePublicationTabs([irregular], [
    publication('same-day-1', '2026-01-05', '', { status: 'scheduled' }),
    publication('same-day-2', '2026-01-05', 'Gotowe'),
  ]);
  assert.deepEqual(publicationEntriesForYear(manual, 2026).map(({ done }) => done), [false, true]);
});
