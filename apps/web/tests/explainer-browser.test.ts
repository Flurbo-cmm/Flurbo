import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

// The explainer renders as a reading page: one headline, its tables and references, no sideways scroll, no dashes.
const skip = !process.env.FLURBO_TEST_PLAYWRIGHT;

test('the combinatorial markets explainer reads on desktop and phone', { skip }, async () => {
  const { chromium } = await import(pathToFileURL(process.env.FLURBO_TEST_PLAYWRIGHT!).href);
  const browser = await chromium.launch({ headless: true, executablePath: process.env.FLURBO_TEST_BROWSER });
  try {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 700 }]) {
      const page = await browser.newPage({ viewport }), errors: string[] = [];
      page.on('pageerror', (error: Error) => errors.push(error.message));
      await page.route('**/*', async (route: any) => {
        const path = new URL(route.request().url()).pathname;
        if (path === '/api/auth/session') return route.fulfill({ json: { session: null } });
        if (path.startsWith('/api/')) return route.fulfill({ status: 503, json: { error: 'Not used' } });
        const file = path.startsWith('/assets/') ? path.slice(1) : 'index.html';
        return route.fulfill({ body: await readFile(new URL('../dist/' + file, import.meta.url)), contentType: file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.woff2') ? 'font/woff2' : 'text/html' });
      });
      await page.goto('https://flurbo.tech/combinatorial-information-markets');
      await page.getByRole('heading', { level: 1, name: 'Combinatorial information markets', exact: true }).waitFor();
      assert.equal(await page.title(), 'Combinatorial information markets: an introduction | flurbo');
      assert.equal(await page.locator('.explainer-byline a[rel="author"][href="https://singu.online"]').innerText(), 'Singu');
      const main = await page.locator('main').innerText();
      assert.doesNotMatch(main, /[–—]/, 'no em or en dashes');
      assert.equal(await page.locator('main table').count(), 3);
      assert.equal(await page.locator('main ol.explainer-references > li').count(), 6);
      assert.ok(await page.locator('main a[href="#ref-2"]').count() > 0, 'citations link to their references');
      assert.equal(await page.locator('footer a[href="/combinatorial-information-markets"]').count(), 1);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${viewport.width}: no horizontal scroll`);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});
