import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { DEFINITION, DOCS_FAQ, DOCS_INTRO, DOCS_SECTIONS, FOUNDER, LANDING, PAGES, PROFILES, PROOF, faqText, pageTitle } from '../shared/site-content.mjs';
import { APP_ROUTES, llmsTxt, renderShell, robotsTxt, sitemapXml } from '../server/seo.mjs';
import { EXAMPLE } from '../src/landing/example-market.ts';

const origin = 'https://flurbo.tech';
const shell = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const indexable = Object.entries(PAGES).filter(([, page]) => page.index);
const count = (html: string, pattern: RegExp) => (html.match(pattern) || []).length;
const attr = (html: string, pattern: RegExp) => html.match(pattern)?.[1] ?? null;
const jsonLd = (html: string) => JSON.parse(attr(html, /<script type="application\/ld\+json">([\s\S]*?)<\/script>/)!);
const nodes = (html: string) => jsonLd(html)['@graph'] as any[];
const root = (html: string) => attr(html, /<div id="root">([\s\S]*?)<\/div>\s*<noscript>/) ?? '';

test('each indexable page has its own title and description within search limits', () => {
  assert.deepEqual(indexable.map(([path]) => path).sort(), ['/', '/combinatorial-information-markets', '/docs', '/signup']);
  for (const [path, page] of indexable) {
    assert.ok(page.title.length >= 20 && page.title.length <= 60, `${path} title is ${page.title.length} chars`);
    assert.ok(page.description.length >= 120 && page.description.length <= 160, `${path} description is ${page.description.length} chars`);
  }
  assert.equal(new Set(Object.values(PAGES).map(p => p.title)).size, Object.keys(PAGES).length);
  assert.equal(new Set(Object.values(PAGES).map(p => p.description)).size, Object.keys(PAGES).length);
  assert.match(PAGES['/'].title, /combinatorial information markets/i);
});

test('the browser title and the served title agree on every page', () => {
  for (const [path, page] of Object.entries(PAGES)) assert.equal(pageTitle(path), page.title);
  assert.equal(pageTitle('/markets'), 'Markets | flurbo');
  assert.equal(pageTitle('/nowhere'), 'Page not found | flurbo');
  assert.equal(attr(shell, /<title>(.*?)<\/title>/), PAGES['/'].title, 'the unserved shell defaults to the landing title');
});

test('the landing is served with its own head, structured data and a crawlable copy of the page', () => {
  const html = renderShell(shell, '/', origin);
  assert.equal(count(html, /<title>/g), 1);
  assert.equal(attr(html, /<title>(.*?)<\/title>/), PAGES['/'].title);
  assert.equal(attr(html, /<meta name="description" content="([^"]*)"/), PAGES['/'].description);
  assert.equal(attr(html, /<link rel="canonical" href="([^"]*)"/), `${origin}/`);
  assert.equal(attr(html, /<meta property="og:url" content="([^"]*)"/), `${origin}/`);
  assert.equal(attr(html, /<meta property="og:title" content="([^"]*)"/), PAGES['/'].title);
  assert.equal(attr(html, /<meta name="twitter:description" content="([^"]*)"/), PAGES['/'].description);
  assert.equal(attr(html, /<meta name="robots" content="([^"]*)"/), 'index, follow');
  assert.equal(attr(html, /<meta name="theme-color" content="([^"]*)"/), '#14271d');
  const types = nodes(html).map(n => n['@type']);
  for (const type of ['Organization', 'WebSite', 'WebPage', 'DefinedTerm']) assert.ok(types.includes(type), type);
  assert.equal(nodes(html).find(n => n['@type'] === 'DefinedTerm').description, DEFINITION);
  const body = root(html);
  assert.equal(count(body, /<h1[ >]/g), 1);
  for (const text of [LANDING.title, LANDING.lede, LANDING.proof.title, LANDING.close, ...LANDING.ways.map(w => w.title)])
    assert.ok(body.includes(text), text);
  assert.ok(body.includes(`https://testnet.monadscan.com/address/${PROOF.pool}`));
  assert.ok(body.includes(`https://sepolia.etherscan.io/tx/${PROOF.questionTx}`));
  assert.ok(body.includes('href="/docs"') && body.includes('href="/signup"'));
});

test('the proof links on the page and in the served copy are the same records', () => {
  assert.equal(EXAMPLE.proofPool, PROOF.pool);
  assert.equal(EXAMPLE.proofQuestionTx, PROOF.questionTx);
});

