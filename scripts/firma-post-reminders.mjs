import { publicationEntries } from '../firma/publication-schedule.mjs';
import { isPostDate, postDaysBetween } from '../firma/post-schedule.mjs';

function getOpenSlots(tab, today) {
  let first = today;
  let last = today;
  for (const date of [tab.startDate, ...tab.entries.map(({ date }) => date)].filter(isPostDate)) {
    if (date < first) first = date;
    if (date > last) last = date;
  }
  const horizon = new Date(Date.parse(last) + 366 * 86400000);
  const through = horizon.getUTCFullYear() > 9999 ? '9999-12-31' : horizon.toISOString().slice(0, 10);
  return publicationEntries(tab, first, through).filter((entry) => !entry.done);
}

function scanFirm(firm, today) {
  const sent = new Set(firm.postReminderKeys || []);
  const reminders = [];
  let next = null;
  let needsAttention = false;

  for (const tab of firm.publicationTabs || []) {
    for (const slot of getOpenSlots(tab, today)) {
      const days = postDaysBetween(today, slot.date);
      if (days >= 0 && (!next || slot.date < next.date)) next = { date: slot.date, tab };
      if (days > 14) continue;
      needsAttention = true;
      const stage = days < 0 ? 'overdue' : days <= 7 ? '7' : '14';
      const reminderKey = `post-slot:${tab.id}:${slot.id}:${stage}`;
      if (!sent.has(reminderKey)) reminders.push({ firm, tab, date: slot.date, days, reminderKey });
    }
  }
  return { firm, next, needsAttention, reminders };
}

export function getPostReminderDigest(firms, today) {
  const statuses = firms.map((firm) => scanFirm(firm, today));
  const reminders = statuses.flatMap((status) => status.reminders)
    .sort((a, b) => a.date.localeCompare(b.date));
  const reminderKey = `post-all-clear:${today}`;
  const monday = new Date(today).getUTCDay() === 1;
  const allClear = monday && firms.length > 0
    && statuses.every(({ firm, needsAttention }) => !needsAttention && !firm.postReminderKeys?.includes(reminderKey))
    ? { statuses, firm: firms[0], reminderKey }
    : null;
  return { reminders, allClear };
}
