// Builds the page TRMNL would screenshot: the plugin's Liquid markup filled with
// the serverless script's output and wrapped in the framework's screen and view.
// Used by the preview script and the layout tests.

import { readFile } from 'node:fs/promises';
import { Liquid } from 'liquidjs';

const ROOT = new URL('../..', import.meta.url);
const SRC = new URL('plugin/src/', ROOT);

export const DEVICES = {
  og: { label: 'TRMNL OG', width: 800, height: 480, classes: 'screen--og_png screen--md screen--density-1x screen--1bit' },
  x: { label: 'TRMNL X', width: 1872, height: 1404, classes: 'screen--v2 screen--lg screen--density-2x screen--4bit' },
};

// A mashup wrapper and how many copies of the view fill it.
export const LAYOUTS = {
  full: { copies: 1 },
  half_horizontal: { mashup: 'mashup--1Tx1B', copies: 2 },
  half_vertical: { mashup: 'mashup--1Lx1R', copies: 2 },
  quadrant: { mashup: 'mashup--2x2', copies: 4 },
};

/** Load the serverless script exactly as written and return its run(). */
export async function loadTransform() {
  const source = await readFile(new URL('transform.js', SRC), 'utf8');
  return new Function(`${source}\nreturn run;`)();
}

export async function frameworkVersion() {
  const settings = await readFile(new URL('settings.yml', SRC), 'utf8');
  return settings.match(/^framework_version:\s*(\S+)/m)?.[1] ?? 'latest';
}

/** The complete page TRMNL would screenshot for one layout. */
export async function renderPage({ variables, layout, device, version }) {
  const engine = new Liquid();
  const shared = await readFile(new URL('shared.liquid', SRC), 'utf8');
  const markup = await readFile(new URL(`${layout}.liquid`, SRC), 'utf8');
  const view = await engine.parseAndRender(shared + markup, variables);

  const { mashup, copies } = LAYOUTS[layout];
  const views = Array.from({ length: copies }, () => `<div class="view view--${layout}">${view}</div>`).join('\n');
  const body = mashup ? `<div class="mashup ${mashup}">${views}</div>` : views;
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <link rel="stylesheet" href="https://trmnl.com/css/${version}/plugins.css">
  <script src="https://trmnl.com/js/${version}/plugins.js"></script>
  <style>html, body { margin: 0; }</style>
</head>
<body class="environment trmnl">
  <div class="screen ${DEVICES[device].classes}">
${body}
  </div>
</body>
</html>`;
}
