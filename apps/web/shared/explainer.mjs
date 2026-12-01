// The explainer article. The React page, the server's crawlable copy and the structured data all read it.
// A paragraph is a list of segments: plain text, { cite: n }, { text, href } or { math }.
// Math uses _{...} for subscripts and ^{...} for superscripts.

export const ARTICLE = {
  path: '/combinatorial-information-markets',
  title: 'Combinatorial information markets',
  headline: 'Combinatorial information markets: an introduction',
  standfirst: 'How one market can price many related questions, every combination of their answers and every conditional between them, and how Flurbo applies the idea.',
  published: '2026-12-01',
  author: { name: 'Singu', url: 'https://singu.online' },
  abstract: [
    'A combinatorial information market lets traders buy and sell claims on combinations of outcomes, such as A and B, and on conditionals, such as A given B, as well as on single questions. ',
    'Every price is read from one probability distribution over all joint outcomes, so prices cannot contradict one another, and a trade on one claim updates every related price. ',
    'This note defines the idea, works through a two-question example, describes the logarithmic market scoring rule that makes such markets practical, sets out their computational limits and explains how Flurbo applies them.',
  ],
  sections: [
    { id: 'introduction', heading: 'Introduction', blocks: [
      { p: ['A prediction market pays out according to the answer to a question, so the price of a contract can be read as the market\'s probability for that answer. ',
        'Wolfers and Zitzewitz review the evidence that prices formed this way are generally accurate forecasts ', { cite: 6 }, '.'] },
      { p: ['Most prediction markets list each question as a separate market. That design records a probability for each question and nothing about how the questions relate. ',
        'A trader who believes a rate cut is far more likely if inflation falls has no contract that pays on that belief: buying both questions separately pays for how many of them happen, not for whether they happen together.'] },
      { p: ['Hanson proposed combinatorial information markets to close this gap ', { cite: 2 }, '. ',
        'One market maker holds a probability for every combination of answers to a set of questions, and anyone can trade on any event defined over those answers, including joint and conditional events. ',
        'Because all prices come from the same distribution, they are consistent by construction. ',
        'Ledyard, Hanson and Ishikida later tested the design in the laboratory against simple markets, a combinatorial call market, individual reports to a scoring rule and pooled reports, with up to eight binary variables and 256 joint outcomes ', { cite: 4 }, '.'] },
    ] },
    { id: 'definition', heading: 'Definition', blocks: [
      { p: ['Take n questions, each answered Yes or No. A complete set of answers is one of ', { math: 'N = 2^{n}' }, ' joint outcomes. ',
        'A combinatorial information market holds a probability for each outcome, and the probabilities sum to one.'] },
      { p: ['A claim on an event, meaning any set of joint outcomes, pays one unit if the realised outcome is in the set and nothing otherwise. ',
        'Its price is the probability of the event: the sum of the probabilities of the outcomes it contains. ',
        'A single question, a conjunction such as A and B, a disjunction such as A or B, and a rule such as exactly one of A and B are all events in this sense.'] },
      { p: ['A conditional claim, A given B, pays one unit if A and B both happen, nothing if B happens without A, and returns the stake if B does not happen. Its price is the conditional probability'] },
      { eq: 'P(A | B) = P(A ∧ B) / P(B)', n: 1 },
      { p: ['Because every price is a sum over the same table, the market cannot quote a conjunction above either of its parts or a disjunction below either of its parts, and the identity ',
        { math: 'P(A) = P(A ∧ B) + P(A ∧ ¬B)' }, ' holds at every moment. ',
        'Separately listed markets offer no such guarantee: their prices can drift apart until an arbitrageur corrects them.'] },
    ] },
    { id: 'example', heading: 'A worked example', blocks: [
      { p: ['Consider two questions from the ', { text: 'Flurbo guide', href: '/docs#pricing' }, ': A, the Federal Reserve cuts rates, and B, inflation is at or below 2.8%. ',
        'The market holds the four joint probabilities in Table 1.'] },
      { table: { id: 'joint', caption: 'Table 1. Joint distribution for questions A and B. The totals are the probabilities of each question on its own.',
        head: ['', 'B Yes', 'B No', 'Total'], rowHeaders: true, numeric: true,
        rows: [['A Yes', '38.4%', '23.4%', '61.8%'], ['A No', '9.6%', '28.6%', '38.2%'], ['Total', '48.0%', '52.0%', '100.0%']] } },
      { p: ['Every price the market quotes is a sum of cells from Table 1, or for a conditional a ratio of sums, as Table 2 shows.'] },
      { table: { id: 'claims', caption: 'Table 2. Prices implied by Table 1, before commission and price impact.',
        head: ['Claim', 'From Table 1', 'Price'], rowHeaders: true, numeric: true,
        rows: [['A Yes', '38.4 + 23.4', '61.8%'], ['B Yes', '38.4 + 9.6', '48.0%'], ['A Yes and B Yes', '38.4', '38.4%'],
          ['A Yes or B Yes', '100 − 28.6', '71.4%'], ['Exactly one', '23.4 + 9.6', '33.0%'],
          ['A Yes if B Yes', '38.4 / 48.0', '80.0%'], ['A Yes if B No', '23.4 / 52.0', '45.0%']] } },
      { p: ['Three features of Table 2 are not available from separate markets for A and B. ',
        'First, the relationship has a price. A is 80.0% likely if B happens and 45.0% likely if it does not, while separate markets report only 61.8% and 48.0%.'] },
      { p: ['Second, the joint price is not a product. If A and B were independent, the chance of both would be 61.8% × 48.0% = 29.7%. ',
        'The market\'s 38.4% says the two are expected to happen together more often than independent events would.'] },
      { p: ['Third, separate prices leave the joint probability open. Prices for A and B alone constrain it only to the Fréchet bounds'] },
      { eq: 'max(0, P(A) + P(B) − 1) ≤ P(A ∧ B) ≤ min(P(A), P(B))', n: 2 },
      { p: ['which here allow anything from 9.8% to 48.0%. Only a market on the joint outcome fixes a value inside that range.'] },
      { p: ['The joint market also changes what a position costs. A trader who expects A and B to happen together could buy one Yes share of A and one of B for about 1.103 test AUSD, ',
        'which pays 2 if both happen and 1 if only one does, or one share of A and B for about 0.386, which pays 1 exactly when both happen. Only the second expresses the view.'] },
      { p: ['A trade on one claim moves every related price. Buying A and B raises the probability of the outcome where both are Yes and lowers the other three, ',
        'so ', { math: 'P(A)' }, ', ', { math: 'P(B)' }, ' and ', { math: 'P(A | B)' }, ' all change although the trader never bought A or B alone. ',
        'In the guide\'s example, one combined share moves ', { math: 'P(A)' }, ' from 61.8% to 63.0% and ', { math: 'P(A | B)' }, ' from 80.0% to 80.5%.'] },
    ] },
    { id: 'market-maker', heading: 'Pricing with a market maker', blocks: [
      { p: ['A market over ', { math: '2^{n}' }, ' outcomes cannot rely on traders meeting one another. With twenty questions there are over a million joint outcomes, and most combinations would never attract a buyer and a seller at the same time. ',
        'Hanson\'s answer is an automated market maker built from a proper scoring rule, which always quotes a price and lets each trader move the market\'s distribution to their own belief ', { cite: 2 }, '.'] },
      { p: ['The logarithmic market scoring rule (LMSR) is usually written as a cost function. Let ', { math: 'q_{i}' }, ' be the number of shares outstanding that pay if outcome i happens, and b > 0 a depth parameter. ',
        'The market maker charges ', { math: 'C(q′) − C(q)' }, ' to move from q to q′, where'] },
      { eq: 'C(q) = b ln Σ_{i} exp(q_{i} / b)', n: 3 },
      { p: ['and the price of outcome i is'] },
      { eq: 'p_{i}(q) = exp(q_{i} / b) / Σ_{j} exp(q_{j} / b)', n: 4 },
      { p: ['The prices are positive and sum to one, so they form a probability distribution, and the price of any event is the sum of the prices of its outcomes. ',
        'The cost of a trade depends only on where the market starts and ends, so splitting an order does not change its total cost. ',
        'A trader who believes an event is more likely than its price expects to profit by buying until the price reaches that belief, so a price at rest reflects the last trader\'s estimate.'] },
      { p: ['Among market scoring rules, only the logarithmic rule leaves the probability of B unchanged when someone trades A given B, and it also preserves the conditional probabilities of other events ', { cite: 3 }, '. ',
        'The market maker\'s worst-case loss is b ln N. For n binary questions this is'] },
      { eq: 'L_{max} = b ln 2^{n} = b n ln 2', n: 5 },
      { p: ['so the subsidy grows linearly with the number of questions, not with the number of joint outcomes.'] },
      { p: ['The parameter b sets how far a trade of a given size moves prices. A small b lets a few trades move prices a long way; a large b needs more funding. ',
        'Othman, Sandholm, Pennock and Reeves proposed a liquidity-sensitive variant in which the depth grows with the quantity outstanding, so the market deepens as it is used, can run at a profit and keeps a bounded worst-case loss for any initial depth ', { cite: 5 }, '.'] },
    ] },
    { id: 'complexity', heading: 'The computational limit', blocks: [
      { p: ['The joint table has ', { math: '2^{n}' }, ' entries, as Table 3 shows. Storing and updating it directly is easy for a handful of questions and impossible for a few dozen.'] },
      { table: { id: 'growth', caption: 'Table 3. Joint outcomes for n questions with two answers each.',
        head: ['Questions', 'Joint outcomes'], numeric: true,
        rows: [['2', '4'], ['3', '8'], ['10', '1,024'], ['20', '1,048,576'], ['32', '4,294,967,296']] } },
      { p: ['Storage is not the only difficulty. Chen, Fortnow, Lambert, Pennock and Wortman showed that computing LMSR prices over a combinatorial outcome space is #P-hard even when traders are limited to severely restricted betting languages ', { cite: 1 }, '. ',
        'Practical systems therefore limit what can be traded, how many questions share a market or how the distribution is represented, and accept that not every event can be priced at every moment.'] },
    ] },
    { id: 'flurbo', heading: 'How Flurbo applies it', blocks: [
      { p: ['Each Flurbo pool lists a fixed set of related questions and funds one automated market maker that holds a probability for every combination of their answers. ',
        'Single questions and combined predictions over two or three answers, under an AND, OR or exactly-one rule, are all priced from that one distribution, and the What if view reads conditional probabilities directly from it. ',
        'Conditional predictions are priced the same way and are refunded in full when their If answer does not happen. A share pays 1 test AUSD when its claim is met.'] },
      { p: ['The pools Flurbo creates now use a liquidity-sensitive version of the LMSR. Each keeps a commission fixed when it is created, currently 5%, and gets deeper as more shares are outstanding, so early trades move prices more than later trades of the same size. ',
        'The pool is funded before trading opens with its worst-case loss at the starting depth, ', { math: 'b_{0} n ln 2' }, ' by equation 5, and neither the commission nor the growth in depth raises that bound.'] },
      { p: ['The computational limit is handled by restricting what can be quoted. A combined prediction covers at most three answers, and the combinations already bought in a pool decide which new ones it can price. ',
        'A new combination that would tie its questions together more closely than the pool supports is shown without a quote. Every single question and every combination already bought stays tradable, and in a pool of two questions every combination is always available.'] },
      { p: ['Settlement keeps the same rule of one outcome for every claim. Each market publishes its source, rule and deadlines before trading opens. ',
        'A source reader or a Reality.eth question proposes each answer with a bond, anyone can challenge it, and challenges go to Kleros jurors. ',
        'The final answers settle every claim in the pool at once, and a question that cannot be resolved counts as an even split of Yes and No.'] },
      { p: ['Flurbo runs as an invite-based preview on Monad testnet, and every asset in it is a test asset with no monetary value. The ', { text: 'guide', href: '/docs' }, ' covers trading, combinations, conditionals and settlement in practical detail.'] },
    ] },
    { id: 'limits', heading: 'Limits', blocks: [
      { p: ['A combinatorial market does not create information. It lets traders express what they know about relationships, and its prices are only as good as the trading behind them. ',
        'Where few traders take an interest in a combination, its price stays where the market maker started or where trades on related claims left it.'] },
      { p: ['A price relationship is not a causal claim. A high ', { math: 'P(A | B)' }, ' says the market expects A and B to occur together, not that B causes A.'] },
      { p: ['Settlement couples the questions as well as the prices. Because one set of answers settles every claim, a pool cannot pay until every question in it is final, and one disputed or slow question delays every payout in that pool.'] },
    ] },
  ],
  references: [
    { id: 1, authors: 'Yiling Chen, Lance Fortnow, Nicolas Lambert, David M. Pennock and Jennifer Wortman', year: '2008',
      title: 'Complexity of combinatorial market makers', venue: 'Proceedings of the 9th ACM Conference on Electronic Commerce (EC 2008), pp. 190-199',
      url: 'https://doi.org/10.1145/1386790.1386822' },
    { id: 2, authors: 'Robin Hanson', year: '2003', title: 'Combinatorial information market design',
      venue: 'Information Systems Frontiers 5(1), pp. 107-119', url: 'https://doi.org/10.1023/A:1022058209073' },
    { id: 3, authors: 'Robin Hanson', year: '2007', title: 'Logarithmic market scoring rules for modular combinatorial information aggregation',
      venue: 'Journal of Prediction Markets 1(1), pp. 3-15', url: 'https://doi.org/10.5750/jpm.v1i1.417' },
    { id: 4, authors: 'John Ledyard, Robin Hanson and Takashi Ishikida', year: '2009', title: 'An experimental test of combinatorial information markets',
      venue: 'Journal of Economic Behavior and Organization 69(2), pp. 182-189', url: 'https://ideas.repec.org/a/eee/jeborg/v69y2009i2p182-189.html' },
    { id: 5, authors: 'Abraham Othman, Tuomas Sandholm, David M. Pennock and Daniel M. Reeves', year: '2010',
      title: 'A practical liquidity-sensitive automated market maker', venue: 'Proceedings of the 11th ACM Conference on Electronic Commerce (EC 2010)' },
    { id: 6, authors: 'Justin Wolfers and Eric Zitzewitz', year: '2004', title: 'Prediction markets',
      venue: 'Journal of Economic Perspectives 18(2), pp. 107-126', url: 'https://www.nber.org/papers/w10504' },
  ],
};

// Splits math into text, subscript and superscript runs.
export function mathParts(source) {
  const parts = [];
  for (const match of source.matchAll(/([_^])\{([^}]*)\}|[^_^]+|[_^]/g)) {
    if (match[1]) parts.push({ [match[1] === '_' ? 'sub' : 'sup']: match[2] });
    else parts.push({ text: match[0] });
  }
  return parts;
}

// A displayed equation may wrap only before = or ≤, never inside a term.
export const equation = source => source.replace(/ (?![=≤])/g, ' ');

const mathText = source => mathParts(source).map(part => part.text ?? part.sub ?? part.sup).join('');

// The text a reader sees, with citations as [n].
export function segmentText(segments) {
  return segments.map(s => typeof s === 'string' ? s : 'cite' in s ? `[${s.cite}]` : 'math' in s ? mathText(s.math) : s.text).join('');
}

export function articleText() {
  return [ARTICLE.abstract, ...ARTICLE.sections.flatMap(s => s.blocks.filter(b => b.p).map(b => b.p))].map(segmentText).join(' ');
}
