// Academy Music Group venues (O2 Academy Brixton, O2 Forum Kentish Town,
// O2 Shepherd's Bush Empire, ...). One module serves them all: `options.slug`
// is the venue's section of academymusicgroup.com, e.g. 'o2academybrixton'.
//
// Where the data comes from
//   The "What's On" page https://www.academymusicgroup.com/<slug>/events is a
//   Next.js shell with no events in its HTML. Its script fills the list from
//     GET /__api/search/events?Url=/<slug>/events&IncludePostponed=true
//         &IncludeCancelled=true&PageSize=20&Page=<n>&culture=en-GB
//   The server works out the venue from `Url` and echoes it as
//   `siteSectionName`. An unknown slug is not an error: it answers with every
//   AMG venue and an empty siteSectionName, hence the check on each page.
//
// Pagination
//   `Page` counts from 1 and `total` is the size of the whole listing (about
//   70 entries, 4 requests, reaching a year ahead). Entries are in date order,
//   except that postponed shows sit at the very end still carrying their
//   original date, so every page is read rather than stopping at the first
//   date past the window.
//
// Fields (one `documents[]` entry per performance)
//   name                -> title
//   eventDate           -> date     (London calendar date padded with T00:00:00Z)
//   eventDateTo         -> endDate  (only when later than eventDate)
//   doorTime / showTime -> time     ('HH:MM' London; the site's cards show doors)
//   genres[].name       -> category (all of them, in the alphabetical order served)
//   allTicketStatus     -> status   (3 sold out, 5 cancelled, 6 postponed; 1 on sale, 2 unavailable)
//   url                 -> url      (site-relative; nights of a run share one page)

import { getJson } from '../lib/http.mjs';
import { parseIso, parseTime } from '../lib/dates.mjs';

const ORIGIN = 'https://www.academymusicgroup.com';
const PAGE_SIZE = 20; // what the site's own page asks for
const MAX_PAGES = 20;

const STATUS = { 3: 'soldout', 5: 'cancelled', 6: 'postponed' };

/** Every entry of a venue's listing, read page by page. */
async function fetchListing(slug, log) {
  const byId = new Map();
  for (let page = 1; page <= MAX_PAGES; page++) {
    const query = new URLSearchParams({
      Url: `/${slug}/events`,
      IncludePostponed: 'true',
      IncludeCancelled: 'true',
      PageSize: PAGE_SIZE,
      Page: page,
      culture: 'en-GB',
    });
    const body = await getJson(`${ORIGIN}/__api/search/events?${query}`);
    if (body.hasError || !Array.isArray(body.documents) || !Number.isInteger(body.total)) {
      throw new Error(`amg: unexpected search response for "${slug}" (page ${page})`);
    }
    if (body.siteSectionName !== slug) {
      throw new Error(`amg: the search does not know "${slug}" (it answered for section "${body.siteSectionName}")`);
    }
    const known = byId.size;
    for (const doc of body.documents) byId.set(doc.id, doc);
    if (page * PAGE_SIZE >= body.total) return [...byId.values()];
    if (byId.size === known) {
      throw new Error(`amg: page ${page} for "${slug}" brought nothing new although ${body.total} entries are listed`);
    }
  }
  log(`${slug}: stopped after ${MAX_PAGES} pages, later entries were not read`);
  return [...byId.values()];
}

function toEvent(doc) {
  const title = doc.name?.replace(/\s+/g, ' ').trim();
  const date = parseIso(doc.eventDate?.slice(0, 10))?.date;
  if (!title || !date) return null;
  const endDate = parseIso(doc.eventDateTo?.slice(0, 10))?.date;
  return {
    title,
    date,
    endDate: endDate > date ? endDate : undefined,
    time: parseTime(doc.doorTime || doc.showTime) ?? undefined,
    category: doc.genres?.map((genre) => genre.name).join(', ') || undefined,
    status: STATUS[doc.allTicketStatus],
    url: doc.url ? new URL(doc.url, ORIGIN).href : undefined,
  };
}

/**
 * @param {object} venue  the venue's entry from scraper/venues.mjs
 * @param {{from: string, to: string, options: {slug: string}, log: (msg: string) => void}} ctx
 * @returns {Promise<object[]>} raw events inside [ctx.from, ctx.to]
 */
export async function fetchEvents(venue, ctx) {
  const { slug } = ctx.options;
  if (!slug) throw new Error(`amg: venue "${venue.id}" needs options.slug`);

  const docs = await fetchListing(slug, ctx.log);
  const events = docs.map(toEvent).filter(Boolean);
  if (!events.length) {
    throw new Error(`amg: "${slug}" returned ${docs.length} entries, none with a name and a date`);
  }
  if (events.length < docs.length) ctx.log(`${slug}: skipped ${docs.length - events.length} entries without a name or date`);

  return events.filter((event) => event.date >= ctx.from && event.date <= ctx.to);
}
