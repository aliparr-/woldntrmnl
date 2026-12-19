// Small polite HTTP helper shared by every source.
//
// Requests say plainly that they come from a script, and each host is fetched
// one request at a time with a pause in between, so a full run is a slow
// click-through rather than a burst.

import * as cheerio from 'cheerio';

const USER_AGENT = "venue-listings/1.0 (personal what's-on display; one visit a day)";

const PAUSE_MS = 400;
// Longer gaps: hereldn.com asks for one in robots.txt (Crawl-delay); Songkick
// is a listings service rather than a venue, so it is read more slowly still.
const HOST_PAUSE_MS = { 'hereldn.com': 3000, 'www.songkick.com': 3000 };
const TIMEOUT_MS = 30_000;
const RETRIES = 2;

const lastHit = new Map(); // host -> promise that resolves when the host is free

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function takeTurn(host) {
  const previous = lastHit.get(host) ?? Promise.resolve();
  let release;
  const mine = new Promise((r) => (release = r));
  lastHit.set(host, previous.then(() => mine));
  await previous;
  return () => setTimeout(release, HOST_PAUSE_MS[host] ?? PAUSE_MS);
}

export class HttpError extends Error {
  constructor(status, url) {
    super(`HTTP ${status} for ${url}`);
    this.status = status;
    this.url = url;
  }
}

async function request(url, { headers = {}, accept, method = 'GET', body } = {}) {
  const host = new URL(url).host;
  let lastError;
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    const done = await takeTurn(host);
    try {
      const res = await fetch(url, {
        method,
        body,
        redirect: 'follow',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          'user-agent': USER_AGENT,
          'accept-language': 'en-GB,en;q=0.9',
          accept: accept ?? 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
          ...headers,
        },
      });
      if (res.ok) return res;
      lastError = new HttpError(res.status, url);
      // Client errors will not improve on retry (429 is the exception).
      if (res.status < 500 && res.status !== 429) throw lastError;
    } catch (err) {
      lastError = err;
      if (err instanceof HttpError && err.status < 500 && err.status !== 429) throw err;
    } finally {
      done();
    }
    await sleep(1500 * (attempt + 1));
  }
  throw lastError;
}

export async function getText(url, opts) {
  return (await request(url, opts)).text();
}

export async function getJson(url, opts = {}) {
  const res = await request(url, { accept: 'application/json', ...opts });
  return res.json();
}

/** Fetch a page and hand back a cheerio document. */
export async function getDom(url, opts) {
  return cheerio.load(await getText(url, opts));
}

export { cheerio };
