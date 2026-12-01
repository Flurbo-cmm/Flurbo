import { DEFINITION, DOCS_FAQ, DOCS_INTRO, DOCS_SECTIONS, FOUNDER, LANDING, PAGES, PROFILES, PROOF, faqText, pageTitle } from '../shared/site-content.mjs';
import { ARTICLE, articleText, equation, mathParts, segmentText } from '../shared/explainer.mjs';

// Signed-in application routes: crawlers are asked not to fetch them, and any copy that is fetched is not indexed.
export const APP_ROUTES = ['/markets', '/oracle', '/portfolio', '/history', '/agents', '/access', '/fund',
  '/account', '/events', '/metrics'];

const esc = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const LOGO = '/brand/flurbo-icon-512.png', BANNER = '/brand/flurbo-social-banner-v2.png';

function meta(pathname, notFound) {
  const page = !notFound && PAGES[pathname];
  if (page) return { ...page, path: pathname };
  return { title: notFound ? 'Page not found | flurbo' : pageTitle(pathname), description: PAGES['/'].description,
    index: false, theme: '#f5f4ec', path: pathname };
}

function structuredData(page, origin) {
  const url = origin + page.path, org = `${origin}/#organization`, site = `${origin}/#website`;
  const graph = [
    { '@type': 'Organization', '@id': org, name: 'Flurbo', url: `${origin}/`,
      logo: { '@type': 'ImageObject', url: origin + LOGO, width: 512, height: 512 },
      description: 'Flurbo runs combinatorial information markets: one funded pool prices every question, combination and what-if.',
      sameAs: [PROFILES.x], founder: { '@type': 'Person', name: FOUNDER.name, url: FOUNDER.url } },
    { '@type': 'WebSite', '@id': site, name: 'Flurbo', url: `${origin}/`, publisher: { '@id': org }, inLanguage: 'en' },
    { '@type': 'WebPage', '@id': `${url}#webpage`, url, name: page.title, description: page.description,
      isPartOf: { '@id': site }, about: { '@id': org }, inLanguage: 'en' },
  ];
  const term = { '@type': 'DefinedTerm', '@id': `${origin}/#combinatorial-information-market`,
    name: 'Combinatorial information market', description: DEFINITION, url: origin + ARTICLE.path };
  if (page.path === '/') graph.push(term);
  if (page.path === ARTICLE.path) {
    graph.push(term, { '@type': 'Article', '@id': `${url}#article`, headline: ARTICLE.headline,
      description: segmentText(ARTICLE.abstract), datePublished: ARTICLE.published, dateModified: ARTICLE.published,
      author: { '@type': 'Person', name: ARTICLE.author.name, url: ARTICLE.author.url }, publisher: { '@id': org }, mainEntityOfPage: { '@id': `${url}#webpage` },
      image: origin + BANNER, inLanguage: 'en', about: { '@id': term['@id'] },
      articleSection: ARTICLE.sections.map(section => section.heading), wordCount: articleText().split(/\s+/).length,
      citation: ARTICLE.references.map(ref => ({ '@type': 'ScholarlyArticle', name: ref.title, author: ref.authors,
        datePublished: ref.year, isPartOf: ref.venue, ...(ref.url ? { url: ref.url } : {}) })) });
    graph.push({ '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Flurbo', item: `${origin}/` },
      { '@type': 'ListItem', position: 2, name: ARTICLE.title, item: url }] });
  }
  if (page.path === '/docs') {
    graph.push({ '@type': 'FAQPage', '@id': `${url}#faq`, url: `${url}#help`, mainEntity: DOCS_FAQ.map(entry => ({
      '@type': 'Question', name: entry.question, acceptedAnswer: { '@type': 'Answer', text: faqText(entry) } })) });
    graph.push({ '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Flurbo', item: `${origin}/` },
      { '@type': 'ListItem', position: 2, name: 'Guide', item: url }] });
  }
  // Escaped so the JSON can never close the script element early.
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c');
}

const answer = entry => entry.answer.map(part => typeof part === 'string' ? esc(part)
  : `<a href="/docs${esc(part.href)}">${esc(part.text)}</a>`).join('');

const math = source => mathParts(source).map(part => part.sub !== undefined ? `<sub>${esc(part.sub)}</sub>`
  : part.sup !== undefined ? `<sup>${esc(part.sup)}</sup>` : esc(part.text)).join('');
const segments = list => list.map(s => typeof s === 'string' ? esc(s)
  : 'cite' in s ? `<a class="explainer-cite" href="#ref-${s.cite}">[${s.cite}]</a>`
  : 'math' in s ? `<code class="explainer-math">${math(s.math)}</code>` : `<a href="${esc(s.href)}">${esc(s.text)}</a>`).join('');
