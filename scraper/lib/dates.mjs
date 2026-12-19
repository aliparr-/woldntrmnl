// Date helpers. Every date in this project is a London calendar date
// written as 'YYYY-MM-DD', and every time is 24-hour 'HH:MM' London time.

const TZ = 'Europe/London';

const MONTHS = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11,
  dec: 12, december: 12,
};

const pad = (n) => String(n).padStart(2, '0');

export const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;

const londonParts = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** London date and time of an instant (Date, epoch ms, or ISO string with an offset). */
export function londonDateTime(instant) {
  const d = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(d.getTime())) return null;
  const p = Object.fromEntries(londonParts.formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

export function today() {
  return londonDateTime(new Date()).date;
}

/** Add whole days to a 'YYYY-MM-DD' date. */
export function addDays(date, days) {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** Add calendar months, clamping to the last day of the target month. */
export function addMonths(date, months) {
  const [y, m, d] = date.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return ymd(first.getUTCFullYear(), first.getUTCMonth() + 1, Math.min(d, lastDay));
}

export function daysBetween(a, b) {
  const t = (s) => Date.UTC(...s.split('-').map((n, i) => (i === 1 ? Number(n) - 1 : Number(n))));
  return Math.round((t(b) - t(a)) / 86_400_000);
}

/**
 * Read an ISO-ish string. A string with a time and an offset (or Z) is an
 * instant and is converted to London time; a bare local string is taken as
 * already being London wall-clock time.
 */
export function parseIso(value) {
  if (!value) return null;
  const s = String(value).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (!m) return null;
  const hasOffset = /[T ]\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/.test(s);
  if (hasOffset) return londonDateTime(s);
  const out = { date: `${m[1]}-${m[2]}-${m[3]}` };
  if (m[4]) out.time = `${m[4]}:${m[5]}`;
  return out;
}

/**
 * Read a human date such as 'Sat 14 Mar 2027', '14th March', 'March 14, 2027'
 * or '14/03/2027'. When the year is missing, the nearest future occurrence
 * (relative to `ref`, default today) is assumed.
 */
export function parseHumanDate(text, ref = today()) {
  if (!text) return null;
  const s = String(text).replace(/\s+/g, ' ').trim().toLowerCase();

  let m = s.match(/\b(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b/);
  if (m) return ymd(+m[3], +m[2], +m[1]);

  let day, month, year;
  m = s.match(/\b(\d{1,2})(?:st|nd|rd|th)?(?: of)? ([a-z]{3,9})\.?,?(?: (\d{4}))?\b/);
  if (m && MONTHS[m[2]]) {
    day = +m[1]; month = MONTHS[m[2]]; year = m[3] ? +m[3] : null;
  } else {
    m = s.match(/\b([a-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?,?(?: (\d{4}))?\b/);
    if (m && MONTHS[m[1]]) {
      month = MONTHS[m[1]]; day = +m[2]; year = m[3] ? +m[3] : null;
    }
  }
  if (!day || !month) return null;
  if (year) return ymd(year, month, day);

  // No year: pick the first occurrence that is not well in the past.
  const refYear = +ref.slice(0, 4);
  const candidate = ymd(refYear, month, day);
  return daysBetween(ref, candidate) < -60 ? ymd(refYear + 1, month, day) : candidate;
}

/** Read a clock time such as '7pm', '7.30pm', '19:30' or 'Doors 6:30 PM'. */
export function parseTime(text) {
  if (!text) return null;
  const s = String(text).toLowerCase();
  let m = s.match(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/);
  if (m) {
    let h = +m[1] % 12;
    if (m[3] === 'pm') h += 12;
    return `${pad(h)}:${m[2] ?? '00'}`;
  }
  m = s.match(/\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/);
  if (m) return `${pad(+m[1])}:${m[2]}`;
  return null;
}
