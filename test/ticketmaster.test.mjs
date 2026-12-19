// The Ticketmaster source against a stand-in for the Discovery API, built from
// its documented response shape. No network and no real key are used.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fetchEvents, MissingKeyError } from '../scraper/sources/ticketmaster.mjs';

const KEY = 'test-key-not-real';
const ctx = (options) => ({ from: '2027-01-01', to: '2027-06-30', options, log: () => {} });
const venue = { id: 'royal-albert-hall' };

const show = (name, localDate, extra = {}) => ({
  name,
  url: `https://tickets.example/${encodeURIComponent(name)}`,
  dates: { start: { localDate, localTime: '19:30:00' }, status: { code: 'onsale' } },
  classifications: [{ primary: true, segment: { name: 'Music' }, genre: { name: 'Classical' } }],
  _embedded: { venues: [{ name: 'Royal Albert Hall' }] },
  ...extra,
});

let realFetch;
let realKey;
let requests;
/** Answer API calls from `routes`: path → (searchParams) => body, or a status number. */
function serve(routes) {
  globalThis.fetch = async (url) => {
    const { pathname, searchParams } = new URL(url);
    requests.push({ pathname, searchParams });
    const route = routes[pathname.split('/').pop()];
    const body = typeof route === 'function' ? route(searchParams) : route;
    if (typeof body === 'number') return new Response('{}', { status: body });
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}

beforeEach(() => {
  realFetch = globalThis.fetch;
  realKey = process.env.TICKETMASTER_API_KEY;
  process.env.TICKETMASTER_API_KEY = KEY;
  requests = [];
});
afterEach(() => {
  globalThis.fetch = realFetch;
  if (realKey === undefined) delete process.env.TICKETMASTER_API_KEY;
  else process.env.TICKETMASTER_API_KEY = realKey;
});

test('without a key it asks for one and makes no request', async () => {
  delete process.env.TICKETMASTER_API_KEY;
  serve({});
  await assert.rejects(fetchEvents(venue, ctx({ venues: [{ keyword: 'Royal Albert Hall' }] })), MissingKeyError);
  assert.equal(requests.length, 0);
});

test('finds the London venue, then lists its shows without add-ons or duplicates', async () => {
  serve({
    'venues.json': {
      _embedded: {
        venues: [
          { id: 'LON1', name: 'Royal Albert Hall', city: { name: 'London' } },
          { id: 'MAN1', name: 'Royal Albert Hall Tribute Bar', city: { name: 'Manchester' } },
          { id: 'LON2', name: 'Albert Arms', city: { name: 'London' } },
        ],
      },
    },
    'events.json': {
      page: { totalPages: 1 },
      _embedded: {
        events: [
          show('Carmina Burana', '2027-02-03'),
          show('Carmina Burana', '2027-02-03'), // a second sales listing of the same night
          show('Carmina Burana - Hospitality', '2027-02-03'),
          show('The Nutcracker Suite', '2027-02-10'),
          show('Car Parking: Carmina Burana', '2027-02-03'),
          show('A Called-Off Show', '2027-03-01', { dates: { start: { localDate: '2027-03-01' }, status: { code: 'canceled' } } }),
          show('Date To Be Announced', '2027-04-01', { dates: { start: { localDate: '2027-04-01', dateTBA: true } } }),
        ],
      },
    },
  });

  const events = await fetchEvents(venue, ctx({ venues: [{ keyword: 'Royal Albert Hall' }] }));

  assert.deepEqual(events.map((e) => [e.title, e.date, e.status]), [
    ['Carmina Burana', '2027-02-03', undefined],
    ['The Nutcracker Suite', '2027-02-10', undefined],
    ['A Called-Off Show', '2027-03-01', 'cancelled'],
  ]);
  assert.equal(events[0].time, '19:30');
  assert.equal(events[0].category, 'Music / Classical');

  const search = requests.find((r) => r.pathname.endsWith('events.json')).searchParams;
  assert.equal(search.get('venueId'), 'LON1');
  assert.equal(search.get('startDateTime'), '2027-01-01T00:00:00Z');
  assert.equal(search.get('endDateTime'), '2027-06-30T23:59:59Z');
});

test('reads every page of results', async () => {
  serve({
    'venues.json': { _embedded: { venues: [{ id: 'LON1', name: 'The O2', city: { name: 'London' } }] } },
    'events.json': (params) => ({
      page: { totalPages: 3 },
      _embedded: { events: [show(`Show ${params.get('page')}`, `2027-03-0${Number(params.get('page')) + 1}`)] },
    }),
  });
  const events = await fetchEvents(venue, ctx({ venues: [{ keyword: 'The O2', name: '^the o2( arena)?$' }] }));
  assert.deepEqual(events.map((e) => e.title), ['Show 0', 'Show 1', 'Show 2']);
});

test('names the room when a venue is several Ticketmaster venues', async () => {
  serve({
    'venues.json': (params) => ({
      _embedded: { venues: [{ id: params.get('keyword').replace(/\W/g, ''), name: params.get('keyword'), city: { name: 'London' } }] },
    }),
    'events.json': { page: { totalPages: 1 }, _embedded: { events: [show('A Recital', '2027-05-05', { _embedded: { venues: [{ name: 'Purcell Room' }] } })] } },
  });
  const events = await fetchEvents(venue, ctx({ venues: [{ keyword: 'Royal Festival Hall' }, { keyword: 'Purcell Room' }] }));
  assert.equal(events[0].space, 'Purcell Room');
  assert.equal(requests.at(-1).searchParams.get('venueId'), 'RoyalFestivalHall,PurcellRoom');
});

test('a rejected key is reported without the key appearing in the message', async () => {
  serve({ 'venues.json': 401 });
  await assert.rejects(fetchEvents(venue, ctx({ venues: [{ keyword: 'Royal Albert Hall' }] })), (err) => {
    assert.match(err.message, /HTTP 401/);
    assert.ok(!err.message.includes(KEY));
    assert.ok(!String(err.stack).includes(KEY));
    return true;
  });
});
