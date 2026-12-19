#!/usr/bin/env node
// Bundle plugin/src into the ZIP that TRMNL imports
// (Plugins → Private Plugin → Import new).
//
//   node scripts/package-plugin.mjs [--url https://…/events.json] [--out dist/whats-on.zip]
//
// --url overrides the polling_url in settings.yml for this archive only.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { zip } from './lib/zip.mjs';

const SOURCE = join(dirname(fileURLToPath(import.meta.url)), '..', 'plugin', 'src');

// The order TRMNL's own exports use. settings.yml is the only file it requires.
const FILES = ['settings.yml', 'full.liquid', 'half_horizontal.liquid', 'half_vertical.liquid', 'quadrant.liquid', 'shared.liquid', 'transform.js'];
const MAX_FILE_BYTES = 100 * 1024; // TRMNL's limit for each file in an archive

const { values: args } = parseArgs({
  options: {
    url: { type: 'string' },
    out: { type: 'string', default: 'dist/whats-on.zip' },
  },
});

if (args.url !== undefined && !/^https:\/\/\S+$/.test(args.url)) {
  console.error('--url must be an https:// address');
  process.exit(1);
}

const files = [];
for (const name of FILES) {
  let data = await readFile(join(SOURCE, name));
  if (name === 'settings.yml') {
    let text = data.toString('utf8');
    if (args.url) {
      if (!/^polling_url: .*$/m.test(text)) throw new Error('settings.yml has no polling_url line');
      text = text.replace(/^polling_url: .*$/m, () => `polling_url: ${args.url}`);
      data = Buffer.from(text);
    }
    console.log(`polling_url: ${text.match(/^polling_url: (.*)$/m)?.[1] ?? '(none)'}`);
  }
  if (data.length > MAX_FILE_BYTES) throw new Error(`${name} is ${data.length} bytes; TRMNL accepts at most ${MAX_FILE_BYTES}`);
  files.push({ name, data });
}

const archive = zip(files);
await mkdir(dirname(args.out), { recursive: true });
await writeFile(args.out, archive);
console.log(`${args.out} — ${files.length} files, ${archive.length} bytes`);
