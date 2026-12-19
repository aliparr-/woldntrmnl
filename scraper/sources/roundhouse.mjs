// Roundhouse (Camden) — https://www.roundhouse.org.uk/whats-on/
//
// The programme is a server-rendered WordPress listing: 9 `.event-card`s per
// page in start-date order, with the next page linked from
// `.infinite-list__pagination a.next` (/whats-on/page/N/?…). Nothing cleaner
// sits behind it — /wp-json/ answers 401 and the theme script only rewrites
// the query string — so the cards are parsed with cheerio.
//
// Card → event
//   a.event-card__link[href]   url
//   .event-card__title         title (.event-card__subtitle lists supports; unused)
//   .event-card__date          'Sat 19 Dec 26', or for a run or course
//                              'Mon 11 Jan 27–Mon 08 Mar 27' → date (+ endDate)
//   .event-card__additional    editor's note ('18+ event', 'This event has been
//                              moved to …') → status, if it announces one
//
// Cards show no category, so it is taken from the listing's own filters. They
// are plain query parameters on the same URL:
//   eventdates=YYYY-MM-DD|YYYY-MM-DD   entries with a performance in the range
//   type=event&genres=<slug>           "Gigs & Events" of one genre; slugs and
//                                      labels are read from the "Types"
//                                      dropdown that ?type=event shows
//   type=class                         "Workshops & Drop Ins"
// The date-filtered listing is walked once for the events themselves, then
// once per genre and once for classes to learn which label each event has.
// About 22 requests for a six-month window.
//
// Start time, room and sold-out state appear only on the event pages.

import { getDom } from '../lib/http.mjs';
import { parseHumanDate } from '../lib/dates.mjs';

const LISTING = 'https://www.roundhouse.org.uk/whats-on/';
const CLASS_FILTER = { params: { type: 'class' }, category: 'Workshops & Drop Ins' };
const MAX_PAGES = 15; // per filtered listing; six months is about 9

const STATUS = [
  [/sold out/i, 'soldout'],
  [/cancell?ed/i, 'cancelled'],
  [/postponed/i, 'postponed'],
];

const clean = (text) => text.replace(/\s+/g, ' ').trim();

const listingUrl = (params) => `${LISTING}?${new URLSearchParams(params)}`;

// 'Sat 19 Dec 26' → '2026-12-19'. parseHumanDate would take a two-digit year
// for no year at all, so it is spelled out first.
const parseCardDate = (text) => parseHumanDate(text.replace(/ (\d{2})$/, ' 20$1'));

function readCard($card) {
  const text = (selector) => clean($card.find(selector).text());
  const [date, endDate] = text('.event-card__date').split(/\s*[–-]\s*/).map(parseCardDate);
  const status = STATUS.find(([pattern]) => pattern.test(text('.event-card__additional')))?.[1];
  return {
    title: text('.event-card__title'),
    date,
    ...(endDate > date && { endDate }),
    ...(status && { status }),
    url: $card.find('a.event-card__link').attr('href'),
  };
}

/** Every card of one filtered listing, following "Next" to the last page. */
async function readListing(params, log) {
  const cards = [];
  let url = listingUrl(params);
  for (let page = 1; url && page <= MAX_PAGES; page++) {
    const $ = await getDom(url);
    $('.event-card').each((_, card) => cards.push(readCard($(card))));
    url = $('.infinite-list__pagination a.next').attr('href');
  }
  if (url) log(`stopped after ${MAX_PAGES} pages of ${listingUrl(params)}; later entries are missing`);
  return cards;
}

/** One filter per genre offered for gigs, e.g. { type: 'event', genres: 'music' } → 'Music'. */
async function genreFilters(range, log) {
  const $ = await getDom(listingUrl({ ...range, type: 'event' }));
  const inputs = $('.filters-dropdown__filters input[name="genres"]').toArray();
  if (!inputs.length) log('no genre dropdown on ?type=event; gigs will have no category');
  return inputs.map((input) => ({
    params: { type: 'event', genres: input.attribs.value },
    category: clean($(input).parent().text()),
  }));
}

export async function fetchEvents(venue, ctx) {
  const range = { eventdates: `${ctx.from}|${ctx.to}` };

  const cards = await readListing(range, ctx.log);
  const readable = cards.filter((card) => card.title && card.date && card.url);
  if (!readable.length) {
    throw new Error(`roundhouse: ${cards.length} cards on ${LISTING}, none with a title, link and readable date; markup changed?`);
  }
  if (readable.length < cards.length) ctx.log(`skipped ${cards.length - readable.length} cards without a title, link or readable date`);

  const categoryOf = new Map();
  for (const { params, category } of [...(await genreFilters(range, ctx.log)), CLASS_FILTER]) {
    for (const { url } of await readListing({ ...range, ...params }, ctx.log)) categoryOf.set(url, category);
  }

  // The site's date filter already applies the window; this keeps the result
  // right if it ever stops doing so. A run counts when any part of it overlaps.
  return readable
    .filter((card) => card.date <= ctx.to && (card.endDate ?? card.date) >= ctx.from)
    .map((card) => (categoryOf.has(card.url) ? { ...card, category: categoryOf.get(card.url) } : card));
}
