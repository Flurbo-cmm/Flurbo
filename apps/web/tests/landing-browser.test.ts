import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { EXAMPLE } from '../src/landing/example-market.ts';

// The dark landing: the hero fits the first viewport, the example pools cycle and answer "If", the proof links
// point at the real pool, and the page asks the API only who is signed in and whether access is open.
const skip = !process.env.FLURBO_TEST_PLAYWRIGHT;
const ALLOWED = new Set(['/api/auth/session', '/api/account/access', '/api/preview']);
const inside = async (page: any, locator: any) => {
  const box = await locator.boundingBox(), size = page.viewportSize();
  return !!box && box.y >= 0 && box.x >= 0 && box.y + box.height <= size.height && box.x + box.width <= size.width;
};

test('landing hero, example pools, proof links and anchors work on desktop and mobile without extra API reads', { skip }, async () => {
  const { chromium } = await import(pathToFileURL(process.env.FLURBO_TEST_PLAYWRIGHT!).href);
  const browser = await chromium.launch({ headless: true, executablePath: process.env.FLURBO_TEST_BROWSER });
  try {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport }), errors: string[] = [], api: string[] = [];
      page.on('pageerror', (error: Error) => errors.push(error.message));
      await page.route('**/*', async (route: any) => {
        const path = new URL(route.request().url()).pathname;
        if (path.startsWith('/api/')) api.push(path);
        if (path === '/api/auth/session') return route.fulfill({ json: { session: null } });
        if (path === '/api/preview') return route.fulfill({ json: { inviteOnly: true, applicationUrl: null } });
        if (path.startsWith('/api/')) return route.fulfill({ status: 503, json: { error: 'Not used by the landing page' } });
        const file = path.startsWith('/assets/') ? path.slice(1) : 'index.html';
        return route.fulfill({ body: await readFile(new URL('../dist/' + file, import.meta.url)), contentType: file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.woff2') ? 'font/woff2' : 'text/html' });
      });
      await page.goto('https://flurbo.singu.online/');
      const heading = page.getByRole('heading', { level: 1, name: 'Combinatorial information markets.' });
      await heading.waitFor();
      const lede = page.getByText('Trade how events affect each other. One pool prices every question, every combination and every what-if.', { exact: true });
      const cta = page.getByRole('main').getByRole('link', { name: 'Get early access', exact: true }).first();
      const hero = page.getByRole('img', { name: /^Example pool\./ });
      await hero.waitFor();
      await page.waitForTimeout(300);
      for (const [name, locator] of [['headline', heading], ['subtext', lede], ['call to action', cta]] as const)
        assert.ok(await inside(page, locator), `${viewport.width}: ${name} is in the first viewport`);
      assert.equal(await cta.getAttribute('href'), '/signup');
      assert.ok(((await hero.boundingBox())?.y ?? Infinity) < viewport.height, 'the example starts in the first viewport');
      assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.app-shell')!).backgroundColor), 'rgb(20, 39, 29)', 'the whole page is dark');

      const assume = page.getByRole('button', { name: /^If / });
      const first = await assume.innerText();
      await page.getByRole('button', { name: 'Next example', exact: true }).click();
      assert.notEqual(await assume.innerText(), first, 'the If toggle follows the example');
      assert.match(await hero.getAttribute('aria-label') ?? '', /^Example pool\./);
      await assume.click();
      assert.equal(await assume.getAttribute('aria-pressed'), 'true');
      await page.getByRole('button', { name: 'Market view', exact: true }).click();
      assert.equal(await assume.getAttribute('aria-pressed'), 'false');

      const hrefs: string[] = await page.locator('#how-it-works a').evaluateAll((links: HTMLAnchorElement[]) => links.map(link => link.href.toLowerCase()));
      assert.ok(hrefs.some(href => href.includes(EXAMPLE.proofPool.toLowerCase())), 'a proof link opens the live pool');
      assert.ok(hrefs.some(href => href.includes(EXAMPLE.proofQuestionTx.toLowerCase())), 'a proof link opens the Reality.eth question');

      for (const id of ['the-idea', 'how-it-works']) assert.equal(await page.locator('#' + id).count(), 1, `#${id} exists`);
      assert.equal(await page.locator('footer a[href="https://x.com/flurbo_pm"][rel~="me"]').count(), 1, 'the footer links the X profile');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no horizontal scroll');
      assert.deepEqual([...new Set(api)].filter(path => !ALLOWED.has(path)), [], 'only the session and access checks are read');
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});
