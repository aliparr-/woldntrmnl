// TRMNL Serverless script (Node). Runs on every refresh, after TRMNL has
// polled events.json and before the markup renders.
//
// It picks the venue for this showing, chooses which of its events to list,
// and formats them. Rotation is a shuffled deck kept in saved state: every
// venue is shown once before any venue repeats.
//
// The markup decides how many events actually fit on the device. To let it do
// that without losing the far end of the calendar, every event carries a rank
// (`p`): the markup shows the lowest-ranked events it has room for, in date
// order. Ranks are dealt so that any cut-off still covers every month.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DEFAULT_MONTHS = 6;
const MAX_EVENTS = 120; // more than the largest screen can list
const ALWAYS_SHOW_NEXT = 2; // the soonest events are never left out

// Today's date in London as YYYY-MM-DD. Worked out from the UK clock-change
// rule rather than Intl, whose locale data differs between runtimes: summer
// time runs from 01:00 UTC on the last Sunday of March to the last of October.
function londonToday(now) {
  now = now || new Date();
  const lastSunday = (month) => {
    const day = new Date(Date.UTC(now.getUTCFullYear(), month + 1, 0, 1));
    return day.getTime() - day.getUTCDay() * 86400000;
  };
  const summer = now.getTime() >= lastSunday(2) && now.getTime() < lastSunday(9);
  return new Date(now.getTime() + (summer ? 3600000 : 0)).toISOString().slice(0, 10);
}

function parts(date) {
  const [y, m, d] = date.split('-').map(Number);
  return { y, m, d, weekday: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
}

function addMonths(date, months) {
  const { y, m, d } = parts(date);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const pad = (n) => String(n).padStart(2, '0');
  return `${first.getUTCFullYear()}-${pad(first.getUTCMonth() + 1)}-${pad(Math.min(d, lastDay))}`;
}

function daysBetween(a, b) {
  const utc = (date) => { const p = parts(date); return Date.UTC(p.y, p.m - 1, p.d); };
  return Math.round((utc(b) - utc(a)) / 86400000);
}

const shortDate = (date) => { const p = parts(date); return `${p.d} ${MONTHS[p.m - 1].slice(0, 3)}`; };

function shuffle(list) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** A multi-select arrives as an array, a comma-separated string, or nothing. */
function selectedIds(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(',');
  // TRMNL stores option values lower-cased with underscores; venue ids use hyphens.
  return list.map((v) => String(v).trim().toLowerCase().replace(/_/g, '-')).filter(Boolean);
}

/** Date column and trailing note for one event. */
function describe(event, today) {
  const start = parts(event.d);
  const end = event.e ? parts(event.e) : null;
  const notes = [];
  let when;

  if (!end) {
    when = `${DAYS[start.weekday]} ${start.d}`;
  } else if (event.d < today) {
    when = 'Now';
    notes.push(`to ${shortDate(event.e)}`);
  } else if (start.m === end.m && start.y === end.y) {
    when = `${start.d}–${end.d}`;
    const span = daysBetween(event.d, event.e) + 1;
    if (event.n && event.n < span) notes.push(`${event.n} dates`);
  } else {
    when = `${DAYS[start.weekday]} ${start.d}`;
    notes.push(`to ${shortDate(event.e)}`);
  }
  if (event.s) notes.push('sold out');
  return { when, note: notes.join(' · ') };
}

/**
 * Deal a rank to every event. The next few events come first, then one event
 * from each month, then the rest spread in proportion to how busy each month
 * is — so showing only the first K ranks gives an even sample of the calendar.
 */
function rank(events) {
  const byMonth = new Map();
  events.forEach((event, index) => {
    if (index < ALWAYS_SHOW_NEXT) {
      event.score = -1 + index / events.length;
      return;
    }
    if (!byMonth.has(event.month)) byMonth.set(event.month, []);
    byMonth.get(event.month).push(event);
  });
  for (const group of byMonth.values()) {
    shuffle(group).forEach((event, i) => {
      event.score = i === 0 ? Math.random() * 0.001 : (i + Math.random()) / group.length;
    });
  }
  events
    .slice()
    .sort((a, b) => a.score - b.score)
    .forEach((event, position) => { event.p = position; });
}

function run(input) {
  const trmnl = input.trmnl || {};
  const settings = (trmnl.plugin_settings && trmnl.plugin_settings.custom_fields_values) || {};
  const state = trmnl.state || {};
  const venues = Array.isArray(input.venues) ? input.venues : [];

  // No data (the fetch failed, or the file is not published yet): tell the
  // markup, which keeps the previous screen. Saved state is left untouched.
  if (!venues.length) return { has_data: false };

  const today = londonToday();
  const months = Math.min(6, Math.max(1, parseInt(settings.months_ahead, 10) || DEFAULT_MONTHS));
  const until = addMonths(today, months);
  const inWindow = (event) => event.d <= until && (event.e || event.d) >= today;

  const wanted = selectedIds(settings.venues);
  const eligible = venues
    .filter((venue) => !wanted.length || wanted.includes(venue.id))
    .filter((venue) => Array.isArray(venue.events) && venue.events.some(inWindow));
  if (!eligible.length) return { has_data: false };

  // Shuffled deck: deal from what is left of the last deck, reshuffle when empty.
  const ids = eligible.map((venue) => venue.id);
  let queue = (Array.isArray(state.queue) ? state.queue : []).filter((id) => ids.includes(id));
  if (!queue.length) {
    queue = shuffle(ids);
    if (queue.length > 1 && queue[0] === state.last) queue.push(queue.shift());
  }
  const venue = eligible.find((v) => v.id === queue[0]);
  queue = queue.slice(1);

  // Something already running is listed under today, ahead of what starts later.
  const shownFrom = (event) => (event.d < today ? today : event.d);
  const upcoming = venue.events
    .filter(inWindow)
    .sort((a, b) => (shownFrom(a) < shownFrom(b) ? -1 : shownFrom(a) > shownFrom(b) ? 1 : 0))
    .map((event) => {
      const from = shownFrom(event);
      const { when, note } = describe(event, today);
      return { month: from.slice(0, 7), m: MONTHS[parts(from).m - 1], d: when, t: event.t, x: note };
    });
  rank(upcoming);

  const events = upcoming
    .filter((event) => event.p < MAX_EVENTS)
    .map(({ m, d, t, x, p }) => (x ? { m, d, t, x, p } : { m, d, t, p }));

  const first = MONTHS[parts(today).m - 1].slice(0, 3);
  const last = MONTHS[parts(until).m - 1].slice(0, 3);
  return {
    has_data: true,
    venue: { id: venue.id, name: venue.name, area: venue.area || '' },
    events,
    total: upcoming.length,
    window_label: `${first} – ${last}`,
    updated_label: venue.updated ? shortDate(venue.updated) : '',
    stale: venue.updated ? daysBetween(venue.updated, today) > 3 : false,
    wide: settings.list_style === 'wide',
    trmnl_state: { queue, last: venue.id },
  };
}
