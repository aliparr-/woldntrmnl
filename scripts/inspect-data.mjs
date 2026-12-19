#!/usr/bin/env node
// Maintenance aid: show where a page keeps embedded JSON (script tags and data- attributes).
//   node scripts/inspect-data.mjs <url>
import { getText, cheerio } from '../scraper/lib/http.mjs';
const url = process.argv[2];
const html = await getText(url);
const $ = cheerio.load(html);
console.log(`${html.length} bytes`);
$('script').each((i, s) => {
  const body = $(s).html() || '';
  if (body.length < 1500) return;
  const attrs = Object.entries(s.attribs).map(([k, v]) => `${k}=${String(v).slice(0, 40)}`).join(' ');
  console.log(`script #${i} [${attrs}] ${body.length} chars: ${body.slice(0, 160).replace(/\s+/g, ' ')}`);
});
$('*').each((_, el) => {
  for (const [k, v] of Object.entries(el.attribs || {})) {
    if (v.length > 1500 && !v.startsWith('data:')) console.log(`<${el.name} ${k}> ${v.length} chars: ${v.slice(0, 160)}`);
  }
});
