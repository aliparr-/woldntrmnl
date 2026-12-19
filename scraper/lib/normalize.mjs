// Turns the raw events a source returns into the compact list the display uses:
// drops what should not be shown, merges repeat nights into runs, sorts by date.
//
// Output event (short keys keep the published file small):
//   t  title
//   d  first date, 'YYYY-MM-DD'
//   e  last date, only for a run or exhibition
//   n  number of dates in a run, when the source lists them individually
//   s  1 when every date is sold out

import { daysBetween } from './dates.mjs';

const MAX_TITLE = 90;
const MAX_EVENTS = 250;
const RUN_GAP_DAYS = 7; // repeat dates this close together count as one run

// Notes that distinguish one night of a run from another, or repeat what the
// status and date already say. Removed so the nights merge and titles stay short.
const TRAILING_NOTES = [
  /\s*[([]\s*(matinee|evening|extra date|new date|second date|late show|early show|night \w+|rescheduled( date)?|sold out)\s*[)\]]$/i,
  /\s*[-–|:]\s*(matinee|evening|extra date|new date|late show|early show|night (one|two|three|four|five|\d+)|sold out)$/i,
  /\s*[([]\s*(\d{1,2}\s*\+|over \d{1,2}s?|under \d{1,2}s?|all ages)\s*[)\]]$/i, // age limits
  /\s*\|\s*[a-z]+ \d{4}$/i, // '| January 2027'
];

// Long ensemble names that open many titles and push the interesting part
// (conductor, programme) off a narrow column. Shortened the way the venues
// themselves do in print.
const ABBREVIATIONS = [
  [/^London Symphony Orchestra\b/i, 'LSO'],
  [/^London Philharmonic Orchestra\b/i, 'LPO'],
  [/^Royal Philharmonic Orchestra\b/i, 'RPO'],
  [/^BBC Symphony Orchestra\b/i, 'BBC SO'],
];

export function cleanTitle(raw) {
  let title = String(raw ?? '').replace(/\s+/g, ' ').trim();
  for (const [long, short] of ABBREVIATIONS) title = title.replace(long, short);
  for (let changed = true; changed; ) {
    changed = false;
    for (const note of TRAILING_NOTES) {
      const next = title.replace(note, '').trim();
      if (next !== title && next) {
        title = next;
        changed = true;
      }
    }
  }
  return title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1).trimEnd()}…` : title;
}

const titleKey = (title) => title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim();

function allowed(event, venue) {
  const { only = {}, skip = {} } = venue;
  if (only.spaces && !only.spaces.test(event.space ?? '')) return false;
  if (skip.spaces && skip.spaces.test(event.space ?? '')) return false;
  if (skip.categories && skip.categories.test(event.category ?? '')) return false;
  if (skip.titles && skip.titles.test(event.title)) return false;
  return true;
}

/**
 * @param {object[]} rawEvents  events as returned by a source module
 * @param {object} venue        the venue's entry from scraper/venues.mjs
 * @param {{from: string, to: string}} window  inclusive dates
 */
export function normalize(rawEvents, venue, { from, to }) {
  const usable = rawEvents
    .filter((e) => e && e.title && /^\d{4}-\d{2}-\d{2}$/.test(e.date ?? ''))
    .filter((e) => e.status !== 'cancelled' && e.status !== 'postponed')
    .filter((e) => allowed(e, venue))
    .map((e) => ({ ...e, title: cleanTitle(e.title), last: e.endDate > e.date ? e.endDate : e.date }))
    .filter((e) => e.title && e.date <= to && e.last >= from);

  // Group identical titles, then split each group wherever the dates pause.
  const groups = new Map();
  for (const event of usable) {
    const key = titleKey(event.title);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(event);
  }

  const merged = [];
  for (const group of groups.values()) {
    group.sort((a, b) => a.date.localeCompare(b.date));
    let run = null;
    for (const event of group) {
      if (run && daysBetween(run.last, event.date) <= RUN_GAP_DAYS) {
        run.last = event.last > run.last ? event.last : run.last;
        run.dates.add(event.date);
        run.counted &&= !event.endDate;
        run.soldOut &&= event.status === 'soldout';
      } else {
        run = {
          title: event.title,
          date: event.date,
          last: event.last,
          dates: new Set([event.date]),
          counted: !event.endDate, // a source-supplied range hides how many dates are in it
          soldOut: event.status === 'soldout',
        };
        merged.push(run);
      }
    }
  }

  const startInWindow = (run) => (run.date < from ? from : run.date);
  return merged
    .sort((a, b) => startInWindow(a).localeCompare(startInWindow(b)) || a.last.localeCompare(b.last) || a.title.localeCompare(b.title))
    .slice(0, MAX_EVENTS)
    .map((run) => {
      const out = { t: run.title, d: run.date };
      if (run.last > run.date) out.e = run.last;
      if (run.counted && run.dates.size > 1) out.n = run.dates.size;
      if (run.soldOut) out.s = 1;
      return out;
    });
}
