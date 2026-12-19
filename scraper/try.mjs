#!/usr/bin/env node
// Run one venue's source on its own and print a summary. For developing and
// repairing scrapers; nothing is written to disk.
//
//   node scraper/try.mjs <venue-id> [source-name] [--all]
//
// Without a source name the venue's first configured source is used.

import { VENUES, venueById } from './venues.mjs';
import { today, addMonths } from './lib/dates.mjs';

const args = process.argv.slice(2);
const showAll = args.includes('--all');
const [venueId, sourceName] = args.filter((a) => !a.startsWith('--'));

const venue = venueById(venueId);
if (!venue) {
  console.error(`Unknown venue "${venueId}". Known: ${VENUES.map((v) => v.id).join(', ')}`);
  process.exit(1);
}
const source = sourceName ? venue.sources.find((s) => s.use === sourceName) ?? { use: sourceName } : venue.sources[0];

const from = today();
const to = addMonths(from, 6);
const ctx = { from, to, options: source.options ?? {}, log: (msg) => console.error(`  · ${msg}`) };

const started = Date.now();
const { fetchEvents } = await import(`./sources/${source.use}.mjs`);
const events = await fetchEvents(venue, ctx);
const secs = ((Date.now() - started) / 1000).toFixed(1);

const bad = events.filter((e) => !e.title || !/^\d{4}-\d{2}-\d{2}$/.test(e.date || ''));
const outside = events.filter((e) => e.date < from || e.date > to);
const dates = events.map((e) => e.date).filter(Boolean).sort();
const count = (key) => {
  const c = {};
  for (const e of events) c[e[key] ?? '(none)'] = (c[e[key] ?? '(none)'] || 0) + 1;
  return Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, n]) => `${k}×${n}`).join(', ');
};
const byMonth = {};
for (const d of dates) byMonth[d.slice(0, 7)] = (byMonth[d.slice(0, 7)] || 0) + 1;

console.log(`${venue.name} via ${source.use}: ${events.length} events in ${secs}s (window ${from} → ${to})`);
console.log(`  dates ${dates[0]} → ${dates.at(-1)} | per month: ${Object.entries(byMonth).map(([m, n]) => `${m}:${n}`).join(' ')}`);
console.log(`  invalid: ${bad.length} | outside window: ${outside.length} | with time: ${events.filter((e) => e.time).length} | with url: ${events.filter((e) => e.url).length}`);
console.log(`  categories: ${count('category')}`);
console.log(`  spaces: ${count('space')}`);
console.log(`  status: ${count('status')}`);

const sorted = [...events].sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
const sample = showAll ? sorted : [...sorted.slice(0, 8), ...sorted.slice(-4)];
for (const e of sample) {
  const range = e.endDate ? `${e.date}→${e.endDate}` : e.date;
  console.log(`  ${range} ${e.time ?? '--:--'}  ${String(e.title).slice(0, 60).padEnd(60)} ${[e.category, e.space, e.status].filter(Boolean).join(' | ')}`);
}
if (bad.length) console.log('  first invalid:', JSON.stringify(bad[0]));
