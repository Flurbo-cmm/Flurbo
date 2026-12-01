import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { ARTICLE, segmentText } from '../shared/explainer.mjs';
import { PAGES } from '../shared/site-content.mjs';
import { llmsTxt, renderShell, sitemapXml } from '../server/seo.mjs';

const origin = 'https://flurbo.tech';
const path = ARTICLE.path;
const shell = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const blocks = ARTICLE.sections.flatMap(section => section.blocks);
const segments = [ARTICLE.abstract, ...blocks.flatMap(b => b.p ? [b.p] : b.list ? b.list : [])].flat();
const cited = new Set(segments.filter((s: any) => typeof s === 'object' && 'cite' in s).map((s: any) => s.cite));
const pct = (s: string) => Number(s.replace('%', ''));
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

test('the article uses no em or en dashes anywhere', () => {
  assert.doesNotMatch(JSON.stringify(ARTICLE), /[–—]/);
  assert.doesNotMatch(JSON.stringify(PAGES[path]), /[–—]/);
});

test('every citation points at a reference and every reference is cited', () => {
  const ids = ARTICLE.references.map(r => r.id);
  assert.deepEqual(ids, ids.map((_, i) => i + 1));
  for (const id of cited) assert.ok(ids.includes(id), `[${id}] has no reference`);
  for (const id of ids) assert.ok(cited.has(id), `reference ${id} is never cited`);
  for (const r of ARTICLE.references) {
    assert.ok(r.authors && r.title && r.venue && /^\d{4}$/.test(r.year), r.title);
    if (r.url) assert.match(r.url, /^https:\/\//);
  }
});

test('the worked example adds up', () => {
  const [joint, claims] = blocks.filter(b => b.table && b.table.id !== 'growth').map(b => b.table);
  const cell = (row: number, col: number) => pct(joint.rows[row][col]);
  for (const r of [0, 1]) assert.ok(Math.abs(cell(r, 1) + cell(r, 2) - cell(r, 3)) < 1e-9, `row ${r}`);
  for (const c of [1, 2, 3]) assert.ok(Math.abs(cell(0, c) + cell(1, c) - cell(2, c)) < 1e-9, `column ${c}`);
  assert.equal(cell(2, 3), 100);
  const price = (claim: string) => pct(claims.rows.find((row: string[]) => row[0] === claim)[2]);
  const round = (x: number) => Math.round(x * 10) / 10;
  assert.equal(price('A Yes'), round(cell(0, 1) + cell(0, 2)));
  assert.equal(price('A Yes and B Yes'), cell(0, 1));
  assert.equal(price('A Yes or B Yes'), round(100 - cell(1, 2)));
  assert.equal(price('Exactly one'), round(cell(0, 2) + cell(1, 1)));
  assert.equal(price('A Yes if B Yes'), round(cell(0, 1) / cell(2, 1) * 100));
  assert.equal(price('A Yes if B No'), round(cell(0, 2) / cell(2, 2) * 100));
  const example = ARTICLE.sections.find(s => s.id === 'example')!.blocks.filter(b => b.p).map(b => segmentText(b.p)).join(' ');
  assert.ok(example.includes(`${cell(0, 3)}% × ${cell(2, 1).toFixed(1)}% = ${round(cell(0, 3) * cell(2, 1) / 100)}%`), 'independence product');
  assert.ok(example.includes(`from ${round(cell(0, 3) + cell(2, 1) - 100)}% to ${Math.min(cell(0, 3), cell(2, 1)).toFixed(1)}%`), 'Frechet bounds');
  const growth = blocks.find(b => b.table?.id === 'growth').table;
  for (const [n, outcomes] of growth.rows) assert.equal(Number(outcomes.replace(/,/g, '')), 2 ** Number(n));
});

test('the page is indexable with its own title and description', () => {
  const page = PAGES[path];
  assert.equal(page.index, true);
  assert.ok(page.title.length <= 60 && page.description.length >= 120 && page.description.length <= 160);
  assert.ok(sitemapXml(origin, '2026-12-01').includes(`<loc>${origin}${path}</loc>`));
  assert.ok(llmsTxt(origin).includes(`${origin}${path}`));
});

test('the server sends the whole article with article markup', () => {
  const html = renderShell(shell, path, origin);
  assert.equal(html.match(/<title>(.*?)<\/title>/)![1], PAGES[path].title);
  assert.equal(html.match(/<link rel="canonical" href="([^"]*)"/)![1], origin + path);
  const graph = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1])['@graph'];
  const article = graph.find((n: any) => n['@type'] === 'Article');
  assert.equal(article.headline, ARTICLE.headline);
  assert.equal(article.datePublished, ARTICLE.published);
  assert.equal(article.citation.length, ARTICLE.references.length);
  assert.deepEqual(article.author, { '@type': 'Person', name: 'Singu', url: 'https://singu.online' });
  assert.deepEqual(article.publisher, { '@id': `${origin}/#organization` });
  assert.match(html, /<p class="explainer-byline"><a href="https:\/\/singu\.online" rel="author">Singu<\/a>/);
  assert.ok(graph.some((n: any) => n['@type'] === 'DefinedTerm' && n.url === origin + path));
  const body = html.match(/<div id="root">([\s\S]*?)<\/div>\s*<noscript>/)![1], text = body.replace(/<[^>]+>/g, '');
  assert.ok(body.includes(esc(ARTICLE.title)));
  for (const section of ARTICLE.sections) assert.ok(body.includes(esc(section.heading)), section.heading);
  for (const block of blocks) if (block.p) assert.ok(text.includes(esc(segmentText(block.p))), segmentText(block.p).slice(0, 40));
  for (const r of ARTICLE.references) assert.ok(body.includes(esc(r.title)), r.title);
});
