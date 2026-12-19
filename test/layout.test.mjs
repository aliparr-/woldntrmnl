// Loads the real markup with the TRMNL framework in headless Chromium and checks
// that the list fits every device and layout. Skipped when Chromium is not
// installed (npx playwright install chromium) or trmnl.com cannot be reached.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DEVICES, LAYOUTS, frameworkVersion, loadTransform, renderPage } from '../scripts/lib/render.mjs';
import { addDays, today } from '../scraper/lib/dates.mjs';

const run = await loadTransform();
const version = await frameworkVersion();
const now = today();

/** A venue with `count` events spread evenly over the next 170 days. */
function variablesFor(count, settings = {}) {
  const events = Array.from({ length: count }, (_, i) => {
    const event = { t: `Event number ${i + 1} with a fairly long descriptive title`, d: addDays(now, Math.floor((i * 170) / count) + 1) };
    if (i % 7 === 3) event.s = 1;
    if (i % 9 === 4) event.e = addDays(event.d, 40);
    return event;
  });
  const venues = [{ id: 'test', name: 'A Venue With Quite A Long Name', area: 'Tottenham Court Road', updated: now, events }];
  return run({ venues, trmnl: { plugin_settings: { custom_fields_values: settings }, state: {} } });
}

let browser;
let unavailable;
before(async () => {
  try {
    const { chromium } = await import('playwright');
    browser = await chromium.launch();
    const res = await fetch(`https://trmnl.com/css/${version}/plugins.css`, { method: 'HEAD', signal: AbortSignal.timeout(10_000) });
    if (!res.ok) unavailable = `framework stylesheet answered ${res.status}`;
  } catch (err) {
    unavailable = err.message.split('\n')[0];
  }
});
after(() => browser?.close());

/** What ended up on screen, measured in the page. */
async function inspect(variables, layout, device) {
  const page = await browser.newPage({ viewport: { width: DEVICES[device].width, height: DEVICES[device].height } });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.setContent(await renderPage({ variables, layout, device, version }), { waitUntil: 'load' });
  await page.waitForFunction(() => window.TRMNL_PLUGINS_READY === true, null, { timeout: 20_000 });
  const views = await page.evaluate(() =>
    [...document.querySelectorAll('.view')].map((view) => {
      const list = view.querySelector('.wo-list').getBoundingClientRect();
      const boxes = [...view.querySelectorAll('.wo-row, .wo-month')].map((el) => el.getBoundingClientRect());
      const titles = [...view.querySelectorAll('.wo-what')];
      return {
        rows: view.querySelectorAll('.wo-row').length,
        titles: titles.map((el) => el.textContent),
        months: [...new Set([...view.querySelectorAll('.wo-month')].map((el) => el.textContent))],
        columns: view.querySelectorAll('.wo-col').length,
        emptyColumns: [...view.querySelectorAll('.wo-col')].filter((col) => !col.children.length).length,
        overflowY: Math.max(0, ...boxes.map((b) => b.bottom - list.bottom)),
        overflowX: Math.max(0, ...boxes.map((b) => b.right - list.right)),
        // a title may be cut short with an ellipsis, but must not spill out of its row
        spill: Math.max(0, ...titles.map((el) => el.getBoundingClientRect().right - el.parentElement.getBoundingClientRect().right)),
        unusedHeight: list.bottom - Math.max(list.top, ...boxes.map((b) => b.bottom)),
        rowHeight: boxes.length ? boxes.at(-1).height : 0,
        count: view.querySelector('[data-wo-count]').textContent,
      };
    }),
  );
  await page.close();
  return { views, errors };
}

for (const device of Object.keys(DEVICES)) {
  for (const layout of Object.keys(LAYOUTS)) {
    for (const count of [6, 30, 200]) {
      test(`${DEVICES[device].label}, ${layout}, ${count} events: the list fits`, async (t) => {
        if (unavailable) return t.skip(unavailable);
        const variables = variablesFor(count);
        const { views, errors } = await inspect(variables, layout, device);

        assert.deepEqual(errors, []);
        assert.equal(views.length, LAYOUTS[layout].copies);
        for (const view of views) {
          assert.ok(view.rows > 0, 'at least one event is shown');
          assert.ok(view.overflowY <= 0.5, `rows run ${view.overflowY}px past the bottom`);
          assert.ok(view.overflowX <= 0.5, `rows run ${view.overflowX}px past the right edge`);
          assert.ok(view.spill <= 0.5, `a title spills ${view.spill}px out of its row`);
          assert.equal(view.emptyColumns, 0);

          // What is shown is a subset of the events, still in date order.
          const order = variables.events.map((e) => e.t);
          const positions = view.titles.map((title) => order.indexOf(title));
          assert.ok(positions.every((p) => p >= 0));
          assert.deepEqual(positions, [...positions].sort((a, b) => a - b));

          if (view.rows < variables.total) {
            assert.equal(view.count, `${view.rows} of ${variables.total} events`);
            // Events were left out, so the space should be used: no room for two more rows.
            assert.ok(view.unusedHeight < view.rowHeight * 3, `${view.unusedHeight}px left unused`);
          } else {
            assert.equal(view.count, `${variables.total} events`);
          }
        }
        // The full screen has month headings, and no month of the calendar goes missing.
        if (layout === 'full') {
          const expected = [...new Set(variables.events.map((e) => e.m.toUpperCase()))];
          assert.deepEqual(views[0].months.map((m) => m.toUpperCase()), expected);
        }
      });
    }
  }
}

test('"Longer titles" trades events for wider columns', async (t) => {
  if (unavailable) return t.skip(unavailable);
  const compact = (await inspect(variablesFor(200), 'full', 'og')).views[0];
  const wide = (await inspect(variablesFor(200, { list_style: 'wide' }), 'full', 'og')).views[0];
  assert.ok(wide.columns < compact.columns, `${wide.columns} columns against ${compact.columns}`);
  assert.ok(wide.rows > 0 && wide.rows < compact.rows);
  assert.ok(wide.overflowY <= 0.5 && wide.overflowX <= 0.5 && wide.spill <= 0.5);
});
