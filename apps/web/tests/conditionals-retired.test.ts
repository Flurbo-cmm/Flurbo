import assert from 'node:assert/strict';
import { test } from 'node:test';
import { access, readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFINITION, DOCS_SECTIONS, PAGES, pageTitle } from '../shared/site-content.mjs';
import { ARTICLE, segmentText } from '../shared/explainer.mjs';
import { APP_ROUTES, llmsTxt, robotsTxt } from '../server/seo.mjs';

// Conditional pools are retired: no page, API, worker, registry or script touches them, and the copy no longer offers them.
const web = fileURLToPath(new URL('..', import.meta.url)), root = join(web, '..', '..');
const exists = (path: string) => access(path).then(() => true, () => false);

async function files(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  return (await Promise.all(entries.map(entry => entry.isDirectory() ? files(join(directory, entry.name)) : [join(directory, entry.name)]))).flat();
}

test('the conditional pool code, registry and scripts are deleted', async () => {
  const gone = ['apps/web/src/pages/Conditionals.tsx', 'apps/web/src/pages/conditionals.css', 'apps/web/src/components/conditionals',
    'apps/web/src/conditionals-client.ts', 'apps/web/src/conditional-view.ts', 'apps/web/shared/conditionals.mjs', 'apps/web/shared/conditionals.d.mts',
    'apps/web/server/conditional-market-service.mjs', 'apps/web/scripts/register-conditional-pool.mjs', 'apps/web/scripts/register-ls-pricer.mjs',
    'apps/web/tests/fixtures/conditionals.json', 'config/conditional-markets.json', 'config/markets/cond-2-rules.json', 'scripts/conditional_fixtures.py'];
  for (const path of gone) assert.equal(await exists(join(root, path)), false, path);
});

test('no app, server, shared or script source refers to conditional pools', async () => {
  const pattern = /api\/conditionals|conditional-markets\.json|CondPilot|conditionals\.flurbo\.tech|['"`]\/conditionals|conditionalVersion|certifiedConditional|readConditionalPending|cond-[0-9]/;
  const sources = (await Promise.all(['src', 'server', 'shared', 'scripts'].map(dir => files(join(web, dir))))).flat()
    .filter(path => /\.(m?[jt]sx?|css|json)$/.test(path));
  const found: string[] = [];
  for (const path of sources) if (pattern.test(await readFile(path, 'utf8'))) found.push(relative(web, path));
  assert.deepEqual(found, []);
});

test('public copy no longer offers conditional predictions', () => {
  assert.doesNotMatch(DEFINITION, /trade or read conditionals/);
  assert.match(DEFINITION, /read conditionals such as B if A/);
  assert.ok(DOCS_SECTIONS.every(([, items]) => items.every(([id]) => id !== 'conditionals')));
  assert.doesNotMatch(PAGES['/docs'].description, /conditionals/);
  const flurbo = ARTICLE.sections.find(section => section.id === 'flurbo')!;
  const text = flurbo.blocks.filter(block => block.p).map(block => segmentText(block.p!)).join(' ');
  assert.doesNotMatch(text, /Conditional predictions|conditionals and settlement/);
  assert.match(text, /What if view reads conditional probabilities/);
  assert.equal(APP_ROUTES.includes('/conditionals'), false);
  assert.doesNotMatch(robotsTxt('https://flurbo.tech'), /conditionals/);
  assert.doesNotMatch(llmsTxt('https://flurbo.tech'), /every conditional,/);
  assert.notEqual(pageTitle('/conditionals'), 'Conditional predictions | flurbo');
});
