import { normalizePostFrequency } from './post-frequency.mjs';
import { isPostDate, postSlots, scheduledDates } from './post-schedule.mjs';

export const PUBLICATION_FREQUENCIES = [
  { value: 'weekly', label: 'Co tydzień' },
  { value: 'biweekly', label: 'Co dwa tygodnie' },
  { value: 'monthly', label: 'Co miesiąc' },
  { value: 'quarterly', label: 'Co kwartał' },
  { value: 'annual', label: 'Co rok' },
  { value: 'irregular', label: 'Ręcznie' },
];

export function publicationEntries(tab, from, through) {
  const entries = new Map(Array.from(scheduledDates(tab, from, through), (date) => [
    date, { id: date, date, done: false },
  ]));
  for (const entry of tab.entries) {
    if (entry.date && entry.date >= from && entry.date <= through) entries.set(entry.id, entry);
  }
  return [...entries.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export function publicationEntriesForYear(tab, year) {
  return [
    ...publicationEntries(tab, `${year}-01-01`, `${year}-12-31`),
    ...tab.entries.filter((entry) => !entry.date && entry.year === year),
  ];
}

export function hasOverduePublications(tabs, today) {
  return tabs.some((tab) => {
    const from = tab.entries.reduce((earliest, { date }) =>
      isPostDate(date) && date < earliest ? date : earliest,
      isPostDate(tab.startDate) && tab.startDate < today ? tab.startDate : today);
    return from < today && publicationEntries(tab, from, today)
      .some(({ date, done }) => isPostDate(date) && date < today && !done);
  });
}

export function setPublicationDone(tab, id, date, done) {
  const existing = tab.entries.find((entry) => entry.id === id);
  if (!existing && (id !== date || !isPostDate(date) || !publicationEntries(tab, date, date).length)) {
    throw new Error('Ten termin nie należy już do harmonogramu.');
  }
  const entry = { ...(existing || { id, date }), done };
  return { ...tab, entries: [...tab.entries.filter((item) => item.id !== id), entry] };
}

function legacyPostIsDone(post) {
  // The old recurring form also stored empty slots as "published" after clearing the title.
  return post.status === 'published' && (!post.slotDate || Boolean(post.title?.trim()));
}

export function migratePublicationTabs(tabs, posts) {
  return tabs.map(({ id, name, frequency, startDate }) => {
    const cadence = normalizePostFrequency(frequency);
    const tab = { id, name, frequency: cadence, startDate: cadence === 'irregular' ? '' : startDate, entries: [] };
    const tabPosts = posts.filter((post) => post.tabId === id);
    const assigned = new Set();
    const slotIds = new Set();
    const months = new Set(tabPosts.map((post) => post.slotDate || post.publishDate)
      .filter(isPostDate).map((date) => date.slice(0, 7)));

    for (const month of months) {
      // The old interface assigned dated posts to generated publication slots within the same month.
      const [year, monthNumber] = month.split('-').map(Number);
      const endDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
      for (const { date, post } of postSlots(tab, tabPosts, `${month}-01`, `${month}-${endDay}`)) {
        if (!post) continue;
        assigned.add(post.id);
        slotIds.add(date);
        tab.entries.push({ id: date, date, done: legacyPostIsDone(post) });
      }
    }

    for (const post of tabPosts) {
      if (assigned.has(post.id)) continue;
      const date = [post.slotDate, post.publishDate].find(isPostDate) || '';
      const year = Number(post.publicationYear);
      if (!date && (!Number.isInteger(year) || year < 1000 || year > 9999)) continue;
      const usesDateId = date && !slotIds.has(date) && !publicationEntries(tab, date, date).length;
      const entryId = usesDateId ? date : `legacy:${post.id}`;
      slotIds.add(entryId);
      tab.entries.push({ id: entryId, date, ...(date ? {} : { year }), done: legacyPostIsDone(post) });
    }
    return tab;
  });
}
