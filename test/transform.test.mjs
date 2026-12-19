import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadTransform } from '../scripts/lib/render.mjs';
import { addDays, addMonths, today } from '../scraper/lib/dates.mjs';

const run = await loadTransform();
const now = today();
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const weekday = (date) => DAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
const dayOfMonth = (date) => Number(date.slice(8));

const venue = (id, events) => ({ id, name: id.toUpperCase(), area: 'London', updated: now, events });
const gig = (offset, t = `Gig +${offset}`) => ({ t, d: addDays(now, offset) });
const call = (venues, { settings = {}, state = {} } = {}) =>
  run({ venues, trmnl: { plugin_settings: { custom_fields_values: settings }, state } });

test('no venue data yields has_data false and leaves saved state alone', () => {
  assert.deepEqual(call([]), { has_data: false });
  assert.deepEqual(run({ trmnl: {} }), { has_data: false });
  assert.deepEqual(call([venue('a', [])]), { has_data: false });
});

test('every venue is shown once before any repeats, and never twice running', () => {
  const venues = ['a', 'b', 'c', 'd'].map((id) => venue(id, [gig(3)]));
  let state = {};
  const shown = [];
  for (let i = 0; i < 12; i++) {
    const out = call(venues, { state });
    shown.push(out.venue.id);
    state = out.trmnl_state;
  }
  for (const round of [shown.slice(0, 4), shown.slice(4, 8), shown.slice(8, 12)]) {
    assert.deepEqual([...round].sort(), ['a', 'b', 'c', 'd']);
  }
  shown.forEach((id, i) => i && assert.notEqual(id, shown[i - 1]));
});

test('venues with nothing coming up, or no longer in the data, are skipped', () => {
  const venues = [venue('a', [gig(3)]), venue('empty', []), venue('past', [gig(-5)])];
  const out = call(venues, { state: { queue: ['gone', 'empty', 'past', 'a'], last: 'x' } });
  assert.equal(out.venue.id, 'a');
  assert.deepEqual(out.trmnl_state, { queue: [], last: 'a' });
});

test('the venues setting narrows the rotation, however TRMNL passes it', () => {
  const venues = [venue('union-chapel', [gig(3)]), venue('barbican', [gig(3)])];
  for (const value of [['union-chapel'], 'union-chapel', 'union_chapel', ' Union-Chapel ,']) {
    assert.equal(call(venues, { settings: { venues: value } }).venue.id, 'union-chapel');
  }
  assert.ok(call(venues, { settings: { venues: [] } }).has_data);
});

test('months_ahead sets how far the list reaches', () => {
  const late = { t: 'Far off', d: addDays(addMonths(now, 4), 1) };
  const venues = [venue('a', [gig(1), late])];
  assert.equal(call(venues, { settings: { months_ahead: '3' } }).total, 1);
  assert.equal(call(venues, { settings: { months_ahead: '6' } }).total, 2);
  assert.equal(call(venues).total, 2); // six months by default
});

test('rows are labelled for single dates, runs, long runs and things already on', () => {
  const start = addDays(addMonths(now, 1).slice(0, 8) + '01', 9); // the 10th of next month
  const events = [
    { t: 'Running', d: addDays(now, -20), e: addDays(now, 40) },
    { t: 'One night', d: start, s: 1 },
    { t: 'Three nights', d: start, e: addDays(start, 2), n: 3 },
    { t: 'Two of five', d: start, e: addDays(start, 4), n: 2 },
    { t: 'Long run', d: start, e: addDays(start, 45) },
  ];
  const rows = Object.fromEntries(call([venue('a', events)]).events.map((e) => [e.t, e]));

  assert.equal(rows['Running'].d, 'Now');
  assert.match(rows['Running'].x, /^to \d{1,2} [A-Z][a-z]{2}$/);
  assert.equal(rows['One night'].d, `${weekday(start)} 10`);
  assert.equal(rows['One night'].x, 'sold out');
  assert.equal(rows['Three nights'].d, '10–12');
  assert.equal(rows['Three nights'].x, undefined);
  assert.equal(rows['Two of five'].d, '10–14');
  assert.equal(rows['Two of five'].x, '2 dates');
  assert.equal(rows['Long run'].d, `${weekday(start)} 10`);
  assert.equal(rows['Long run'].x, `to ${dayOfMonth(addDays(start, 45))} ${new Date(`${addDays(start, 45)}T00:00:00Z`).toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })}`);
});

