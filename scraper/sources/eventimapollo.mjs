// Eventim Apollo, Hammersmith — https://www.eventimapollo.com/events
//
// That one server-rendered page carries every announced event (over a year
// ahead). The month tabs and "load more" on the site only show and hide cards
// in the browser, so there is no pagination and no JSON feed behind it: one
// request per run.
//
// Each event is a `.search-item` card:
//   p.date              'Saturday 19th December 2026', or for a show with several
//                       nights ONE card reading 'Jan 9th - Jan 17th 2027' (first
//                       and last night; the nights in between are only on the
//                       event's own page)                          → date, endDate
//   h3.card__title      headline, sometimes with a note such as '| Postponed'
//                       tacked on                                  → title
//   a.buy-ticket        ticket button, labelled 'Sold Out', 'Cancelled' or
//                       'Postponed' when that applies              → status
//   a.cover-link[href]  /events/<slug>                             → url
// The listing shows no start time, genre or room.

import { getDom } from '../lib/http.mjs';
import { parseHumanDate } from '../lib/dates.mjs';

const LISTING_URL = 'https://www.eventimapollo.com/events';

const STATUSES = [
  ['soldout', /sold\s*out/i],
  ['cancelled', /cancell?ed/i],
  ['postponed', /postponed/i],
];

// A note appended to a headline: 'X | Postponed', 'X - SOLD OUT', 'X (Rescheduled)'.
const TITLE_NOTE = /\s*(?:[-–|:]\s*|[([]\s*)(?:sold\s*out|cancell?ed|postponed|rescheduled)\s*[)\]]?$/i;

const clean = (text) => text.replace(/\s+/g, ' ').trim();

/** 'Saturday 19th December 2026' → { date }; 'Jan 9th - Jan 17th 2027' → { date, endDate }. */
function parseDates(text) {
  const [first, last] = text.split(/\s+[-–]\s+/);
  if (!last) {
    const date = parseHumanDate(first);
    return date && { date };
  }
  const endDate = parseHumanDate(last);
  if (!endDate) return null;
  // A range prints its year once, after the last date; a run over New Year starts the year before.
  const endYear = Number(endDate.slice(0, 4));
  const startIn = (year) => parseHumanDate(/\d{4}/.test(first) ? first : `${first} ${year}`);
  const date = startIn(endYear) > endDate ? startIn(endYear - 1) : startIn(endYear);
  return date && { date, endDate };
}

/**
 * @param {object} _venue
 * @param {{from: string, to: string, log: (msg: string) => void}} ctx
 * @returns {Promise<object[]>} events whose date, or run of dates, falls inside [from, to]
 */
export async function fetchEvents(_venue, { from, to, log }) {
  const $ = await getDom(LISTING_URL);
  const cards = $('.search-item').toArray();

  const events = [];
  for (const el of cards) {
    const card = $(el);
    const heading = clean(card.find('.card__title').text());
    const title = heading.replace(TITLE_NOTE, '');
    const dateText = clean(card.find('.date').text());
    const dates = parseDates(dateText);
    if (!title || !dates) {
      log(`skipped a card: title "${title}", date "${dateText}"`);
      continue;
    }

    const event = { title, ...dates };
    const notes = `${heading.slice(title.length)} ${card.find('a.buy-ticket').text()}`;
    const status = STATUSES.find(([, pattern]) => pattern.test(notes))?.[0];
    if (status) event.status = status;
    const href = card.find('a.cover-link').attr('href');
    if (href) event.url = new URL(href, LISTING_URL).href;
    events.push(event);
  }

  if (!events.length) {
    throw new Error(`Eventim Apollo: ${cards.length} .search-item cards at ${LISTING_URL}, none readable — has the page changed?`);
  }
  log(`${events.length} events listed`);
  return events.filter((e) => e.date <= to && (e.endDate ?? e.date) >= from);
}