const table = ({ id, caption, head, rows, rowHeaders, numeric }) => `<figure class="explainer-table${numeric ? ' explainer-table-numeric' : ''}" id="table-${id}">
<figcaption>${esc(caption)}</figcaption><table>
<thead><tr>${head.map(cell => cell ? `<th scope="col">${esc(cell)}</th>` : '<td></td>').join('')}</tr></thead>
<tbody>${rows.map(row => `<tr>${row.map((cell, i) => i === 0 && rowHeaders ? `<th scope="row">${esc(cell)}</th>` : `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody>
</table></figure>`;
const block = b => b.p ? `<p>${segments(b.p)}</p>` : b.eq ? `<div class="explainer-eq"><code>${math(equation(b.eq))}</code><span class="explainer-eq-n">(${b.n})</span></div>` : table(b.table);
const published = date => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

// The page as plain HTML, using the same classes as the React page so the first paint matches. React replaces it.
function staticContent(path) {
  if (path === '/') return `<div class="app-shell app-shell-dark"><main class="home">
<section class="joint-hero" id="the-idea" aria-labelledby="hero-title"><div class="joint-hero-foot"><div class="joint-hero-copy">
<h1 id="hero-title">${esc(LANDING.title)}</h1><p class="home-lede">${esc(LANDING.lede)}</p>
<div class="home-actions"><a class="btn btn-inverse btn-lg" href="/signup">Get early access</a><a class="text-link" href="/docs">Read the guide</a></div>
</div></div></section>
<section class="home-ways home-band" id="ways-in" aria-labelledby="ways-title"><h2 id="ways-title">${esc(LANDING.waysTitle)}</h2><ul>
${LANDING.ways.map((way, i) => `<li><a href="${['/signup', '/docs#pricing', '/docs#agents'][i]}"><strong>${esc(way.title)}</strong><span>${esc(way.text)}</span></a></li>`).join('\n')}
</ul></section>
<section class="home-proof home-band" id="how-it-works" aria-labelledby="proof-title"><div><h2 id="proof-title">${esc(LANDING.proof.title)}</h2><p>${esc(LANDING.proof.text)}</p></div>
<dl><div><dt>A live pool on Monad testnet</dt><dd><a href="https://testnet.monadscan.com/address/${PROOF.pool}">${PROOF.pool}</a></dd></div>
<div><dt>Its question on Reality.eth</dt><dd><a href="https://sepolia.etherscan.io/tx/${PROOF.questionTx}">${PROOF.questionTx}</a></dd></div>
<div><dt>Collateral</dt><dd>Test AUSD</dd></div></dl></section>
<section class="home-close home-band" aria-labelledby="close-title"><h2 id="close-title">${esc(LANDING.close)}</h2><a class="btn btn-inverse btn-lg" href="/signup">Get early access</a></section>
</main></div>`;
  if (path === ARTICLE.path) return `<div class="app-shell"><main class="page explainer">
<article class="explainer-article" aria-labelledby="explainer-title"><header class="explainer-head">
<h1 id="explainer-title">${esc(ARTICLE.title)}</h1><p class="explainer-standfirst">${esc(ARTICLE.standfirst)}</p>
<p class="explainer-byline"><a href="${esc(ARTICLE.author.url)}" rel="author">${esc(ARTICLE.author.name)}</a> <span aria-hidden="true">/</span> <time datetime="${ARTICLE.published}">${published(ARTICLE.published)}</time></p></header>
<section class="explainer-abstract" aria-labelledby="abstract-title"><h2 id="abstract-title">Abstract</h2><p>${segments(ARTICLE.abstract)}</p></section>
<nav class="explainer-contents" aria-label="Contents"><ol>${ARTICLE.sections.map(s => `<li><a href="#${s.id}">${esc(s.heading)}</a></li>`).join('')}<li><a href="#references">References</a></li></ol></nav>
${ARTICLE.sections.map((s, i) => `<section id="${s.id}" aria-labelledby="${s.id}-title"><h2 id="${s.id}-title"><span class="explainer-n">${i + 1}</span>${esc(s.heading)}</h2>
${s.blocks.map(block).join('\n')}</section>`).join('\n')}
<section id="references" aria-labelledby="references-title"><h2 id="references-title">References</h2><ol class="explainer-references">
${ARTICLE.references.map(r => `<li id="ref-${r.id}"><span class="explainer-ref-n">[${r.id}]</span><span>${esc(r.authors)}. ${r.year}. ${esc(r.title)}. <i>${esc(r.venue)}</i>.${r.url ? ` <a href="${esc(r.url)}">${esc(r.url)}</a>` : ''}</span></li>`).join('\n')}
</ol></section></article></main></div>`;
  if (path === '/docs') return `<div class="app-shell"><main class="docs-static">
<h1>${esc(DOCS_INTRO.title)}</h1><p>${esc(DOCS_INTRO.lede)}</p>
<nav aria-label="Guide sections">${DOCS_SECTIONS.map(([group, items]) => `<h2>${esc(group)}</h2><ul>${items.map(([id, label]) =>
    `<li><a href="/docs#${id}">${esc(label)}</a></li>`).join('')}</ul>`).join('\n')}</nav>
<section id="help" aria-labelledby="help-title"><h2 id="help-title">Common questions</h2>
${DOCS_FAQ.map(entry => `<details><summary>${esc(entry.question)}</summary><p>${answer(entry)}</p></details>`).join('\n')}
</section></main></div>`;
  return '';
}

// Rewrites the built index.html for one route: its own title, description, canonical, robots, theme colour,
// structured data and, for public pages, a crawlable copy of the page. A shell without these tags is left alone.
export function renderShell(html, pathname, origin, { notFound = false } = {}) {
  if (!/<title>[\s\S]*?<\/title>/.test(html) || !html.includes('</head>')) return html;
  const page = meta(pathname, notFound), url = origin + page.path;
  const set = (pattern, value) => { html = html.replace(pattern, (_, before, after) => `${before}${esc(value)}${after}`); };
  set(/(<title>)[\s\S]*?(<\/title>)/, page.title);
  set(/(<meta name="description" content=")[^"]*(")/, page.description);
  set(/(<meta name="theme-color" content=")[^"]*(")/, page.theme);
  set(/(<meta property="og:title" content=")[^"]*(")/, page.title);
  set(/(<meta property="og:description" content=")[^"]*(")/, page.description);
  set(/(<meta property="og:url" content=")[^"]*(")/, page.index ? url : `${origin}/`);
  set(/(<meta property="og:image" content=")[^"]*(")/, `${origin}/brand/flurbo-social-banner-v2.png`);
  set(/(<meta name="twitter:title" content=")[^"]*(")/, page.title);
  set(/(<meta name="twitter:description" content=")[^"]*(")/, page.description);
  set(/(<meta name="twitter:image" content=")[^"]*(")/, `${origin}/brand/flurbo-social-banner-v2.png`);
  const head = [`<meta name="robots" content="${page.index ? 'index, follow' : 'noindex, follow'}" />`];
  if (page.index) head.push(`<link rel="canonical" href="${esc(url)}" />`,
    `<script type="application/ld+json">${structuredData(page, origin)}</script>`);
  html = html.replace('</head>', `    ${head.join('\n    ')}\n  </head>`);
  if (page.index) html = html.replace('<div id="root"></div>', `<div id="root">${staticContent(page.path)}</div>`);
  return html;
}

export function robotsTxt(origin) {
  return ['# Public pages: the landing page, the guide, the explainer and account creation.',
    '# Signed-in application pages are not useful to crawlers.',
    'User-agent: *', 'Allow: /', ...APP_ROUTES.map(path => `Disallow: ${path}`), 'Disallow: /api/', '',
    `Sitemap: ${origin}/sitemap.xml`, ''].join('\n');
}

export function sitemapXml(origin, lastmod) {
  const urls = Object.entries(PAGES).filter(([, page]) => page.index).map(([path]) =>
    `  <url><loc>${esc(origin + path)}</loc><lastmod>${lastmod}</lastmod></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}

// A short plain-text summary for language-model crawlers (llmstxt.org).
export function llmsTxt(origin) {
  return `# Flurbo

> ${DEFINITION}

Flurbo is an invite-based preview on Monad testnet. Every asset is a test asset with no monetary value.

## How it works

- One funded pool prices every question in it and every combination of answers from one joint distribution, and shows how each answer moves the others.
- A share pays 1 test AUSD if its answer is correct and 0 if it is wrong.
- Each market publishes its source, rule and deadlines before trading. Answers are proposed with a bond through a source reader or a Reality.eth question; any challenge goes to Kleros jurors, and the final answer is reported to the pool on Monad testnet.
- Agents can trade through SDKs in TypeScript, Python, Rust and C++, starting in paper mode.

## Elsewhere

- [Flurbo on X](${PROFILES.x})
- Founder: [${FOUNDER.name}](${FOUNDER.url})

## Pages

- [Home](${origin}/): ${PAGES['/'].description}
- [Guide](${origin}/docs): ${PAGES['/docs'].description}
- [${ARTICLE.headline}](${origin}${ARTICLE.path}): ${PAGES[ARTICLE.path].description}
- [Create an account](${origin}/signup): ${PAGES['/signup'].description}
`;
}
