// Ticketmaster Discovery API — the documented, keyed route for venues whose
// own websites refuse automated requests (Royal Albert Hall, Southbank Centre,
// The O2). Docs: https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2/
//
// Needs a free API key in the TICKETMASTER_API_KEY environment variable
// (5,000 calls a day; a run uses 2–4 per venue).
//
// options.venues is a list of { keyword, name? }:
//   keyword  searched with GET /venues.json?keyword=…&countryCode=GB
//   name     optional regular expression the Ticketmaster venue name must match
//            (default: the name contains the keyword). Only London venues count.
// Ticketmaster often holds several records for one building, so every match is
// used. Events then come from GET /events.json?venueId=a,b,…&startDateTime=…
//
// Fields
//   name                               -> title
//   dates.start.localDate / localTime  -> date / time (already venue-local)
//   dates.status.code                  -> status ('cancelled' in either spelling, 'postponed')
//   classifications[].segment / genre  -> category
//   _embedded.venues[0].name           -> space (only when several rooms are queried)
//
// Coverage is whatever Ticketmaster sells or lists for the venue, which is
// usually most headline shows but not everything on the venue's own site.

import { getJson, HttpError } from '../lib/http.mjs';

const API = 'https://app.ticketmaster.com/discovery/v2';
const PAGE_SIZE = 200; // API maximum
const MAX_DEPTH = 1000; // the API refuses size × page beyond this

export class MissingKeyError extends Error {}

// Listings that are add-ons to a show rather than shows.
const ADD_ON = /\b(car park(ing)?|parking|hospitality|vip (package|upgrade|experience)s?|premium (seat|package|ticket)s?|hotel packages?|(private|executive) (suite|box)(es)?|meet (&|and) greet|upgrade|platinum (seat|package|ticket)s?|coach travel|pre-?show dining|restaurant)\b/i;
// Sales-channel notes Ticketmaster appends to an otherwise normal title.
const TITLE_NOTE = /\s+[-–|:]\s+(official )?(ticket(s)?( and| &) hotel packages?|accessible tickets?|wheelchair.*|ambulant.*|standing|seated|matinee|evening)$/i;

async function call(path, params, key) {
  const query = new URLSearchParams({ ...params, apikey: key });
  try {
    return await getJson(`${API}/${path}?${query}`);
  } catch (err) {
    // Never let the key travel into logs via the URL in an error message.
    const status = err instanceof HttpError ? `HTTP ${err.status}` : err.name;
    const hint = err.status === 401 ? ' — is TICKETMASTER_API_KEY valid?' : '';
    throw new Error(`Ticketmaster ${path} failed (${status})${hint}`);
  }
}

async function findVenueIds({ keyword, name }, key, log) {
  const body = await call('venues.json', { keyword, countryCode: 'GB', size: 50 }, key);
  const wanted = name ? new RegExp(name, 'i') : null;
  const matches = (body._embedded?.venues ?? []).filter((v) => {
    if (!/london/i.test(v.city?.name ?? '')) return false;
    return wanted ? wanted.test(v.name) : v.name.toLowerCase().includes(keyword.toLowerCase());
  });
  log(`"${keyword}" → ${matches.map((v) => `${v.name} [${v.id}]`).join(', ') || 'no London venue'}`);
  return matches.map((v) => v.id);
}

function toEvent(doc, manyRooms) {
  const start = doc.dates?.start;
  if (!doc.name || !start?.localDate || start.dateTBD || start.dateTBA) return null;
  if (ADD_ON.test(doc.name)) return null;

  const kind = doc.classifications?.find((c) => c.primary) ?? doc.classifications?.[0];
  const label = [kind?.segment?.name, kind?.genre?.name].filter((s) => s && s !== 'Undefined' && s !== 'Miscellaneous');
  const code = String(doc.dates?.status?.code ?? '').toLowerCase();
  const status = /^cancell?ed$/.test(code) ? 'cancelled' : code === 'postponed' ? 'postponed' : undefined;
  return {
    title: doc.name.replace(/\s+/g, ' ').trim().replace(TITLE_NOTE, ''),
    date: start.localDate,
    time: start.noSpecificTime || start.timeTBA ? undefined : start.localTime?.slice(0, 5),
    category: label.join(' / ') || undefined,
    space: manyRooms ? doc._embedded?.venues?.[0]?.name : undefined,
    status,
    url: doc.url,
  };
}

/**
 * @param {object} venue  the venue's entry from scraper/venues.mjs
 * @param {{from: string, to: string, options: {venues: {keyword: string, name?: string}[]}, log: (msg: string) => void}} ctx
 * @returns {Promise<object[]>} raw events inside [ctx.from, ctx.to]
 */
export async function fetchEvents(venue, ctx) {
  const key = process.env.TICKETMASTER_API_KEY;
  if (!key) throw new MissingKeyError('TICKETMASTER_API_KEY is not set');

  const ids = new Set();
  for (const wanted of ctx.options.venues ?? []) {
    for (const id of await findVenueIds(wanted, key, ctx.log)) ids.add(id);
  }
  if (!ids.size) throw new Error(`Ticketmaster knows no London venue matching the settings for "${venue.id}"`);

  const docs = [];
  for (let page = 0; page * PAGE_SIZE < MAX_DEPTH; page++) {
    const body = await call('events.json', {
      venueId: [...ids].join(','),
      startDateTime: `${ctx.from}T00:00:00Z`,
      endDateTime: `${ctx.to}T23:59:59Z`,
      sort: 'date,asc',
      size: PAGE_SIZE,
      page,
    }, key);
    docs.push(...(body._embedded?.events ?? []));
    if (page + 1 >= (body.page?.totalPages ?? 1)) break;
  }

  const seen = new Set();
  const events = [];
  for (const doc of docs) {
    const event = toEvent(doc, ids.size > 1);
    if (!event) continue;
    const id = `${event.date}|${event.title.toLowerCase()}`;
    if (seen.has(id)) continue;
    seen.add(id);
    events.push(event);
  }
  ctx.log(`${docs.length} listings → ${events.length} events`);
  return events.filter((e) => e.date >= ctx.from && e.date <= ctx.to);
}
