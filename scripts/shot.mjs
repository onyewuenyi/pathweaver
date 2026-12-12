// Visual check: loads the dev server in headless Chrome, optionally runs steps, saves a PNG.
//   node scripts/shot.mjs --out /path/x.png [--url http://localhost:5199] [--w 1600 --h 1000]
//                         [--wait 3500] [--eval "js"] [--after 800] [--dpr 1]
import { chromium } from 'playwright-core';

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : def;
};
const out = arg('out');
const url = arg('url', 'http://localhost:5199/');
const w = Number(arg('w', 1600));
const h = Number(arg('h', 1000));

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: Number(arg('dpr', 1)) });
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') console.log(`[${m.type()}]`, m.text().slice(0, 1500));
});
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(url, { waitUntil: 'load' });
await page.waitForTimeout(Number(arg('wait', 3500)));
const script = arg('script');
if (script) {
  // --script file.mjs : default export async (page, shot) => {...} for real mouse/keyboard flows
  const mod = await import(script);
  await mod.default(page, (path) => page.screenshot({ path }));
}
const code = arg('eval');
if (code) {
  const r = await page.evaluate(`(async () => { ${code} })()`);
  if (r !== undefined) console.log('[eval]', JSON.stringify(r));
  await page.waitForTimeout(Number(arg('after', 900)));
}
if (out) await page.screenshot({ path: out });
await browser.close();
