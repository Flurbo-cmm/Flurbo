// Example pools for the landing hero. Illustrative numbers, not live prices: in each, the chance of both is within
// what the two single chances allow, so every "if" the hero shows is consistent.
export type ExamplePool = {
  a: string; b: string;
  pa: number; pb: number; ab: number;
  // Which question the "if" assumes, how the toggle names it, and how the answer names the other question.
  given: 'a' | 'b'; cond: string; target: string;
};

export const EXAMPLE_POOLS: readonly ExamplePool[] = [
  { a: 'Treasury diversification proposal passes', b: 'Token above 2 USD in 90 days', pa: 0.62, pb: 0.35, ab: 0.27,
    given: 'a', cond: 'If the proposal passes', target: 'token above 2 USD in 90 days' },
  { a: 'New onboarding ships by Q2', b: 'Weekly users pass 50k by Q3', pa: 0.55, pb: 0.40, ab: 0.30,
    given: 'a', cond: 'If onboarding ships by Q2', target: 'weekly users pass 50k' },
  { a: 'Fed cuts rates in March', b: 'ETH above 4,000 USD on 31 March', pa: 0.45, pb: 0.38, ab: 0.24,
    given: 'a', cond: 'If the Fed cuts in March', target: 'ETH above 4,000 USD' },
  { a: 'BTC above 120k USD on 30 June', b: 'ETH above 5k USD on 30 June', pa: 0.33, pb: 0.30, ab: 0.22,
    given: 'a', cond: 'If BTC ends June above 120k', target: 'ETH above 5k USD' },
  { a: 'Incumbent wins re-election', b: 'Turnout above 65%', pa: 0.52, pb: 0.40, ab: 0.18,
    given: 'b', cond: 'If turnout tops 65%', target: 'incumbent wins' },
  { a: 'Home side wins the final', b: 'Their striker scores', pa: 0.58, pb: 0.45, ab: 0.33,
    given: 'b', cond: 'If the striker scores', target: 'home side wins' },
];

export const conditionalChance = (pool: ExamplePool) => pool.given === 'a' ? pool.ab / pool.pa : pool.ab / pool.pb;
export const priorChance = (pool: ExamplePool) => pool.given === 'a' ? pool.pb : pool.pa;
