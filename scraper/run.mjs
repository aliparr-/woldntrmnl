#!/usr/bin/env node
// Collect every venue's listings into one JSON file for the TRMNL plugin.
//
//   node scraper/run.mjs [--only id,id] [--out public/events.json] [--months 6]
//
// A venue whose sources all fail keeps the events from the previous run (minus
// anything now in the past) and is flagged `stale`, so one broken site never
// blanks the display. Exits non-zero only when no venue has any events.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';

import { VENUES } from './venues.mjs';
import { normalize } from './lib/normalize.mjs';
import { today, addMonths } from './lib/dates.mjs';
import { MissingKeyError } from './sources/ticketmaster.mjs';

const { values: args } = parseArgs({
  options: {
    only: { type: 'string' },
    out: { type: 'string', default: 'public/events.json' },
    months: { type: 'string', default: '6' },
  },
});

const from = today();
const to = addMonths(from, Number(args.months));
const window = { from, to };

async function readPrevious(path) {
  try {
    const previous = JSON.parse(await readFile(path, 'utf8'));
    return new Map(previous.venues.map((v) => [v.id, v]));
  } catch {
    return new Map();
  }
}

/** Try each configured source in turn; the first to yield events wins. */
async function collect(venue) {
  const problems = [];
  for (const source of venue.sources) {
    const log = (msg) => console.error(`  [${venue.id}/${source.use}] ${msg}`);
    try {
      const { fetchEvents } = await import(`./sources/${source.use}.mjs`);
      const raw = await fetchEvents(venue, { ...window, options: source.options ?? {}, log });
      // A source may carry its own filters, replacing the venue's.
      const rules = { ...venue, only: source.only ?? venue.only, skip: source.skip ?? venue.skip };
      const events = normalize(raw, rules, window);
      if (events.length) return { events, source: source.use, problems };
      problems.push(`${source.use}: no events`);
    } catch (err) {
      problems.push(err instanceof MissingKeyError ? `${source.use}: needs TICKETMASTER_API_KEY` : `${source.use}: ${err.message}`);
    }
  }
  return { events: null, problems };
}

const previous = await readPrevious(args.out);
const wanted = args.only ? new Set(args.only.split(',')) : null;

const venues = await Promise.all(
  VENUES.map(async (venue) => {
    const base = { id: venue.id, name: venue.name, area: venue.area };
    const before = previous.get(venue.id);
    if (wanted && !wanted.has(venue.id)) return before ?? { ...base, events: [] };

    const { events, source, problems } = await collect(venue);
    if (events) return { ...base, updated: from, source, events };

    // Fall back to what we had, without events that have since finished.
    const kept = (before?.events ?? []).filter((e) => (e.e ?? e.d) >= from);
    return { ...base, updated: before?.updated, source: before?.source, stale: true, problem: problems.join('; '), events: kept };
  }),
);

const output = { generated: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), window, venues };
await mkdir(dirname(args.out), { recursive: true });
await writeFile(args.out, `${JSON.stringify(output)}\n`);

console.log(`\n${args.out} — window ${from} → ${to}`);
for (const v of venues) {
  const state = v.stale ? `STALE (${v.problem})` : `via ${v.source ?? '-'}`;
  const span = v.events.length ? `${v.events[0].d} → ${v.events.at(-1).d}` : '';
  console.log(`  ${v.name.padEnd(27)} ${String(v.events.length).padStart(4)} events  ${span.padEnd(24)} ${state}`);
}

// On GitHub Actions, flag venues that did not update so the run shows a warning.
if (process.env.GITHUB_ACTIONS) {
  const oneLine = (text) => String(text).replace(/[\r\n%]+/g, ' ');
  for (const v of venues.filter((v) => v.stale)) {
    console.log(`::warning title=Listings not updated::${oneLine(v.name)} — ${oneLine(v.problem)}`);
  }
}

const withEvents = venues.filter((v) => v.events.length).length;
console.log(`\n${withEvents} of ${venues.length} venues have events.`);
if (!withEvents) process.exit(1);
