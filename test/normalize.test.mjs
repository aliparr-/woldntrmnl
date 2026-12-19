import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanTitle, normalize } from '../scraper/lib/normalize.mjs';

const window = { from: '2027-01-01', to: '2027-06-30' };
const venue = {};

test('cleanTitle strips night, age and status notes but leaves the name alone', () => {
  assert.equal(cleanTitle('  Jake   Bugg (Matinee) '), 'Jake Bugg');
  assert.equal(cleanTitle('Jake Bugg: Night Two'), 'Jake Bugg');
  assert.equal(cleanTitle('RECESS [23+]'), 'RECESS');
  assert.equal(cleanTitle('Daylight Music | January 2027'), 'Daylight Music');
  assert.equal(cleanTitle('Artist (Extra Date) (Sold Out)'), 'Artist');
  assert.equal(cleanTitle('Night Moves'), 'Night Moves');
  assert.equal(cleanTitle('London Symphony Orchestra/Sir Antonio Pappano'), 'LSO/Sir Antonio Pappano');
});

test('consecutive nights of one show merge into a counted run', () => {
  const out = normalize(
    [
      { title: 'Ezra Collective', date: '2027-03-18' },
      { title: 'Ezra Collective', date: '2027-03-20' },
      { title: 'Ezra Collective (Extra Date)', date: '2027-03-19' },
    ],
    venue,
    window,
  );
  assert.deepEqual(out, [{ t: 'Ezra Collective', d: '2027-03-18', e: '2027-03-20', n: 3 }]);
});

test('the same act months apart stays as separate entries', () => {
  const out = normalize([{ title: 'Sugababes', date: '2027-01-10' }, { title: 'Sugababes', date: '2027-05-10' }], venue, window);
  assert.equal(out.length, 2);
});

test('a run is sold out only when every night is', () => {
  const nights = (second) => [
    { title: 'ADÉLA', date: '2027-01-19', status: 'soldout' },
    { title: 'ADÉLA', date: '2027-01-20', status: second },
  ];
  assert.equal(normalize(nights('soldout'), venue, window)[0].s, 1);
  assert.equal(normalize(nights(undefined), venue, window)[0].s, undefined);
});

test('a range given by the site is kept without inventing a count', () => {
  const out = normalize([{ title: 'Shen Yun', date: '2027-01-09', endDate: '2027-01-17' }], venue, window);
  assert.deepEqual(out, [{ t: 'Shen Yun', d: '2027-01-09', e: '2027-01-17' }]);
});

test('cancelled, postponed, invalid and out-of-window events are dropped', () => {
  const out = normalize(
    [
      { title: 'Cancelled', date: '2027-02-01', status: 'cancelled' },
      { title: 'Postponed', date: '2027-02-02', status: 'postponed' },
      { title: '', date: '2027-02-03' },
      { title: 'Bad date', date: '3 Feb' },
      { title: 'Too early', date: '2026-12-31' },
      { title: 'Too late', date: '2027-07-01' },
      { title: 'Kept', date: '2027-02-04' },
    ],
    venue,
    window,
  );
  assert.deepEqual(out.map((e) => e.t), ['Kept']);
});

test('something already running is kept and sorted as if it started today', () => {
  const out = normalize(
    [
      { title: 'Later gig', date: '2027-01-03' },
      { title: 'Exhibition', date: '2026-10-09', endDate: '2027-02-28' },
    ],
    venue,
    window,
  );
  assert.deepEqual(out.map((e) => e.t), ['Exhibition', 'Later gig']);
  assert.equal(out[0].d, '2026-10-09');
});

test('venue filters apply to room, category and title', () => {
  const events = [
    { title: 'Gig', date: '2027-02-01', space: 'The Great Hall', category: 'Music' },
    { title: 'Skate session', date: '2027-02-02', space: 'Ice Rink', category: 'Sport' },
    { title: 'Guided Tour', date: '2027-02-03', space: 'The Great Hall', category: 'Tours' },
    { title: 'Pottery', date: '2027-02-04', space: 'The Great Hall', category: 'Workshop' },
  ];
  const filtered = normalize(events, { only: { spaces: /great hall/i }, skip: { titles: /guided tour/i, categories: /workshop/i } }, window);
  assert.deepEqual(filtered.map((e) => e.t), ['Gig']);
  assert.deepEqual(normalize(events, { skip: { spaces: /ice rink/i } }, window).length, 3);
});
