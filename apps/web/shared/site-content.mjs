// Public page copy and metadata, shared by the React pages and the server. The server sends the same words in the
// first HTML response, so crawlers that do not run JavaScript read what visitors read.

export const DEFINITION = 'A combinatorial information market prices many related questions at once from one funded pool. Besides each question on its own, you can trade combinations such as A and B and trade or read conditionals such as B if A, and every price comes from the same joint distribution, so the prices always agree.';

// The brand's own public profile, and its founder's site, as linked from the footer and structured data.
export const PROFILES = { x: 'https://x.com/flurbo_pm' };
export const FOUNDER = { name: 'Anany Rai', url: 'https://singu.online' };

// Illustrative example on the landing; the proof links point at a real pool and its Reality.eth question.
export const PROOF = {
  pool: '0x0fc7a9634f52DD5bF91c252587f912d5e121d528',
  questionTx: '0xcdd6ab390a4ef93ae12f32ee1ddb0b27b6adc979d5bb2775236913a982107862',
};

export const LANDING = {
  title: 'Combinatorial information markets.',
  lede: 'Trade how events affect each other. One pool prices every question, every combination and every what-if.',
  ways: [
    { title: 'Trade outcomes', text: 'Buy one answer, two answers together, or see how one answer moves another before you buy.' },
    { title: 'Fund a pool', text: 'Put up the questions your team needs answered. One funded pool prices all of them and how they connect.' },
    { title: 'Run an agent', text: 'Point an agent at a pool with the SDK in TypeScript, Python, Rust or C++. It starts in paper mode.' },
  ],
  waysTitle: 'One pool, three ways in.',
  proof: {
    title: 'Every price has a public record.',
    text: 'Rules and sources are fixed before trading opens. Answers are posted on Reality.eth with a bond, and any challenge goes to Kleros jurors.',
  },
  close: 'See how your questions connect.',
};

export const DOCS_INTRO = {
  title: 'Understand the market.',
  lede: 'How to trade, combine and settle predictions on Flurbo, and how its prices behave.',
};

export const DOCS_SECTIONS = [
  ['Get started', [['overview', 'Overview'], ['getting-started', 'Getting started'], ['accounts', 'Account and access'],
    ['metamask', 'MetaMask and wallets'], ['test-funds', 'Test funds']]],
  ['Trade', [['markets', 'Finding markets'], ['market-page', 'Reading a market'], ['trading', 'Buying and selling'],
    ['combinations', 'Combined predictions'], ['what-if', 'What if'], ['conditionals', 'Conditional predictions'],
    ['thesis', 'Build your thesis']]],
  ['Settlement', [['settlement', 'Settlement and payouts'], ['disputes', 'Challenges and Kleros'], ['portfolio', 'Portfolio'],
    ['notices', 'Email notices']]],
  ['For quants', [['pricing', 'How prices behave']]],
  ['Agents', [['agents', 'Agents and SDKs'], ['first-bot', 'Your first trading bot']]],
  ['Reference', [['limits', 'Limits and allowances'], ['application-data', 'Your data'], ['help', 'Common questions'],
    ['preview', 'Preview limitations']]],
];

