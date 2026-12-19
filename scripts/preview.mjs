#!/usr/bin/env node
// Render the plugin locally, the way TRMNL does: run the serverless script on
// public/events.json, fill the Liquid markup, load it with the TRMNL framework
// in headless Chromium, and save a PNG per layout into preview/.
//
//   node scripts/preview.mjs [--venue id] [--device og|x] [--layout full|half_horizontal|half_vertical|quadrant|all]
//                            [--months 6] [--wide] [--html]
//
// Needs Chromium for Playwright once:  npx playwright install chromium

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';

import { DEVICES, LAYOUTS, frameworkVersion, loadTransform, renderPage } from './lib/render.mjs';

const ROOT = new URL('..', import.meta.url);
const OUT = new URL('preview/', ROOT);

const { values: args } = parseArgs({
  options: {
    venue: { type: 'string' },
    device: { type: 'string', default: 'og' },
    layout: { type: 'string', default: 'full' },
    months: { type: 'string', default: '6' },
    wide: { type: 'boolean', default: false },
    html: { type: 'boolean', default: false },
  },
});

const data = JSON.parse(await readFile(new URL('public/events.json', ROOT), 'utf8'));
const run = await loadTransform();
const variables = run({
  ...data,
  trmnl: {
    plugin_settings: { instance_name: "What's On", custom_fields_values: { months_ahead: args.months, venues: args.venue ?? '', list_style: args.wide ? 'wide' : 'compact' } },
    state: {},
  },
});
if (variables.has_data) console.log(`${variables.venue.name}: ${variables.total} events in window, ${variables.events.length} sent to the markup`);
else console.log('The serverless script returned no data — rendering the empty state.');

const version = await frameworkVersion();
const layouts = args.layout === 'all' ? Object.keys(LAYOUTS) : [args.layout];
const devices = args.device === 'all' ? Object.keys(DEVICES) : [args.device];
await mkdir(OUT, { recursive: true });

const browser = await chromium.launch();
for (const device of devices) {
  for (const layout of layouts) {
    const html = await renderPage({ variables, layout, device, version });
    const name = `${variables.venue?.id ?? 'empty'}-${device}-${layout}${args.wide ? '-wide' : ''}`;
    if (args.html) await writeFile(new URL(`${name}.html`, OUT), html);

    const { width, height } = DEVICES[device];
    const page = await browser.newPage({ viewport: { width, height } });
    page.on('pageerror', (err) => console.error(`  page error: ${err.message}`));
    await page.setContent(html, { waitUntil: 'load' });
    await page.waitForFunction(() => window.TRMNL_PLUGINS_READY === true, null, { timeout: 20_000 });
    const shown = await page.evaluate(() => document.querySelector('[data-wo-count]')?.textContent ?? '');
    await page.screenshot({ path: new URL(`${name}.png`, OUT).pathname });
    await page.close();
    console.log(`  preview/${name}.png  (${shown})`);
  }
}
await browser.close();
