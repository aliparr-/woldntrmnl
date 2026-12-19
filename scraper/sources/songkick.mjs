// Songkick venue calendars — https://www.songkick.com/venues/<id>-<name>/calendar
//
// For venues whose own websites turn scripts away (Royal Albert Hall, Southbank
// Centre) and as a second source for others. Songkick lists concerts only, and
// only the ones it knows about, so this is a partial view of a venue: no
// theatre, dance, circus, talks or film, and thin on classical.
//
// The calendar is server-rendered, 50 concerts a page in date order
// (?page=N), and robots.txt allows it. Each concert is also on the page as
// schema.org JSON-LD, which is what is read here:
//   <script type="application/ld+json">[{ "@type": "MusicEvent", … }]</script>
//     name           'The Breeders @ Royal Albert Hall' (headline act @ venue)
//     performer[]    every act on the bill, headliner first      → title
//     startDate      '2027-03-18T18:30:00' or '2027-04-23', venue-local
//                                                                → date, time
//     endDate        differs from the start only for festivals   → endDate
//     location.name  'Royal Festival Hall', …                    → space
//     eventStatus    schema.org EventScheduled / EventCancelled / EventPostponed
//                                                                → status
//     url            the concert's page
//
// options.venues lists the calendars to read, as the '<id>-<name>' part of the
// venue's Songkick address, e.g. ['17538-royal-albert-hall'].

import { getDom } from '../lib/http.mjs';

const SITE = 'https://www.songkick.com';
const MAX_PAGES = 8; // per venue; 50 concerts a page

const STATUS = { EventCancelled: 'cancelled', EventPostponed: 'postponed' };

/** Every schema.org event in the page's JSON-LD blocks. */
function readEvents($) {
  const found = [];
  $('script[type="application/ld+json"]').each((_, script) => {
    let data;
    try {
      data = JSON.parse($(script).text());
    } catch {
      return; // a malformed block is not ours to fix
    }
    for (const item of [data].flat()) {
      if (item && typeof item === 'object' && /Event$/.test(item['@type'] ?? '') && item.startDate) found.push(item);
    }
  });
  return found;
}

/** 'The Breeders @ Royal Albert Hall' with Kate Nash also on the bill → 'The Breeders + Kate Nash'. */
function titleOf(doc) {
  const acts = [doc.performer ?? []].flat().map((act) => String(act?.name ?? '').trim()).filter(Boolean);
  const headline = String(doc.name ?? '').replace(/\s+@\s+.*$/, '').trim() || acts[0] || '';
  const others = acts.filter((act) => act.toLowerCase() !== headline.toLowerCase());
  if (others.length === 1) return `${headline} + ${others[0]}`;
  return headline;
}

function toEvent(doc) {
  const [date, clock] = String(doc.startDate).split('T');
  const end = String(doc.endDate ?? '').slice(0, 10);
  const url = String(doc.url ?? '').split('?')[0];
  return {
    title: titleOf(doc),
    date,
    endDate: end > date ? end : undefined,
    time: clock ? clock.slice(0, 5) : undefined,
    space: doc.location?.name || undefined,
    status: STATUS[String(doc.eventStatus ?? '').split('/').pop()],
    url: url || undefined,
  };
}

// Songkick sometimes carries one show twice under slightly different names:
// 'Herb Alpert + The Tijuana Brass' and 'Herb Alpert And The Tijuana Brass',
// or 'Rampage' and 'Rampage 2027'. Two concerts on one day are taken as the
// same when their names match once joining words are dropped, or when one
// name simply continues the other.
const nameKey = (title) =>
  title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]+/g, ' ').replace(/\b(and|the|with)\b/g, ' ').replace(/\s+/g, ' ').trim();
const sameShow = (a, b) => a === b || a.startsWith(`${b} `) || b.startsWith(`${a} `);

async function readCalendar(slug, ctx) {
  const events = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const $ = await getDom(`${SITE}/venues/${slug}/calendar${page > 1 ? `?page=${page}` : ''}`);
    const onPage = readEvents($).map(toEvent);
    events.push(...onPage);
    const hasNext = $(`a[href*="/calendar?page=${page + 1}"]`).length > 0;
    if (!onPage.length || !hasNext || onPage.at(-1).date > ctx.to) break;
  }
  return events;
}

/**
 * @param {object} venue  the venue's entry from scraper/venues.mjs
 * @param {{from: string, to: string, options: {venues: string[]}, log: (msg: string) => void}} ctx
 * @returns {Promise<object[]>} raw events overlapping [ctx.from, ctx.to]
 */
export async function fetchEvents(venue, ctx) {
  const slugs = ctx.options.venues ?? [];
  if (!slugs.length) throw new Error(`songkick: no calendars configured for "${venue.id}"`);

  const namesOn = new Map(); // date -> name keys already taken
  const events = [];
  for (const slug of slugs) {
    const found = await readCalendar(slug, ctx);
    ctx.log(`${slug}: ${found.length} concerts`);
    for (const event of found) {
      if (!event.title || !/^\d{4}-\d{2}-\d{2}$/.test(event.date)) continue;
      const key = nameKey(event.title);
      const taken = namesOn.get(event.date) ?? [];
      if (taken.some((other) => sameShow(key, other))) continue;
      namesOn.set(event.date, [...taken, key]);
      events.push(event);
    }
  }
  return events.filter((event) => event.date <= ctx.to && (event.endDate ?? event.date) >= ctx.from);
}
