// HERE at Outernet (the "Outernet Live" site, hereldn.com).
//
// Where the data comes from
//   https://hereldn.com/events/ is a WordPress page whose theme prints cards
//   from the venue's Ticketmaster / Universe feed. There is no JSON for them:
//   the `event` post type in wp-json is empty and the page's JSON-LD only
//   describes the page. The first 12 cards are in the HTML:
//
//     <li class="event-list-item">
//       <h3>Corella</h3>
//       <p class="event-date">18 February 2027, 7:00pm</p>
//       <a class="event-link" href="https://www.ticketmaster.co.uk/...">
//         <span class="event-link-text">Buy tickets</span></a>
//
// Pagination
//   The "Load More Events" button (.load-more-events, carrying data-offset,
//   data-limit and data-accessibility) POSTs a form to WordPress admin-ajax:
//     action=load_more_events, nonce, offset, limit, accessibility
//   and gets { success, data: { html: '<li class="event-list-item">...', has_more } }.
//   The ajax URL and nonce are in an inline script of the page:
//     hereEventsAjax = {"ajaxUrl": "...", "nonce": "..."};
//   Cards are in date order, so paging stops once a card is past the window.
//
// Fields
//   h3           -> title (and status, if the promoter appended one)
//   .event-date  -> date + time (London)
//   a.event-link -> url (the ticket page; the site has no event pages of its own)
//   The cards show no room, category or status.

import { getText, getJson, cheerio } from '../lib/http.mjs';
import { parseHumanDate, parseTime } from '../lib/dates.mjs';

const LISTING_URL = 'https://hereldn.com/events/';
const MAX_REQUESTS = 40;

// A status tacked onto the end of a title, e.g. "... - SOLD OUT" or "... (Rescheduled)".
const TITLE_NOTE = /\s*[-–—([]\s*(sold out|cancelled|postponed|rescheduled)\s*[)\]]?$/i;
const STATUS = { 'sold out': 'soldout', cancelled: 'cancelled', postponed: 'postponed' };

function readCards($) {
  return $('.event-list-item')
    .toArray()
    .map((li) => {
      const card = $(li);
      const heading = card.find('h3').text().replace(/\s+/g, ' ').trim();
      const note = heading.match(TITLE_NOTE);
      const [day, clock] = card.find('.event-date').text().split(',');
      const href = card.find('a.event-link').attr('href');
      return {
        title: note ? heading.slice(0, note.index) : heading,
        date: parseHumanDate(day),
        time: parseTime(clock) ?? undefined,
        status: STATUS[note?.[1].toLowerCase()],
        url: href ? new URL(href, LISTING_URL).href : undefined,
      };
    });
}

/** The listing in batches of cards: the page itself, then one "load more" reply at a time. */
async function* cardBatches() {
  const html = await getText(LISTING_URL);
  const $ = cheerio.load(html);
  const onPage = readCards($);
  if (!onPage.length) throw new Error(`here: no .event-list-item cards on ${LISTING_URL}`);
  yield onPage;

  const button = $('.load-more-events'); // absent when everything fits on the page
  if (!button.length) return;
  const ajax = JSON.parse(html.match(/hereEventsAjax\s*=\s*(\{.*?\});/)?.[1] ?? 'null');
  const first = Number(button.attr('data-offset'));
  const limit = Number(button.attr('data-limit'));
  const accessibility = button.attr('data-accessibility') ?? '';
  if (!ajax?.ajaxUrl || !ajax.nonce || !(first > 0) || !(limit > 0)) {
    throw new Error('here: "load more" button without its settings (hereEventsAjax, data-offset, data-limit)');
  }

  for (let offset = first; ; offset += limit) {
    const body = new URLSearchParams({ action: 'load_more_events', nonce: ajax.nonce, offset, limit, accessibility });
    const reply = await getJson(ajax.ajaxUrl, { method: 'POST', body });
    if (!reply.success || typeof reply.data?.html !== 'string') {
      throw new Error(`here: "load more" failed at offset ${offset}`);
    }
    yield readCards(cheerio.load(reply.data.html));
    if (!reply.data.has_more) return;
  }
}

/**
 * @param {object} venue  the venue's entry from scraper/venues.mjs
 * @param {{from: string, to: string, options: object, log: (msg: string) => void}} ctx
 * @returns {Promise<object[]>} raw events inside [ctx.from, ctx.to]
 */
export async function fetchEvents(venue, ctx) {
  const cards = [];
  let requests = 0;
  for await (const batch of cardBatches()) {
    cards.push(...batch);
    if (batch.findLast((card) => card.date)?.date > ctx.to) break; // date order: the rest is later still
    if (++requests === MAX_REQUESTS) {
      ctx.log(`stopped after ${MAX_REQUESTS} requests, later events were not read`);
      break;
    }
  }

  // The same show can be listed once per ticket outlet (Ticketmaster and Universe).
  const shows = new Map();
  for (const card of cards) {
    if (!card.title || !card.date) continue;
    const key = `${card.date} ${card.time} ${card.title.toLowerCase()}`;
    if (!shows.has(key)) shows.set(key, card);
  }
  if (!shows.size) throw new Error(`here: ${cards.length} cards, none with a title and a readable date`);

  return [...shows.values()].filter((event) => event.date >= ctx.from && event.date <= ctx.to);
}