test('the guide is served with FAQ markup that matches its visible questions word for word', () => {
  const html = renderShell(shell, '/docs', origin);
  assert.equal(attr(html, /<title>(.*?)<\/title>/), PAGES['/docs'].title);
  assert.equal(attr(html, /<link rel="canonical" href="([^"]*)"/), `${origin}/docs`);
  const faq = nodes(html).find(n => n['@type'] === 'FAQPage');
  assert.deepEqual(faq.mainEntity.map((q: any) => q.name), DOCS_FAQ.map(f => f.question));
  assert.deepEqual(faq.mainEntity.map((q: any) => q.acceptedAnswer.text), DOCS_FAQ.map(faqText));
  assert.ok(nodes(html).some(n => n['@type'] === 'BreadcrumbList'));
  const body = root(html);
  assert.ok(body.includes(DOCS_INTRO.title) && body.includes(DOCS_INTRO.lede));
  for (const f of DOCS_FAQ) assert.ok(body.includes(f.question.replace(/'/g, '&#39;')), f.question);
  for (const [, items] of DOCS_SECTIONS) for (const [id, label] of items) assert.ok(body.includes(`href="/docs#${id}"`) && body.includes(label), label);
});

test('answer-first questions define the category before the practical ones', () => {
  assert.equal(DOCS_FAQ[0].question, 'What is a combinatorial information market?');
  assert.equal(faqText(DOCS_FAQ[0]), DEFINITION);
  for (const f of DOCS_FAQ.slice(0, 4)) {
    const words = faqText(f).split(/\s+/).length;
    assert.ok(words >= 25 && words <= 80, `${f.question} answers in ${words} words`);
    assert.match(f.question, /\?$/);
  }
  assert.ok(DOCS_FAQ.length >= 14);
});

test('app pages, sign in and missing pages are kept out of the index', () => {
  for (const path of [...APP_ROUTES, '/login', '/markets/hybrid/0x0000000000000000000000000000000000000001/0']) {
    const html = renderShell(shell, path, origin);
    assert.equal(attr(html, /<meta name="robots" content="([^"]*)"/), 'noindex, follow', path);
    assert.equal(count(html, /rel="canonical"/g), 0, path);
    assert.equal(root(html), '', `${path} carries no crawlable copy`);
  }
  const missing = renderShell(shell, '/nowhere', origin, { notFound: true });
  assert.equal(attr(missing, /<title>(.*?)<\/title>/), 'Page not found | flurbo');
  assert.equal(attr(missing, /<meta name="robots" content="([^"]*)"/), 'noindex, follow');
});

test('a shell without the expected head is served unchanged', () => {
  assert.equal(renderShell('<html>Flurbo</html>', '/', origin), '<html>Flurbo</html>');
});

test('robots, sitemap and llms.txt point crawlers at the public pages only', () => {
  const robots = robotsTxt(origin);
  assert.match(robots, /^User-agent: \*$/m);
  for (const path of [...APP_ROUTES, '/api/']) assert.match(robots, new RegExp(`^Disallow: ${path}$`, 'm'), path);
  assert.match(robots, new RegExp(`^Sitemap: ${origin}/sitemap.xml$`, 'm'));
  assert.doesNotMatch(robots, /litepaper/);
  const sitemap = sitemapXml(origin, '2026-12-01');
  assert.deepEqual([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]), indexable.map(([path]) => origin + path));
  assert.match(sitemap, /^<\?xml version="1.0" encoding="UTF-8"\?>/);
  assert.equal(count(sitemap, /<lastmod>2026-12-01<\/lastmod>/g), indexable.length);
  const llms = llmsTxt(origin);
  assert.match(llms, /^# Flurbo$/m);
  assert.ok(llms.includes(DEFINITION));
  assert.ok(llms.includes(`${origin}/docs`) && llms.includes(`${origin}/signup`));
  assert.match(llms, /testnet/i);
});

test('the brand entity names its X profile and its founder', () => {
  assert.deepEqual(PROFILES, { x: 'https://x.com/flurbo_pm' });
  assert.deepEqual(FOUNDER, { name: 'Anany Rai', url: 'https://singu.online' });
  for (const path of ['/', '/docs', '/signup']) {
    const org = nodes(renderShell(shell, path, origin)).find(n => n['@type'] === 'Organization');
    assert.deepEqual(org.sameAs, [PROFILES.x], path);
    assert.deepEqual(org.founder, { '@type': 'Person', name: FOUNDER.name, url: FOUNDER.url }, path);
  }
  const llms = llmsTxt(origin);
  assert.ok(llms.includes(PROFILES.x) && llms.includes(FOUNDER.url));
});
