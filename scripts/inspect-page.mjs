#!/usr/bin/env node
// Maintenance aid for when a venue redesigns its site and a scraper breaks.
//
//   node scripts/inspect-page.mjs <url> [href-substring] [cards-to-print]
//
// Prints the most common link patterns on the page, then the simplified HTML
// of the listing "card" around the first links matching the substring.

import { getText, cheerio } from '../scraper/lib/http.mjs';

const [url, needle, countArg] = process.argv.slice(2);
if (!url) {
  console.error('usage: node scripts/inspect-page.mjs <url> [href-substring] [cards-to-print]');
  process.exit(1);
}

const html = await getText(url);
const $ = cheerio.load(html);
console.log(`${html.length} bytes | <title> ${$('title').first().text().trim().slice(0, 80)}`);

const patterns = new Map();
$('a[href]').each((_, a) => {
  const href = ($(a).attr('href') || '').replace(/^https?:\/\/[^/]+/, '').split(/[?#]/)[0];
  if (href.startsWith('data:')) return;
  const parts = href.split('/').filter(Boolean);
  if (parts.length < 2) return;
  const key = `/${parts.slice(0, -1).join('/')}/*`.slice(0, 70);
  patterns.set(key, (patterns.get(key) || 0) + 1);
});
console.log('link patterns:');
for (const [k, n] of [...patterns].sort((a, b) => b[1] - a[1]).slice(0, 10)) console.log(`  ${String(n).padStart(4)}  ${k}`);

const ld = $('script[type="application/ld+json"]').length;
const next = $('#__NEXT_DATA__').length;
console.log(`ld+json blocks: ${ld} | __NEXT_DATA__: ${next} | <time> tags: ${$('time').length}`);

if (!needle) process.exit(0);

function simplify(el) {
  const clone = $(el).clone();
  clone.find('script,style,svg,noscript,picture,source').remove();
  clone.find('*').each((_, n) => {
    for (const name of Object.keys(n.attribs || {})) {
      const keep = ['class', 'href', 'datetime', 'content', 'itemprop'].includes(name) || name.startsWith('data-');
      if (!keep) $(n).removeAttr(name);
      else if (n.attribs[name].length > 110) $(n).attr(name, `${n.attribs[name].slice(0, 110)}…`);
    }
  });
  return $.html(clone).replace(/\s*\n\s*/g, '\n').replace(/\n{2,}/g, '\n');
}

// Climb from a matching link to the largest ancestor that still holds only that one event.
const links = $(`a[href*="${needle}"]`)
  .toArray()
  .filter((a) => $(a).closest('header, nav, footer').length === 0)
  .filter((a) => !url.endsWith($(a).attr('href').replace(/^https?:\/\/[^/]+/, '')));
console.log(`\n${links.length} links contain "${needle}"`);
const seen = new Set();
let printed = 0;
for (const a of links) {
  const href = $(a).attr('href');
  let card = a;
  while (card.parent && card.parent.type === 'tag') {
    const hrefs = new Set($(card.parent).find(`a[href*="${needle}"]`).toArray().map((x) => $(x).attr('href')));
    if (hrefs.size > 1) break;
    card = card.parent;
  }
  if (seen.has(card)) continue;
  seen.add(card);
  console.log(`\n--- card for ${href}\n${simplify(card).slice(0, 1800)}`);
  if (++printed >= Number(countArg || 2)) break;
}