test('events come back in date order with the running ones first', () => {
  const events = [gig(30), gig(2), { t: 'Exhibition', d: addDays(now, -3), e: addDays(now, 60) }, gig(10)];
  assert.deepEqual(call([venue('a', events)]).events.map((e) => e.t), ['Exhibition', 'Gig +2', 'Gig +10', 'Gig +30']);
});

test('ranks keep the next events and cover every month before filling in', () => {
  const events = [];
  for (let day = 1; day <= 170; day += 2) events.push(gig(day));
  const out = call([venue('a', events)]);
  const ranks = out.events.map((e) => e.p).sort((a, b) => a - b);
  assert.deepEqual(ranks, ranks.map((_, i) => i)); // 0..n-1, no gaps or repeats

  assert.deepEqual(out.events.slice(0, 2).map((e) => e.p), [0, 1]);
  const months = [...new Set(out.events.map((e) => e.m))];
  const firstPicks = out.events.filter((e) => e.p < 2 + months.length);
  assert.deepEqual([...new Set(firstPicks.map((e) => e.m))], months);
});

test('a very busy venue is capped but still reports its full total', () => {
  const events = [];
  for (let day = 1; day <= 175; day++) events.push(gig(day), gig(day, `Late show +${day}`));
  const out = call([venue('a', events)]);
  assert.equal(out.total, events.filter((e) => e.d <= addMonths(now, 6)).length);
  assert.equal(out.events.length, 120);
  assert.ok(new Set(out.events.map((e) => e.m)).size >= 6);
});

test('the list style setting is passed on to the markup', () => {
  const venues = [venue('a', [gig(3)])];
  assert.equal(call(venues).wide, false);
  assert.equal(call(venues, { settings: { list_style: 'compact' } }).wide, false);
  assert.equal(call(venues, { settings: { list_style: 'wide' } }).wide, true);
});

test('listings older than three days are flagged as stale', () => {
  const fresh = venue('a', [gig(1)]);
  const old = { ...venue('a', [gig(1)]), updated: addDays(now, -5) };
  assert.equal(call([fresh]).stale, false);
  assert.equal(call([old]).stale, true);
});

// TRMNL's Node runtime has less locale data than a desktop Node (found out the
// hard way), so the script must not lean on Intl or locale-aware methods.
const source = await readFile(new URL('../plugin/src/transform.js', import.meta.url), 'utf8');

test("London's date is right all year round, clock changes included", () => {
  const { londonToday } = new Function(`${source}\nreturn { londonToday };`)();
  const reference = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' });
  // Every 20 minutes through three years, which crosses six clock changes at every time of day.
  for (let at = Date.UTC(2026, 0, 1); at < Date.UTC(2029, 0, 1); at += 20 * 60 * 1000) {
    const now = new Date(at);
    assert.equal(londonToday(now), reference.format(now), now.toISOString());
  }
});

test('the script runs without Intl or locale-aware sorting', () => {
  const bare = new Function('Intl', `${source}\nreturn run;`)(undefined);
  const compare = String.prototype.localeCompare;
  String.prototype.localeCompare = () => { throw new Error('localeCompare is not available'); };
  try {
    const out = bare({ venues: [venue('a', [gig(40), gig(2), gig(9)])], trmnl: {} });
    assert.equal(out.has_data, true);
    assert.deepEqual(out.events.map((e) => e.t), ['Gig +2', 'Gig +9', 'Gig +40']);
    assert.match(out.window_label, /^[A-Z][a-z]{2} – [A-Z][a-z]{2}$/);
  } finally {
    String.prototype.localeCompare = compare;
  }
});
