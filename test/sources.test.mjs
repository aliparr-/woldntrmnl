// The O2 and Songkick sources against small stand-in pages. No network is used.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fetchEvents as fetchO2 } from '../scraper/sources/theo2.mjs';
import { fetchEvents as fetchSongkick } from '../scraper/sources/songkick.mjs';

const ctx = (options = {}) => ({ from: '2027-01-01', to: '2027-06-30', options, log: () => {} });

let realFetch;
let requests;
/** Answer each request with the first route whose key is part of the URL. */
function serve(routes) {
  globalThis.fetch = async (url, init = {}) => {
    requests.push({ url: String(url), accept: init.headers?.accept });
    const match = Object.keys(routes).find((part) => String(url).includes(part));
    if (!match) return new Response('not found', { status: 404 });
    return new Response(routes[match], { status: 200, headers: { 'content-type': 'text/html' } });
  };
}
beforeEach(() => {
  realFetch = globalThis.fetch;
  requests = [];
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const o2Card = ({ title, slug, date, room, time = '', tickets = 'tickets onsalenow">Buy tickets' }) => `
  <div class="eventItem entry clearfix"><div class="info">
    <div class="date divider-date">${date}</div>
    <h3 class="title "><a href="https://www.theo2.co.uk/events/detail/${slug}" title="More Info">${title}</a></h3>
    <div class="meta"><div class="h5 location"><span class="before"></span> ${room} </div>${time}</div>
    <div class="buttons"><a href="https://tickets.example/${slug}" class="${tickets}</a>
      <a href="https://www.theo2.co.uk/events/detail/${slug}" class="more">More info</a></div>
  </div></div>`;
const single = (d, m, y) => `<span class="m-date__singleDate"><span class="m-date__day">${d} </span><span class="m-date__month">${m} </span><span class="m-date__year"> ${y}</span></span>`;
const range = (from, to) =>
  `<span class="m-date__rangeFirst"><span class="m-date__day">${from[0]} </span><span class="m-date__month">${from[1]} </span><span class="m-date__year"> ${from[2]}</span></span>` +
  `<span class="m-date__separator"> - </span>` +
  `<span class="m-date__rangeLast"><span class="m-date__day"> ${to[0]} </span><span class="m-date__month">${to[1]} </span><span class="m-date__year"> ${to[2]}</span></span>`;
const startsAt = (clock) => `<div class="h5 time"><span class="startlang">Event Starts</span> <span class="start"> ${clock}</span></div>`;

test('The O2: reads the page, then "load more" until past the window', async () => {
  const page = `<html><body>
    ${o2Card({ title: 'Culture Club', slug: 'culture-club', date: single(19, 'Feb', 2027), room: 'The O2 arena', time: startsAt('6:30 PM') })}
    ${o2Card({ title: 'Disney On Ice', slug: 'disney-on-ice', date: range([24, 'Mar', 2027], [3, 'Apr', 2027]), room: 'The O2 arena' })}
    <button id="loadMoreEvents" data-category="0" data-venue="0" data-team="0" data-offset="2" data-increment="2 " data-camefrom="event-list-page">Load More Events</button>
  </body></html>`;
  const more = [
    o2Card({ title: 'A Sold Out Night', slug: 'sold-out', date: single(2, 'May', 2027), room: 'indigo at The O2', tickets: 'tickets soldout">Sold out' }) +
      o2Card({ title: 'Next Autumn', slug: 'autumn', date: single(9, 'Oct', 2027), room: 'The O2 arena' }),
  ];
  serve({ 'events_ajax/2?': JSON.stringify(more[0]), 'events_ajax/': JSON.stringify(''), '/events': page });

  const events = await fetchO2({ id: 'o2-arena' }, ctx());

  assert.deepEqual(events.map((e) => [e.title, e.date, e.endDate, e.time, e.space, e.status]), [
    ['Culture Club', '2027-02-19', undefined, '18:30', 'The O2 arena', undefined],
    ['Disney On Ice', '2027-03-24', '2027-04-03', undefined, 'The O2 arena', undefined],
    ['A Sold Out Night', '2027-05-02', undefined, undefined, 'indigo at The O2', 'soldout'],
  ]);
  assert.equal(events[0].url, 'https://www.theo2.co.uk/events/detail/culture-club');
  // One batch reached past the window, so nothing further was asked for.
  assert.equal(requests.length, 2);
  const more1 = new URL(requests[1].url);
  assert.equal(more1.pathname, '/events/events_ajax/2');
  assert.equal(more1.searchParams.get('per_page'), '2');
  assert.equal(more1.searchParams.get('came_from_page'), 'event-list-page');
  // The site answers 406 to a request that accepts only JSON.
  assert.match(requests[1].accept, /text\/html/);
});

test('The O2: a page without event cards is reported, not returned as empty', async () => {
  serve({ '/events': '<html><body><p>Back soon</p></body></html>' });
  await assert.rejects(fetchO2({ id: 'o2-arena' }, ctx()), /no \.eventItem cards/);
});

const concert = (name, startDate, extra = {}) => ({
  '@context': 'http://schema.org',
  '@type': 'MusicEvent',
  name: `${name} @ Royal Albert Hall`,
  url: `https://www.songkick.com/concerts/1-${name.toLowerCase().replace(/\W+/g, '-')}?utm_medium=organic`,
  location: { '@type': 'Place', name: 'Royal Albert Hall' },
  eventStatus: 'https://schema.org/EventScheduled',
  startDate,
  endDate: startDate.slice(0, 10),
  performer: [{ '@type': 'MusicGroup', name }],
  ...extra,
});

test('Songkick: reads concerts from the calendar page’s structured data', async () => {
  const concerts = [
    concert('The Breeders', '2027-03-18T18:30:00', { performer: [{ name: 'The Breeders' }, { name: 'Kate Nash' }] }),
    concert('The Breeders', '2027-03-18T18:30:00', { performer: [{ name: 'The Breeders' }, { name: 'Kate Nash' }] }), // listed twice
    concert('Fern Brady', '2027-03-07T18:00:00', { performer: [{ name: 'Fern Brady' }, { name: 'One' }, { name: 'Two' }] }),
    concert('Rampage', '2027-04-23'),
    concert('Rampage 2027', '2027-04-23'), // the same night under a longer name
    concert('Herb Alpert', '2027-05-13T19:00:00', { performer: [{ name: 'Herb Alpert' }, { name: 'The Tijuana Brass' }] }),
    concert('Herb Alpert And The Tijuana Brass', '2027-05-13T19:00:00'),
    concert('Herb Alpert', '2027-05-14T19:00:00'), // another night is another show
    concert('Called Off', '2027-05-01T19:00:00', { eventStatus: 'https://schema.org/EventCancelled' }),
    concert('Next Winter', '2027-12-01T19:00:00'),
  ];
  const page = `<html><head>
    <script type="application/ld+json">${JSON.stringify(concerts)}</script>
    <script type="application/ld+json">{"@type":"BreadcrumbList","itemListElement":[]}</script>
    <script type="application/ld+json">{ not json</script>
  </head><body></body></html>`;
  serve({ '/venues/17538-royal-albert-hall/calendar': page });

  const events = await fetchSongkick({ id: 'royal-albert-hall' }, ctx({ venues: ['17538-royal-albert-hall'] }));

  assert.deepEqual(events.map((e) => [e.title, e.date, e.time, e.status]), [
    ['The Breeders + Kate Nash', '2027-03-18', '18:30', undefined],
    ['Fern Brady', '2027-03-07', '18:00', undefined],
    ['Rampage', '2027-04-23', undefined, undefined],
    ['Herb Alpert + The Tijuana Brass', '2027-05-13', '19:00', undefined],
    ['Herb Alpert', '2027-05-14', '19:00', undefined],
    ['Called Off', '2027-05-01', '19:00', 'cancelled'],
  ]);
  assert.equal(events[0].space, 'Royal Albert Hall');
  assert.equal(events[0].url, 'https://www.songkick.com/concerts/1-the-breeders');
  assert.equal(requests.length, 1); // no "next page" link, so no second request
});

test('Songkick: a venue with no calendars configured is an error', async () => {
  serve({});
  await assert.rejects(fetchSongkick({ id: 'x' }, ctx()), /no calendars configured/);
  assert.equal(requests.length, 0);
});
