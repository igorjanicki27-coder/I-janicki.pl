const FREQUENCIES = {
  once: { months: 1 },
  weekly: { days: 7 },
  biweekly: { days: 14 },
  monthly: { months: 1 },
  quarterly: { months: 3 },
  semiannual: { months: 6 },
  annual: { months: 12 },
};

export const COMPENSATION_FREQUENCY_OPTIONS = [
  { value: 'once', label: 'Pojedynczy miesiąc' },
  { value: 'weekly', label: 'Co tydzień' },
  { value: 'biweekly', label: 'Co 2 tygodnie' },
  { value: 'monthly', label: 'Co miesiąc' },
  { value: 'quarterly', label: 'Co kwartał' },
  { value: 'semiannual', label: 'Co pół roku' },
  { value: 'annual', label: 'Co rok' },
];

function parseDateKey(value) {
  const key = String(value || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const date = new Date(`${key}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== key ? null : date;
}

function dateKey(date) {
  return date.toISOString().slice(0, 10);
}

function addMonthsFromStart(startDate, monthsToAdd) {
  const start = parseDateKey(startDate);
  if (!start) return '';
  const targetMonth = start.getUTCMonth() + Number(monthsToAdd || 0);
  const targetYear = start.getUTCFullYear() + Math.floor(targetMonth / 12);
  const normalizedMonth = ((targetMonth % 12) + 12) % 12;
  if (targetYear > 9999) return '';
  const endOfMonth = new Date(start);
  endOfMonth.setUTCFullYear(targetYear, normalizedMonth + 1, 0);
  start.setUTCFullYear(targetYear, normalizedMonth, Math.min(start.getUTCDate(), endOfMonth.getUTCDate()));
  return dateKey(start);
}

function addDaysFromStart(startDate, daysToAdd) {
  const start = parseDateKey(startDate);
  if (!start) return '';
  start.setUTCDate(start.getUTCDate() + Number(daysToAdd || 0));
  return start.getUTCFullYear() <= 9999 ? dateKey(start) : '';
}

export function warsawDateKey(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Warsaw',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

// ISO weeks start on Monday. The week containing 4 January belongs to the new year.
export function compensationWeekKey(day) {
  const thursday = parseDateKey(day);
  if (!thursday) return '';
  thursday.setUTCDate(thursday.getUTCDate() + 3 - (thursday.getUTCDay() + 6) % 7);
  const year = thursday.getUTCFullYear();
  const week = Math.floor((thursday - Date.UTC(year, 0, 1)) / (7 * 86400000)) + 1;
  return `${year}-W${String(week).padStart(2, '0')}`;
}

function periodStart(frequency, key) {
  if (!/^[1-9]\d{3}/.test(key) || Number(key.slice(0, 4)) > 9998) return '';
  if (frequency === 'weekly' && /^\d{4}-W\d{2}$/.test(key)) {
    const january4 = parseDateKey(key.slice(0, 4) + '-01-04');
    const monday = addDaysFromStart(dateKey(january4), (Number(key.slice(6)) - 1) * 7 - (january4.getUTCDay() + 6) % 7);
    return compensationWeekKey(monday) === key ? monday : '';
  }
  if (frequency === 'quarterly' && /^\d{4}-Q[1-4]$/.test(key)) {
    return key.slice(0, 4) + '-' + String(Number(key.slice(6)) * 3 - 2).padStart(2, '0') + '-01';
  }
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(key) && ['monthly', 'annual'].includes(frequency) ? key + '-01' : '';
}

export function compensationPeriodRange(frequency, first, last = first) {
  const startDate = periodStart(frequency, first);
  const lastStart = periodStart(frequency, last);
  if (!startDate || !lastStart || lastStart < startDate || (frequency === 'annual' && first !== last)) return null;
  const next = recurrenceDate(lastStart, frequency, 1);
  return { startDate, endDate: addDaysFromStart(next, -1) };
}

export function compensationFrequencyLabel(value) {
  return COMPENSATION_FREQUENCY_OPTIONS.find((option) => option.value === value)?.label || 'Co miesiąc';
}

export function normalizeCompensationReminder(value) {
  const frequency = Object.hasOwn(FREQUENCIES, value?.frequency) ? value.frequency : 'monthly';
  return {
    enabled: value?.enabled === true,
    frequency,
    startDate: parseDateKey(value?.startDate) ? String(value.startDate).slice(0, 10) : '',
  };
}

export function compensationAmountCents(value) {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(String(value ?? '').trim());
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? cents : null;
}

function isAmount(cents) {
  return Number.isSafeInteger(cents) && cents >= 0;
}

function recurrenceIndex(anchorDate, date, frequency) {
  const anchor = parseDateKey(anchorDate);
  const start = parseDateKey(date);
  const recurrence = FREQUENCIES[frequency];
  if (recurrence.days) return Math.floor((start - anchor) / (86400000 * recurrence.days));
  const months = (start.getUTCFullYear() - anchor.getUTCFullYear()) * 12 + start.getUTCMonth() - anchor.getUTCMonth();
  return Math.floor(months / recurrence.months);
}

function recurrenceDate(anchorDate, frequency, index) {
  const recurrence = FREQUENCIES[frequency];
  return recurrence.days
    ? addDaysFromStart(anchorDate, index * recurrence.days)
    : addMonthsFromStart(anchorDate, index * recurrence.months);
}

export function normalizeCompensationSchedule(input) {
  const termsByDate = new Map();
  for (const terms of Array.isArray(input) ? input : []) {
    const start = parseDateKey(terms?.startDate);
    if (!start || !Object.hasOwn(FREQUENCIES, terms.frequency) || !isAmount(terms.amountCents)) continue;
    const startDate = dateKey(start);
    const { frequency, amountCents } = terms;
    const anchor = parseDateKey(terms.anchorDate);
    const anchorDate = anchor ? dateKey(anchor) : startDate;
    const hasAnchor = anchorDate < startDate
      && recurrenceDate(anchorDate, frequency, recurrenceIndex(anchorDate, startDate, frequency)) === startDate;
    const end = parseDateKey(terms.endDate);
    const endDate = end && dateKey(end) >= startDate ? dateKey(end) : null;
    termsByDate.set(startDate, { startDate, frequency, amountCents, ...(endDate ? { endDate } : {}), ...(hasAnchor ? { anchorDate } : {}) });
  }
  return [...termsByDate.values()].sort((a, b) => a.startDate.localeCompare(b.startDate));
}

export function normalizeCompensationPayments(input) {
  return Object.fromEntries(Object.entries(input || {}).flatMap(([date, payment]) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !parseDateKey(date)) return [];
    const amountCents = isAmount(payment?.amountCents) ? payment.amountCents : null;
    const paid = payment?.paid === true;
    const legacyEntryId = typeof payment?.legacyEntryId === 'string' ? payment.legacyEntryId : '';
    return paid || amountCents !== null || legacyEntryId
      ? [[date, { amountCents, paid, ...(legacyEntryId ? { legacyEntryId } : {}) }]]
      : [];
  }));
}

export function earliestCompensationChangeDate(firm, today = warsawDateKey()) {
  const lastEditedDate = Object.keys(normalizeCompensationPayments(firm?.compensationPayments))
    .reduce((latest, date) => date > latest ? date : latest, today);
  return addDaysFromStart(lastEditedDate, 1);
}

export function changeCompensationSchedule(firm, terms) {
  const currentSchedule = normalizeCompensationSchedule(firm?.compensationSchedule);
  const previous = currentSchedule.findLast((phase) => phase.startDate <= terms.startDate);
  const anchorDate = previous?.frequency === terms.frequency ? previous.anchorDate || previous.startDate : undefined;
  return normalizeCompensationSchedule([
    ...currentSchedule.filter((phase) => phase.startDate < terms.startDate),
    { ...terms, anchorDate },
  ]);
}

export function getCompensationPayments(firm, throughDate = warsawDateKey(), upcomingCount = 0) {
  if (!parseDateKey(throughDate)) return [];
  const schedule = normalizeCompensationSchedule(firm?.compensationSchedule);
  const overrides = normalizeCompensationPayments(firm?.compensationPayments);
  const payments = [];

  for (const [phase, terms] of schedule.entries()) {
    // Historical open-ended phases ended when the next historical phase began.
    // New finite schedules can coexist with them without cutting off later payments.
    const nextStartDate = terms.endDate ? null : schedule.slice(phase + 1).find((item) => !item.endDate)?.startDate;
    let future = 0;
    const anchorDate = terms.anchorDate || terms.startDate;
    const firstIndex = recurrenceIndex(anchorDate, terms.startDate, terms.frequency);
    for (let index = firstIndex; ; index += 1) {
      const dueDate = recurrenceDate(anchorDate, terms.frequency, index);
      if (!dueDate || (nextStartDate && dueDate >= nextStartDate) || (terms.endDate && dueDate > terms.endDate)) break;
      if (dueDate > throughDate) {
        if (future >= upcomingCount) break;
        future++;
      }
      const override = overrides[dueDate];
      const amountCents = override?.amountCents ?? terms.amountCents;
      payments.push({
        dueDate,
        period: dueDate.slice(0, 7),
        scheduleStart: terms.startDate,
        frequency: terms.frequency,
        amountCents,
        defaultAmountCents: terms.amountCents,
        paid: override?.paid === true,
        overdue: dueDate < throughDate && !override?.paid && amountCents > 0,
      });
      if (terms.frequency === 'once') break;
    }
  }
  payments.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const firstFuture = payments.findIndex((payment) => payment.dueDate > throughDate);
  return firstFuture < 0 ? payments : payments.slice(0, firstFuture + upcomingCount);
}

// Exact dates take precedence. Match by accounting month only when one entry and one term remain.
export function matchLegacyCompensationEntries(firm, today = warsawDateKey()) {
  const entries = (firm.compensationEntries || []).filter((entry) =>
    entry.id && entry.date <= today && entry.period !== '__out_of_period__'
    && compensationAmountCents(entry.amount) > 0
  );
  const dates = getCompensationPayments(firm, today);
  const matched = {};
  const usedEntries = new Set();
  const entriesByPeriod = new Map();
  const datesByPeriod = new Map();
  for (const entry of entries) {
    const period = entry.period || String(entry.date).slice(0, 7);
    if (!entriesByPeriod.has(period)) entriesByPeriod.set(period, []);
    entriesByPeriod.get(period).push(entry);
  }
  for (const payment of dates) {
    if (!datesByPeriod.has(payment.period)) datesByPeriod.set(payment.period, []);
    datesByPeriod.get(payment.period).push(payment);
  }
  function match(dueDate, entry) {
    matched[dueDate] = { amountCents: compensationAmountCents(entry.amount), paid: true, legacyEntryId: entry.id };
    usedEntries.add(entry.id);
  }
  for (const [period, monthPayments] of datesByPeriod) {
    const monthEntries = entriesByPeriod.get(period);
    if (!monthEntries) continue;
    for (const { dueDate } of monthPayments) {
      const exactEntries = monthEntries.filter((entry) => entry.date === dueDate);
      if (exactEntries.length === 1) match(dueDate, exactEntries[0]);
    }
    const remainingPayments = monthPayments.filter(({ dueDate }) => !matched[dueDate]);
    const remainingEntries = monthEntries.filter((entry) => !usedEntries.has(entry.id));
    if (remainingPayments.length === 1 && remainingEntries.length === 1 && FREQUENCIES[remainingPayments[0].frequency].months) {
      match(remainingPayments[0].dueDate, remainingEntries[0]);
    }
  }
  return matched;
}

export function getCompensationReminderStatus(firm, today = warsawDateKey()) {
  const overdueItems = getCompensationPayments(firm, today).filter((payment) => payment.overdue);
  return {
    overdueItems,
    overdueTotalCents: overdueItems.reduce((sum, payment) => sum + payment.amountCents, 0),
    hasAlert: overdueItems.length > 0,
  };
}
