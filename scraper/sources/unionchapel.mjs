// Union Chapel (Islington) — https://unionchapel.org.uk/whats-on
//
// One server-rendered page holds the whole programme: about 120 cards, one
// per performance, in no useful order. There is no pagination and no JSON;
// the page sorts and filters in the browser (Isotope) using attributes on the
// cards, and those attributes are what is read here. One request per run.
//
// Card (`#items .item`) → event
//   data-chron="2027-01-08 00:00:00"  date (the site's sort key; the time part
//                                     is always zero)
//   .card-title                       title. Editors sometimes append the date
//                                     to tell nights apart ('Jake Bugg 25 FEB')
//   .card-top                         free-text strapline: usually the promoter
//                                     or supports, but also 'SOLD OUT' /
//                                     'CANCELLED' → status, and 'Union Chapel
//                                     Bar' → space (otherwise the chapel itself)
//   class "cla-N"                     event type → category. The labels come
//                                     from the "Event type" filter:
//                                     [data-filter-group="event"]
//                                     a[data-filter-value=".cla-2"] is 'Concert'
//   a[href*="/whats-on/"]             url of the event page
//   a.btn-primary ("Book now")        Gigantic links end in the date and doors
//                                     time, …/london-union-chapel/2027-01-08-19-00
//                                     (sometimes plus -<id>) → time. Other
//                                     ticket sellers' links carry no time.

import { getDom } from '../lib/http.mjs';
import { parseHumanDate, parseIso, parseTime } from '../lib/dates.mjs';

const LISTING = 'https://unionchapel.org.uk/whats-on';
const BAR = 'Union Chapel Bar';

const STATUS = [
  [/sold[ -]?out/i, 'soldout'],
  [/cancell?ed/i, 'cancelled'],
  [/postponed/i, 'postponed'],
];
// Status words tacked onto a title: 'Show - SOLD OUT', 'Show (Rescheduled)'.
const STATUS_TAIL = /[\s:|(–-]*(?:sold[ -]?out|cancell?ed|postponed|rescheduled)\)?$/i;

const clean = (text) => text.replace(/\s+/g, ' ').trim();

/** 'Jake Bugg 25 FEB' on a card dated 25 Feb → 'Jake Bugg'. */
function withoutOwnDate(title, date) {
  const dated = title.match(/^(.+?) (\d{1,2}(?:st|nd|rd|th)? [a-z]{3,9})$/i);
  return dated && parseHumanDate(dated[2], date) === date ? dated[1] : title;
}

// A rescheduled show can keep its old booking link, so the time in the link
// only counts when its date is the card's date.
function doorsTime(href, date) {
  const m = href?.trim().match(/\/(\d{4}-\d{2}-\d{2})-(\d{2})-(\d{2})(?:-\d+)?$/);
  return m && m[1] === date ? parseTime(`${m[2]}:${m[3]}`) : null;
}

/** The "Event type" filter's options by the card class they select: 'cla-2' → 'Concert'. */
function eventTypes($) {
  const types = new Map();
  $('[data-filter-group="event"] [data-filter-value^="."]').each((_, option) => {
    types.set(option.attribs['data-filter-value'].slice(1), clean($(option).text()));
  });
  return types;
}

function readCard($item, types) {
  const date = parseIso($item.attr('data-chron'))?.date;
  const href = $item.find('a[href*="/whats-on/"]').attr('href');
  const rawTitle = clean($item.find('.card-title').first().text());
  const title = rawTitle.replace(STATUS_TAIL, '');
  if (!date || !href || !title) return null;

  const strapline = clean($item.find('.card-top').text());
  const announced = `${strapline} ${rawTitle.slice(title.length)}`;
  const status = STATUS.find(([pattern]) => pattern.test(announced))?.[1];
  const time = doorsTime($item.find('a.btn-primary').attr('href'), date);
  const category = $item.attr('class').split(/\s+/).map((name) => types.get(name)).find(Boolean);
  return {
    title: withoutOwnDate(title, date),
    date,
    ...(time && { time }),
    ...(category && { category }),
    ...(/union chapel bar/i.test(strapline) && { space: BAR }),
    ...(status && { status }),
    url: new URL(href, LISTING).href,
  };
}

export async function fetchEvents(venue, ctx) {
  const $ = await getDom(LISTING);
  const types = eventTypes($);
  if (!types.size) ctx.log('no "Event type" filter on the page; events will have no category');

  const items = $('#items .item').toArray();
  const events = items.map((item) => readCard($(item), types)).filter(Boolean);
  if (!events.length) {
    throw new Error(`unionchapel: ${items.length} cards on ${LISTING}, none with a title, link and data-chron date; markup changed?`);
  }
  if (events.length < items.length) ctx.log(`skipped ${items.length - events.length} cards without a title, link or date`);

  return events.filter((event) => event.date >= ctx.from && event.date <= ctx.to);
}
