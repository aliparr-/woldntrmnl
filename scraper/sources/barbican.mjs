// Barbican — https://www.barbican.org.uk/whats-on  (Drupal, server-rendered HTML, read with cheerio)
//
// No single listing shows the whole programme compactly, so two can be combined:
//
// 1. Art-form pages   /whats-on/<slug>?page=N   15 cards a page, earliest start first
//    One card per event, so a run or exhibition arrives once with its first and last day.
//      article.listing--event
//        a.search-listing__link[href]   url (sometimes carries a stray /index%2Ephp prefix)
//        .listing-title                 title
//        .tags .tag                     art forms; the first is the event's own  -> category
//        .listing-date time[datetime]   UTC instants: one for a single date, two for a range
//        .listing-date (its text)       "Mon 21 Dec 2026, 19:30"; a clock time is printed
//                                       only for a single performance            -> time
//        .search-listing__label         editor's flag such as "Free"             -> status,
//                                       should it ever say sold out / cancelled / postponed
//    Pagination: follow a[rel=next] ("Load More") until a page ends after ctx.to.
//    An event with several art forms is on each of their pages, hence the map keyed by URL.
//
// 2. Cinema calendar  /whats-on?dates[min]=…&dates[max]=…&af[16]=16&page=N   30 rows a page
//    Off unless the venue's source options say { cinema: true }: films are a daily programme
//    of their own, and would crowd everything else off a small screen.
//    /whats-on/cinema is a day-by-day showtime picker (one request per day), so films are
//    read from the event calendar filtered to Cinema instead. One row per film per day:
//      .views-row[data-day="Sat 19 Dec"]   date, without year or time; same card inside
//
// Not in any listing: the room (only on the event page, .event-byline__venue) and sold-out
// state (the booking button fetches it per event). `space` is therefore never set.

import { getDom } from '../lib/http.mjs';
import { parseHumanDate, parseIso, parseTime } from '../lib/dates.mjs';

const SITE = 'https://www.barbican.org.uk';

// The art-form pages of the "What's on" menu. Cinema is left out on purpose, see (2).
const ART_FORMS = [
  'art-design', 'classical-music', 'contemporary-music', 'immersive', 'library',
  'take-part', 'talks-events', 'theatre-dance', 'tours-public-spaces',
];
const CINEMA_TERM = '16'; // the "Cinema" checkbox in the calendar's art-form filter
const MAX_PAGES = 20; // per listing; the longest (classical music) needs about 9 for six months

const STATUS = [[/sold out/i, 'soldout'], [/cancelled/i, 'cancelled'], [/postponed/i, 'postponed']];

const text = ($el) => $el.text().replace(/\s+/g, ' ').trim();
const compact = (obj) => Object.fromEntries(Object.entries(obj).filter(([, value]) => value));

/** Yield each page of a listing in turn, following its "Load More" link. */
async function* pages(url) {
  for (let n = 0; url; n++) {
    if (n === MAX_PAGES) throw new Error(`Barbican: more than ${MAX_PAGES} pages, stopped at ${url}`);
    const $ = await getDom(url);
    yield $;
    const next = $('a[rel=next]').attr('href');
    url = next && new URL(next, url).href;
  }
}

/** The fields a card carries in either listing. */
function readCard($, card) {
  const $card = $(card);
  const href = $card.find('a.search-listing__link').attr('href');
  const label = text($card.find('.search-listing__label'));
  return {
    title: text($card.find('.listing-title')),
    category: text($card.find('.tags .tag').first()),
    status: STATUS.find(([pattern]) => pattern.test(label))?.[1],
    url: href && new URL(href.replace(/^\/index%2ephp/i, ''), SITE).href,
  };
}

/** A card of an art-form page as an event, or null when it lacks a link, title or date. */
function readEvent($, card) {
  const { title, category, status, url } = readCard($, card);
  const $date = $(card).find('.listing-date');
  const [start, end] = $date.find('time').toArray().map((t) => parseIso($(t).attr('datetime')));
  if (!title || !url || !start) return null;
  return compact({
    title,
    date: start.date,
    endDate: end?.date,
    time: end ? null : parseTime(text($date)),
    category,
    status,
    url,
  });
}

/** Every event of one art form that starts on or before ctx.to, those already running included. */
async function fetchArtForm(slug, ctx) {
  const events = [];
  for await (const $ of pages(`${SITE}/whats-on/${slug}`)) {
    const cards = $('article.listing--event').toArray().map((card) => readEvent($, card));
    const readable = cards.filter(Boolean);
    if (readable.length < cards.length) {
      ctx.log(`${slug}: skipped ${cards.length - readable.length} cards without link, title or date`);
    }
    events.push(...readable);
    if (!readable.length || readable.at(-1).date > ctx.to) break;
  }
  return events;
}

/** One entry per film per day, leaving out anything in `known` (already listed by an art-form page). */
async function fetchCinema(ctx, known) {
  const films = [];
  const query = new URLSearchParams({
    'dates[min]': ctx.from,
    'dates[max]': ctx.to,
    [`af[${CINEMA_TERM}]`]: CINEMA_TERM,
  });
  for await (const $ of pages(`${SITE}/whats-on?${query}`)) {
    for (const row of $('.views-row[data-day]').toArray()) {
      const { title, category, status, url } = readCard($, row);
      // "Sat 19 Dec" has no year; the query keeps every row inside the window that starts at ctx.from.
      const date = parseHumanDate($(row).attr('data-day'), ctx.from);
      if (title && url && date && !known.has(url)) films.push(compact({ title, date, category, status, url }));
    }
  }
  return films;
}

/**
 * @param {object} venue  the venue's entry from scraper/venues.mjs
 * @param {{from: string, to: string, options: object, log: (msg: string) => void}} ctx
 * @returns {Promise<object[]>} raw events
 */
export async function fetchEvents(venue, ctx) {
  const byUrl = new Map();
  for (const slug of ART_FORMS) {
    const found = await fetchArtForm(slug, ctx);
    ctx.log(`${slug}: ${found.length} events`);
    for (const event of found) byUrl.set(event.url, event);
  }
  if (!byUrl.size) {
    throw new Error('Barbican: no readable event cards on any art-form page; has the listing markup changed?');
  }

  let films = [];
  if (ctx.options.cinema) {
    films = await fetchCinema(ctx, byUrl);
    ctx.log(`cinema: ${films.length} film days`);
  }

  const events = [...byUrl.values()].filter((e) => e.date <= ctx.to && (e.endDate ?? e.date) >= ctx.from);
  return [...events, ...films];
}
