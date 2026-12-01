import { Fragment, useEffect } from 'react';
import { Link } from 'wouter';
import { ARTICLE, equation, mathParts, type ArticleTable, type Block, type Segment } from '../../shared/explainer.mjs';
import './explainer.css';

const PUBLISHED = new Date(`${ARTICLE.published}T00:00:00Z`)
  .toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

function Formula({ source }: { source: string }) {
  return <>{mathParts(source).map((part, i) => part.sub !== undefined ? <sub key={i}>{part.sub}</sub>
    : part.sup !== undefined ? <sup key={i}>{part.sup}</sup> : <Fragment key={i}>{part.text}</Fragment>)}</>;
}

function Text({ segments }: { segments: Segment[] }) {
  return <>{segments.map((s, i) => typeof s === 'string' ? <Fragment key={i}>{s}</Fragment>
    : 'cite' in s ? <a key={i} className="explainer-cite" href={`#ref-${s.cite}`}>[{s.cite}]</a>
    : 'math' in s ? <code key={i} className="explainer-math"><Formula source={s.math} /></code>
    : <Link key={i} href={s.href}>{s.text}</Link>)}</>;
}

function Table({ table }: { table: ArticleTable }) {
  return <figure className={`explainer-table${table.numeric ? ' explainer-table-numeric' : ''}`} id={`table-${table.id}`}>
    <figcaption>{table.caption}</figcaption>
    <table>
      <thead><tr>{table.head.map((cell, i) => cell ? <th key={i} scope="col">{cell}</th> : <td key={i} />)}</tr></thead>
      <tbody>{table.rows.map((row, r) => <tr key={r}>{row.map((cell, i) => i === 0 && table.rowHeaders
        ? <th key={i} scope="row">{cell}</th> : <td key={i}>{cell}</td>)}</tr>)}</tbody>
    </table>
  </figure>;
}

function Content({ block }: { block: Block }) {
  if (block.p) return <p><Text segments={block.p} /></p>;
  if (block.eq) return <div className="explainer-eq"><code><Formula source={equation(block.eq)} /></code><span className="explainer-eq-n">({block.n})</span></div>;
  return <Table table={block.table!} />;
}

export default function Explainer() {
  // The article loads after the address, so a section link lands once its content exists.
  useEffect(() => { const id = decodeURIComponent(window.location.hash.slice(1)); if (id) document.getElementById(id)?.scrollIntoView(); }, []);
  return <main id="main" tabIndex={-1} className="page explainer">
    <article className="explainer-article" aria-labelledby="explainer-title">
      <header className="explainer-head">
        <h1 id="explainer-title">{ARTICLE.title}</h1>
        <p className="explainer-standfirst">{ARTICLE.standfirst}</p>
        <p className="explainer-byline"><a href={ARTICLE.author.url} rel="author">{ARTICLE.author.name}</a> <span aria-hidden="true">/</span> <time dateTime={ARTICLE.published}>{PUBLISHED}</time></p>
      </header>
      <section className="explainer-abstract" aria-labelledby="abstract-title">
        <h2 id="abstract-title">Abstract</h2>
        <p><Text segments={ARTICLE.abstract} /></p>
      </section>
      <nav className="explainer-contents" aria-label="Contents">
        <ol>
          {ARTICLE.sections.map((s) => <li key={s.id}><a href={`#${s.id}`}>{s.heading}</a></li>)}
          <li><a href="#references">References</a></li>
        </ol>
      </nav>
      {ARTICLE.sections.map((s, i) => <section key={s.id} id={s.id} aria-labelledby={`${s.id}-title`}>
        <h2 id={`${s.id}-title`}><span className="explainer-n">{i + 1}</span>{s.heading}</h2>
        {s.blocks.map((block, b) => <Content key={b} block={block} />)}
      </section>)}
      <section id="references" aria-labelledby="references-title">
        <h2 id="references-title">References</h2>
        <ol className="explainer-references">
          {ARTICLE.references.map((r) => <li key={r.id} id={`ref-${r.id}`}>
            <span className="explainer-ref-n">[{r.id}]</span>
            <span>{r.authors}. {r.year}. {r.title}. <i>{r.venue}</i>.{r.url && <> <a href={r.url} target="_blank" rel="noopener noreferrer">{r.url}</a></>}</span>
          </li>)}
        </ol>
      </section>
    </article>
  </main>;
}
