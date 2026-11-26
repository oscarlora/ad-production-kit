#!/usr/bin/env node
// render-html.mjs — a static ad laid out in code (an HTML page) → its PNG, in a headless browser.
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { die, parseArgs, usage } from './lib/catalog.mjs';
import { launchBrowser } from './lib/web.mjs';

const HELP = `render-html.mjs — an ad laid out as an HTML page → PNG

  node tools/render-html.mjs <page.html> --out <ad.png> [--size 1080x1350] [--scale 1] [--query "v=V2"]
    --size    the page's viewport in CSS px (default 1080x1350, 4:5)
    --scale   pixels per CSS px (2 doubles the PNG's resolution)
    --query   appended to the page's URL, for one page that draws several versions`;

const args = parseArgs(process.argv.slice(2), { help: HELP });
const page = args._[0];
if (!page || !args.out) usage(HELP);
const [width, height] = String(args.size || '1080x1350').split('x').map(Number);
if (!width || !height) die('--size is <width>x<height>, e.g. 1080x1350');

const browser = await launchBrowser() || die('no browser: install Google Chrome');
try {
  const tab = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: Number(args.scale || 1) });
  const url = pathToFileURL(resolve(page)).href + (args.query ? `?${args.query}` : '');
  await tab.goto(url, { waitUntil: 'networkidle' });
  await tab.evaluate(() => document.fonts.ready);
  mkdirSync(dirname(resolve(args.out)), { recursive: true });
  await tab.screenshot({ path: resolve(args.out) });
  console.log('Saved: ' + args.out);
} finally { await browser.close(); }
