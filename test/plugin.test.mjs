import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Liquid } from 'liquidjs';
import { VENUES } from '../scraper/venues.mjs';
import { LAYOUTS } from '../scripts/lib/render.mjs';

const src = (name) => readFile(new URL(`../plugin/src/${name}`, import.meta.url), 'utf8');
const NAMED = { quot: '"', apos: "'", lt: '<', gt: '>', amp: '&' };
const decodeEntities = (text) => text.replace(/&(?:#(\d+)|(\w+));/g, (_, code, name) => (code ? String.fromCharCode(code) : NAMED[name]));
const render = async (layout, variables) => new Liquid().parseAndRender((await src('shared.liquid')) + (await src(`${layout}.liquid`)), variables);

test('the venue picker in settings.yml offers exactly the scraped venues', async () => {
  const settings = await src('settings.yml');
  const options = settings.slice(settings.indexOf('keyname: venues')).match(/^  - .+: (\S+)$/gm).map((line) => line.split(': ').at(-1));
  assert.deepEqual(options, VENUES.map((v) => v.id));
});

test('settings.yml stays inside the limits TRMNL enforces on import', async () => {
  const settings = await src('settings.yml');
  const description = settings.match(/^description: (.*)$/m)[1];
  assert.ok(description.length <= 35, `description is ${description.length} characters; TRMNL allows 35`);
});

test('every venue has a unique id and at least one source module that exists', async () => {
  assert.equal(new Set(VENUES.map((v) => v.id)).size, VENUES.length);
  for (const venue of VENUES) {
    assert.ok(venue.sources.length, venue.id);
    for (const source of venue.sources) await import(`../scraper/sources/${source.use}.mjs`);
  }
});

test('each layout carries the events to the page safely escaped', async () => {
  const events = [{ m: 'March', d: 'Sat 14', t: 'Tom & Jerry "Live" <script>alert(1)</script>', p: 0 }];
  const variables = { has_data: true, venue: { name: 'R&B <Hall>', area: 'Camden' }, events, total: 1, window_label: 'Dec – Jun' };
  for (const layout of Object.keys(LAYOUTS)) {
    const html = await render(layout, variables);
    assert.ok(html.includes('R&amp;B &lt;Hall&gt;'), layout);
    assert.ok(!html.includes('<script>alert(1)'), layout);
    const attribute = html.match(/data-events="([^"]*)"/)[1];
    assert.deepEqual(JSON.parse(decodeEntities(attribute)), events, layout);
  }
});

test('with no data each layout asks TRMNL to keep the previous screen', async () => {
  for (const layout of Object.keys(LAYOUTS)) {
    const html = await render(layout, { has_data: false });
    assert.ok(html.includes('window.TRMNL_SKIP_SCREEN_GENERATION = true'), layout);
    assert.ok(!html.includes('data-wo '), layout);
  }
});
