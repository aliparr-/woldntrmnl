// Alexandra Palace — https://www.alexandrapalace.com/whats-on/  (WordPress; two requests)
//
// 1. The listing page holds every public event from the current month to about a year ahead in
//    one document. There is nothing to paginate for a six-month window (?y=YYYY-M moves it).
//      #events-container .event_card_wrapper
//        a.event_target[href] > h3   url, title
//        p.dates                     "10 Dec 2026" | "19 - 23 Dec 2026" | "19 Dec - 17 Jan 2027"
//        data-taxonomy="135,16"      term ids -> category, named by the filter bar above the
//                                    cards (a.tag-cloud-link.tag-link-<id>, href="#<slug>")
//        .flash                      ribbon text: "waiting list", "sold out", "cancelled", …
//                                    -> status ("just announced" and "for kids" are ignored)
//    The cards have no times. For a run already under way the site prints today as its first
//    date, so the real opening date cannot be read here.
//
// 2. The room is not on the cards. It comes from WordPress REST, queried with the cards' slugs:
//      /wp-json/wp/v2/event?slug=a,b,c&per_page=100&_fields=slug,class_list
//    class_list includes "event-locations-<term slug>", e.g. event-locations-the-great-hall.
//    REST gives the slug only; the name the site prints on event pages ("The Great Hall") is
//    rebuilt by capitalising it                                                      -> space
//
// Not used: the public Spektrix feed (system.spektrix.com/alexandrapalace/api/v3/events). It
// holds only what the venue tickets itself (theatre, ice rink, classes), not the Great Hall
// concerts, and WordPress REST has no dates.

import { getDom, getJson } from '../lib/http.mjs';
import { parseHumanDate } from '../lib/dates.mjs';

const SITE = 'https://www.alexandrapalace.com';

// An event carries several terms: genres, but also seasons and flags (Christmas, Upgrade,
// For Kids), and the site names no single type. Its category is the first of these slugs it
// has. "theatre" and the ice rink come last because they say where rather than what: a gig in
// the Theatre is tagged music + theatre. An event with none of them gets its first term.
const GENRES = [
  'festival', 'comedy', 'music', 'ice-hockey', 'sport', 'film', 'talks', 'tours-talks',
  'lifestyle', 'trade-shows', 'creative-learning', 'food', 'leisure', 'pitch-putt',
  'theatre', 'ice-rink-events', 'ice-rink',
];

// "Waiting list" is what the site flags a sold-out show with once returns are being queued for.
const STATUS = {
  'sold out': 'soldout',
  'fully booked': 'soldout',
  'waiting list': 'soldout',
  cancelled: 'cancelled',
  postponed: 'postponed',
};

const REST_PAGE = 100; // the most posts WordPress returns per request

const text = ($el) => $el.text().replace(/\s+/g, ' ').trim();
const compact = (obj) => Object.fromEntries(Object.entries(obj).filter(([, value]) => value));
const slugOf = (url) => new URL(url).pathname.split('/').filter(Boolean).pop();

/**
 * Read the card's date line. Only the last date is complete; the first borrows the month and
 * year it lacks: "19 - 23 Dec 2026", "19 Dec - 17 Jan 2027".
 */
function parseDates(line) {
  const [first, last] = line.split(/\s+[-–]\s+/);
  const end = parseHumanDate(last ?? first);
  if (!last || !end) return { date: end };
  const [day, month] = first.split(' ');
  const [, endMonth, endYear] = last.split(' ');
  let date = parseHumanDate(`${day} ${month ?? endMonth} ${endYear}`);
  if (date > end) date = parseHumanDate(`${day} ${month} ${endYear - 1}`); // began the year before
  return { date, endDate: end };
}

/** The label of the term that best says what kind of event this is. */
function categoryOf(termIds, terms) {
  const mine = termIds.map((id) => terms.get(id)).filter(Boolean); // unnamed terms are internal flags
  const genre = GENRES.map((slug) => mine.find((term) => term.slug === slug)).find(Boolean);
  return (genre ?? mine[0])?.label;
}

/** Room per event slug, from the event-locations term in each post's class_list. */
async function fetchSpaces(slugs) {
  const spaces = new Map();
  for (let i = 0; i < slugs.length; i += REST_PAGE) {
    const query = new URLSearchParams({
      slug: slugs.slice(i, i + REST_PAGE).join(','),
      per_page: REST_PAGE,
      _fields: 'slug,class_list',
    });
    for (const post of await getJson(`${SITE}/wp-json/wp/v2/event?${query}`)) {
      const location = post.class_list.find((name) => name.startsWith('event-locations-'));
      if (!location) continue;
      const name = location.replace('event-locations-', '').replace(/-/g, ' ');
      spaces.set(post.slug, name.replace(/\b[a-z]/g, (letter) => letter.toUpperCase()));
    }
  }
  return spaces;
}

/**
 * @param {object} venue  the venue's entry from scraper/venues.mjs
 * @param {{from: string, to: string, options: object, log: (msg: string) => void}} ctx
 * @returns {Promise<object[]>} raw events
 */
export async function fetchEvents(venue, ctx) {
  const $ = await getDom(`${SITE}/whats-on/`);

  const terms = new Map(); // term id -> { slug, label }
  $('a.tag-cloud-link').each((_, link) => {
    const id = $(link).attr('class').match(/tag-link-(\d+)/)?.[1];
    if (id) terms.set(id, { slug: $(link).attr('href').slice(1), label: text($(link)) });
  });

  const cards = $('#events-container .event_card_wrapper').toArray();
  const listed = [];
  for (const card of cards) {
    const $card = $(card);
    const title = text($card.find('h3'));
    const url = $card.find('a.event_target').attr('href');
    const { date, endDate } = parseDates(text($card.find('.dates')));
    if (!title || !url || !date) {
      ctx.log(`skipped a card without link, title or date: ${title || url}`);
      continue;
    }
    listed.push({
      title,
      date,
      endDate,
      category: categoryOf(($card.attr('data-taxonomy') ?? '').split(','), terms),
      status: STATUS[text($card.find('.flash')).toLowerCase()],
      url,
    });
  }
  if (!listed.length) {
    throw new Error(`Alexandra Palace: ${cards.length} cards on /whats-on/ and none readable; has the markup changed?`);
  }

  const current = listed.filter((e) => e.date <= ctx.to && (e.endDate ?? e.date) >= ctx.from);
  const spaces = await fetchSpaces(current.map((e) => slugOf(e.url)));
  ctx.log(`${cards.length} cards, ${current.length} in the window, ${spaces.size} with a room`);
  return current.map((e) => compact({ ...e, space: spaces.get(slugOf(e.url)) }));
}
