import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, addMonths, daysBetween, londonDateTime, parseHumanDate, parseIso, parseTime } from '../scraper/lib/dates.mjs';

test('addMonths clamps to the end of a shorter month', () => {
  assert.equal(addMonths('2026-12-19', 6), '2027-06-19');
  assert.equal(addMonths('2026-08-31', 6), '2027-02-28');
  assert.equal(addMonths('2027-01-31', 1), '2027-02-28');
});

test('addDays and daysBetween cross month and year ends', () => {
  assert.equal(addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(daysBetween('2026-12-30', '2027-01-02'), 3);
  assert.equal(daysBetween('2027-03-27', '2027-03-29'), 2); // across the clock change
});

test('londonDateTime converts instants, including summer time', () => {
  assert.deepEqual(londonDateTime('2027-01-15T19:30:00Z'), { date: '2027-01-15', time: '19:30' });
  assert.deepEqual(londonDateTime('2027-06-15T23:30:00Z'), { date: '2027-06-16', time: '00:30' });
});

test('parseIso treats offset strings as instants and bare strings as London time', () => {
  assert.deepEqual(parseIso('2027-06-15T18:30:00+00:00'), { date: '2027-06-15', time: '19:30' });
  assert.deepEqual(parseIso('2027-06-15T19:30:00'), { date: '2027-06-15', time: '19:30' });
  assert.deepEqual(parseIso('2027-06-15'), { date: '2027-06-15' });
  assert.equal(parseIso('next Tuesday'), null);
});

test('parseHumanDate reads the formats venues print', () => {
  assert.equal(parseHumanDate('Sat 14 Mar 2027'), '2027-03-14');
  assert.equal(parseHumanDate('Saturday 19th December 2026'), '2026-12-19');
  assert.equal(parseHumanDate('March 14, 2027'), '2027-03-14');
  assert.equal(parseHumanDate('18 February 2027, 7:00pm'), '2027-02-18');
  assert.equal(parseHumanDate('14/03/2027'), '2027-03-14');
  assert.equal(parseHumanDate('doors open late'), null);
});

test('parseHumanDate without a year picks the coming occurrence', () => {
  assert.equal(parseHumanDate('Sat 19 Dec', '2026-12-19'), '2026-12-19');
  assert.equal(parseHumanDate('Fri 8 Jan', '2026-12-19'), '2027-01-08');
  assert.equal(parseHumanDate('Thu 10 Dec', '2026-12-19'), '2026-12-10'); // just gone, not next year
});

test('parseTime reads 12- and 24-hour clocks', () => {
  assert.equal(parseTime('Doors 7pm'), '19:00');
  assert.equal(parseTime('7.30pm'), '19:30');
  assert.equal(parseTime('12:15 AM'), '00:15');
  assert.equal(parseTime('19:30'), '19:30');
  assert.equal(parseTime('all day'), null);
});
