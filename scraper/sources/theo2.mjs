// The O2 (Greenwich) — https://www.theo2.co.uk/events
//
// The events page is server-rendered: the first 24 events are in the HTML, in
// date order, and the "Load More Events" button fetches the next batch from
//   /events/events_ajax/<offset>?category=0&venue=0&team=0&exclude=&per_page=24&came_from_page=event-list-page
// whose reply is a JSON string holding the same card HTML. The button carries
// the values for that address: #loadMoreEvents[data-offset][data-increment]
// [data-category][data-venue][data-team][data-camefrom].
//
// The site's robots.txt allows everything and it serves a plainly labelled
// script.
//
// Each event is a `.eventItem` card:
//   h3.title a            title, url
//   .date                 .m-date__singleDate, or .m-date__rangeFirst and
//                         .m-date__rangeLast for a run; each reads '19 Dec 2026'
//                                                                 → date, endDate
//   .location             'The O2 arena', 'indigo at The O2', …   → space
//   .time .start          '4:00 PM' (single dates only)           → time
//   .buttons a.tickets    class and label say 'onsalenow' / 'Buy tickets', or
//                         sold out / cancelled / postponed        → status
//
// The listing covers the whole complex, so the venue entry filters on `space`.

import { getText, cheerio } from '../lib/http.mjs';
import { parseHumanDate, parseTime } from '../lib/dates.mjs';

const SITE = 'https://www.theo2.co.uk';
const LISTING_URL = `${SITE}/events`;
const MAX_BATCHES = 20; // 24 events each; six months is about 6

const STATUSES = [
  ['soldout', /sold\s*out/i],
  ['cancelled', /cancell?ed/i],
  ['postponed', /postponed/i],
];

const clean = (text) => text.replace(/\s+/g, ' ').trim();

function readCards($) {
  return $('.eventItem')
    .toArray()
    .map((el) => {
      const card = $(el);
      const link = card.find('.title a').first();
      const dateOf = (selector) => parseHumanDate(clean(card.find(selector).first().text()));
      const date = dateOf('.m-date__singleDate') ?? dateOf('.m-date__rangeFirst');
      const endDate = dateOf('.m-date__rangeLast');
      const tickets = card.find('.buttons a.tickets').first();
      const state = `${tickets.attr('class') ?? ''} ${tickets.text()}`;
      const href = link.attr('href');
      return {
        title: clean(link.text()),
        date,
        endDate: endDate && endDate > date ? endDate : undefined,
        time: endDate ? undefined : (parseTime(clean(card.find('.time .start').text())) ?? undefined),
        space: clean(card.find('.location').text()) || undefined,
        status: STATUSES.find(([, pattern]) => pattern.test(state))?.[0],
        url: href ? new URL(href, SITE).href : undefined,
      };
    })
    .filter((event) => event.title && event.date);
}

/** The listing in batches: the page itself, then one "load more" reply at a time. */
async function* cardBatches() {
  const $ = cheerio.load(await getText(LISTING_URL));
  const onPage = readCards($);
  if (!onPage.length) throw new Error(`theo2: no .eventItem cards with a title and date on ${LISTING_URL}; markup changed?`);
  yield onPage;

  const button = $('#loadMoreEvents'); // absent when everything fits on the page
  if (!button.length) return;
  const setting = (name) => (button.attr(`data-${name}`) ?? '').trim();
  const step = Number(setting('increment'));
  if (!(Number(setting('offset')) > 0) || !(step > 0)) {
    throw new Error('theo2: "Load More Events" button without data-offset / data-increment');
  }
  for (let offset = Number(setting('offset')); ; offset += step) {
    const query = new URLSearchParams({
      category: setting('category') || '0',
      venue: setting('venue') || '0',
      team: setting('team') || '0',
      exclude: '',
      per_page: step,
      came_from_page: setting('camefrom') || 'event-list-page',
    });
    // Asked for as a page, like the listing: the reply is served as text/html
    // and the site answers 406 to a request that accepts only JSON.
    const reply = JSON.parse(await getText(`${LISTING_URL}/events_ajax/${offset}?${query}`));
    const cards = typeof reply === 'string' ? readCards(cheerio.load(reply)) : [];
    if (!cards.length) return; // past the last event
    yield cards;
  }
}

/**
 * @param {object} venue  the venue's entry from scraper/venues.mjs
 * @param {{from: string, to: string, options: object, log: (msg: string) => void}} ctx
 * @returns {Promise<object[]>} raw events overlapping [ctx.from, ctx.to]
 */
export async function fetchEvents(venue, ctx) {
  const events = [];
  let batches = 0;
  for await (const batch of cardBatches()) {
    events.push(...batch);
    if (batch.at(-1).date > ctx.to) break; // date order: the rest is later still
    if (++batches === MAX_BATCHES) {
      ctx.log(`stopped after ${MAX_BATCHES} batches, later events were not read`);
      break;
    }
  }
  ctx.log(`${events.length} events listed`);
  return events.filter((event) => event.date <= ctx.to && (event.endDate ?? event.date) >= ctx.from);
}