// Answers are text with optional in-guide links. The first four answer the questions people ask search and answer
// engines; the rest are the practical questions members ask.
export const DOCS_FAQ = [
  { question: 'What is a combinatorial information market?', answer: [DEFINITION] },
  { question: 'How is a combined prediction priced?', answer: ["Its price is the pool's chance of the outcomes in which it pays, plus the impact of its size. The pool holds one probability for every combination of answers, so a combined prediction is priced from the same numbers as the single questions in it. See ", { text: 'How prices behave', href: '#pricing' }, '.'] },
  { question: 'Who decides the result of a market?', answer: ['Each market publishes its source, rule and deadlines before trading opens. A source reader or a Reality.eth question proposes the answer with a bond, anyone can challenge it within the window, and a challenged answer goes to Kleros jurors. The final answer is reported to the pool on Monad testnet. See ', { text: 'Settlement and payouts', href: '#settlement' }, '.'] },
  { question: 'Does Flurbo use real money?', answer: ['No. Flurbo is an invite-based preview on Monad testnet. Trading uses test AUSD and network fees use test MON, and neither has monetary value. Taking part in Reality.eth settlement uses Sepolia test ETH.'] },
  { question: "I created an account. Why can't I open the markets?", answer: ['Creating an account and being approved are separate steps. Request access from Your account and verify your email. The team reviews requests and emails you when you are approved, and Your account always shows the current status.'] },
  { question: 'Why did MetaMask ask me twice for one purchase?', answer: ["The first confirmation allows the pool to spend exactly the purchase's maximum in test AUSD. The second is the purchase. Only the second buys shares."] },
  { question: 'I allowed the payment. Where are my shares?', answer: ['Allowing a payment does not buy anything. When it confirms, the purchase review opens in the ticket: confirm that too. If a transaction is pending, wait for it instead of sending another.'] },
  { question: 'I cancelled in MetaMask, but the page still says waiting.', answer: ["MetaMask closed without telling Flurbo what happened. If you cancelled, choose Nothing was sent in the sheet. If you are not sure, check MetaMask's activity: attach the hash if a transaction is there. See ", { text: 'If you cancel in MetaMask', href: '#trading' }, '.'] },
  { question: 'What is the bar at the bottom of the page?', answer: ['It shows a transaction Flurbo is still tracking, on every page. View opens the market it belongs to.'] },
  { question: 'Why is there no quote for my combination?', answer: ['Trading may have closed, the pool may not be able to price that combination yet, or the quote could not be read. Try Refresh price. See ', { text: 'When a combination has no quote', href: '#combinations' }, '.'] },
  { question: 'Why do Yes and No add up to more than 1?', answer: ["Each price is the cost of buying one share, including the pool's commission and that share's own price impact. Before impact, Yes and No together cost at most 1 plus the commission. The pool's chances add up to exactly 100%; What if shows them."] },
  { question: 'Trading closed. When can I collect?', answer: ['When every question in the pool is final. The Timeline tab shows where each question is. Then collect on the market page with the wallet that holds the shares; Portfolio links you there.'] },
  { question: 'Why did MetaMask switch to Sepolia?', answer: ['Reality.eth answers and Kleros cases run on Sepolia, so posting an answer, requesting arbitration, submitting evidence or funding an appeal happens there. Trading and collecting stay on Monad testnet.'] },
  { question: 'Why is profit and loss still loading?', answer: ['Holdings and collected payouts can appear before the full purchase history. The Performance chart waits until the cost of every sold or collected share is known. Retry activity continues the check if needed. A payout total is not a profit total.'] },
];

export const faqText = entry => entry.answer.map(part => typeof part === 'string' ? part : part.text).join('');

// Pages a search engine should index, and the sign-in page, which it should not. Everything else falls back to
// the landing description and is kept out of the index by the server.
export const PAGES = {
  '/': { title: 'Combinatorial information markets | flurbo', index: true, theme: '#14271d',
    description: 'Trade how events affect each other. Flurbo prices every question, combination and what-if from one shared pool, settled through Reality.eth and Kleros.' },
  '/docs': { title: 'Guide to combined predictions and settlement | flurbo', index: true, theme: '#f5f4ec',
    description: 'How to trade single questions, combinations and conditionals on Flurbo, how one shared pool prices them, and how Reality.eth and Kleros settle results.' },
  '/combinatorial-information-markets': { title: 'Combinatorial information markets: an introduction | flurbo', index: true, theme: '#f5f4ec',
    description: 'What a combinatorial information market is, how one joint distribution prices combinations and conditionals, the LMSR market maker, and how Flurbo uses it.' },
  '/signup': { title: 'Create an account | flurbo', index: true, theme: '#f5f4ec',
    description: 'Create a passkey account to request access to the invite-based Flurbo preview: combinatorial information markets on Monad testnet, with test assets only.' },
  '/login': { title: 'Sign in | flurbo', index: false, theme: '#f5f4ec',
    description: 'Sign in to Flurbo with your passkey to trade combinatorial information markets on the Monad testnet preview.' },
};

export function pageTitle(location) {
  if (PAGES[location]) return PAGES[location].title;
  return /^\/markets\/(?:hybrid\/0x[0-9a-f]{40}\/\d+|[^/]+\/[0-3])\/thesis$/i.test(location) ? 'Build your thesis | flurbo'
    : /^\/markets\/hybrid\/0x[0-9a-f]{40}\/web$/i.test(location) ? 'How questions connect | flurbo'
    : location.startsWith('/markets') ? 'Markets | flurbo'
    : location === '/conditionals' || location.startsWith('/conditionals/') ? 'Conditional predictions | flurbo'
    : location === '/access' ? 'Your account | flurbo'
    : location === '/fund' ? 'Get test funds | flurbo'
    : location === '/account' ? 'Your account | flurbo'
    : location === '/portfolio' ? 'Your portfolio | flurbo'
    : location.startsWith('/agents') ? 'Agents | flurbo'
    : location === '/events' ? 'Real events | flurbo'
    : location === '/metrics' ? 'Metrics | flurbo'
    : 'Page not found | flurbo';
}
