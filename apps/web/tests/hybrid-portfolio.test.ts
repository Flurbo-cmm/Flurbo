import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catalog, at, pool, realityCatalog, resolver } from './hybrid-catalog-fixture.ts';
import { hybridMarketRpc, hybridPoolIndexes, hybridPortfolioService, MULTICALL3 } from '../server/hybrid-portfolio.mjs';
import { hybridNoticePools } from '../server/hybrid-notices.mjs';

const owner = '0x' + '11'.repeat(20), headHash = '0x' + 'aa'.repeat(32), anchorHash = '0x' + 'bb'.repeat(32);

function fakeMarket(options: { chain?: number; resolver?: string } = {}) {
  const state = { chain: options.chain ?? 10143, resolved: false, resolver: options.resolver ?? resolver,
    headHash, stableHash: headHash, held: new Map<string, bigint>(), reads: [] as any[], blocks: [] as any[],
    multicalls: [] as any[], chainCalls: 0 };
  const rulesHash = catalog().pools[0].rulesHash;
  const market: any = {
    async getChainId() { state.chainCalls++; return state.chain; },
    async getBlock(args?: { blockNumber?: bigint }) {
      state.blocks.push(args);
      if (args?.blockNumber === 100n) return { hash: anchorHash, number: 100n, timestamp: BigInt(at) };
      if (args?.blockNumber === 200n) return { hash: state.stableHash, number: 200n, timestamp: BigInt(at) };
      return { hash: state.headHash, number: 200n, timestamp: BigInt(at) };
    },
    async readContract({ functionName, args, blockNumber }: any) {
      state.reads.push({ functionName, blockNumber });
      if (functionName === 'resolver') return state.resolver;
      if (functionName === 'settlementRulesHash') return rulesHash;
      if (functionName === 'eventCount') return 2n;
      if (functionName === 'resolved') return state.resolved;
      if (functionName === 'factors') return [{ scope: 3, values: [1n] }, { scope: 1, values: [1n] }];
      if (functionName === 'holdings') return state.held.get(`${String(args[0]).toLowerCase()}:${args[1]}:${args[2]}`) ?? 0n;
      if (functionName === 'payoutFraction') return [1n, 2n];
      throw Error(`Unexpected read ${functionName}`);
    },
    async multicall({ contracts, allowFailure, blockNumber, multicallAddress, batchSize }: any) {
      assert.equal(allowFailure, false);
      assert.equal(multicallAddress, MULTICALL3);
      assert.equal(batchSize, 0);
      state.multicalls.push(contracts);
      return Promise.all(contracts.map((call: any) => market.readContract({ ...call, blockNumber })));
    },
  };
  return { market, state };
}
const service = (market: any, extra: object = {}) => hybridPortfolioService({ catalog: catalog(), market, now: () => at, ...extra });
const claims = [{ scope: 1, mask: '2' }, { scope: 1, mask: '1' }, { scope: 3, mask: '8' }];

test('account returns the catalog manifest, a verified head and traded scopes', async () => {
  const { market, state } = fakeMarket();
  const result = await service(market).account(pool.toUpperCase().replace('0X', '0x'));
  const events = catalog().pools[0].prepared.draft.events;
  assert.equal(result.schema, 'flurbo.hybrid-portfolio-account.v1');
  assert.equal(result.manifest.pool, pool.toLowerCase());
  assert.equal(result.manifest.resolver, resolver.toLowerCase());
  assert.equal(result.manifest.chainId, 10143);
  assert.deepEqual(result.manifest.publication.draft.events.map((e: any) => e.id), events.map((e: any) => e.id));
  assert.deepEqual(result.manifest.publication.draft.events.map((e: any) => e.question), events.map((e: any) => e.question));
  assert.deepEqual(result.snapshot, { blockNumber: '200', blockHash: headHash, timestamp: at });
  assert.deepEqual(result.claimScopes, [3, 1]);
  assert.ok(state.reads.length >= 4 && state.reads.every(read => read.blockNumber === 200n));
});

test('account refuses unknown pools, other chains, stale heads and changed bindings', async () => {
  await assert.rejects(service(fakeMarket().market).account('0x' + '9'.repeat(40)), /^Error: Hybrid pool not found$/);
  await assert.rejects(service(fakeMarket({ chain: 1 }).market).account(pool), /Hybrid market RPC chain mismatch/);
  await assert.rejects(service(fakeMarket().market, { now: () => at + 181 }).account(pool), /Stale chain data/);
  await assert.rejects(service(fakeMarket({ resolver: '0x' + '7'.repeat(40) }).market).account(pool), /Hybrid pool differs from verified catalog/);
});

test('positions read one page at one block, keep claim order and price payouts only after resolution', async () => {
  const unresolved = fakeMarket();
  unresolved.state.held.set(`${owner}:1:2`, 4_000_000n);
  unresolved.state.held.set(`${owner}:3:8`, 4_000_000n);
  let result = await service(unresolved.market).positions(pool, owner.toUpperCase().replace('0X', '0x'), claims);
  assert.equal(result.schema, 'flurbo.hybrid-portfolio-positions.v1');
  assert.equal(result.owner, owner);
  assert.equal(result.resolved, false);
  assert.deepEqual(result.rows.map((row: any) => row.payoutAtoms), [null, null, null]);
  assert.deepEqual(result.rows.map((row: any) => row.quantity), ['4000000', '0', '4000000']);
  assert.equal(unresolved.state.multicalls.length, 1);
  const resolved = fakeMarket();
  resolved.state.resolved = true;
  resolved.state.held.set(`${owner}:1:2`, 4_000_000n);
  resolved.state.held.set(`${owner}:3:8`, 4_000_000n);
  result = await service(resolved.market).positions(pool, owner, claims);
  assert.equal(result.resolved, true);
  assert.deepEqual(result.rows.map((row: any) => row.payoutAtoms), ['2000000', '0', '2000000']);
  assert.deepEqual(result.rows.map((row: any) => row.mask), ['2', '1', '8']);
  assert.deepEqual(result.rows.map((row: any) => row.scope), [1, 1, 3]);
  assert.equal(resolved.state.multicalls.length, 2);
  assert.equal(resolved.state.multicalls[1].length, 2);
  assert.ok(resolved.state.multicalls[1].every((call: any) => call.functionName === 'payoutFraction'));
});

test('positions validate the owner and every claim before any chain read', async () => {
  const { market, state } = fakeMarket();
  const api = service(market);
  for (const wallet of ['0x' + '0'.repeat(40), 'abc']) await assert.rejects(api.positions(pool, wallet, claims), /^Error: Invalid wallet address$/);
  await assert.rejects(api.positions(pool, owner, []), /^Error: Use pages of one to sixty claims$/);
  await assert.rejects(api.positions(pool, owner, Array.from({ length: 61 }, () => claims[0])), /^Error: Use pages of one to sixty claims$/);
  for (const bad of [{ scope: 4, mask: '2' }, { scope: 3, mask: '15' }, { scope: 1, mask: '02' }])
    await assert.rejects(api.positions(pool, owner, [claims[0], bad]), /^Error: Unsupported claim$/);
  assert.equal(state.chainCalls + state.reads.length + state.blocks.length + state.multicalls.length, 0);
});

test('positions fail when the snapshot block changes during the read', async () => {
  const { market, state } = fakeMarket();
  state.stableHash = '0x' + 'cc'.repeat(32);
  await assert.rejects(service(market).positions(pool, owner, claims), /Snapshot changed/);
});

test('positions reuse a verified head for a short window', async () => {
  const reused = fakeMarket(), api = service(reused.market);
  await api.positions(pool, owner, claims);
  await api.positions(pool, owner, claims);
  assert.equal(reused.state.chainCalls, 1);
  const fresh = fakeMarket(), noReuse = service(fresh.market, { headReuseMs: 0 });
  await noReuse.positions(pool, owner, claims);
  await noReuse.positions(pool, owner, claims);
  assert.equal(fresh.state.chainCalls, 2);
});

test('history and collected payouts come from the shared pool indexes', async () => {
  const { market } = fakeMarket();
  const history = { complete: true, logs: [] }, payouts = { complete: true, logs: [], through: 1, target: 1 };
  const indexes = new Map([[pool.toLowerCase(), { history: { refresh: async () => history }, payouts: { refresh: async () => payouts } }]]);
  const api = service(market, { indexes });
  assert.equal(await api.history(pool.toUpperCase().replace('0X', '0x')), history);
  assert.equal(await api.payouts(pool.toUpperCase().replace('0X', '0x')), payouts);
  await assert.rejects(api.history('0x' + '9'.repeat(40)), /^Error: Hybrid pool not found$/);
  await assert.rejects(service(market).history(pool), /^Error: Hybrid history unavailable$/);
});

test('a completed history read is reused briefly, an unfinished one is not', async () => {
  const { market } = fakeMarket();
  let reads = 0, complete = true;
  const indexes: any = new Map([[pool.toLowerCase(), { history: { refresh: async () => ({ complete, logs: [], n: ++reads }) },
    payouts: { refresh: async () => ({ complete, logs: [], n: ++reads }) } }]]);
  const api = service(market, { indexes, indexReuseMs: 60_000 });
  await api.history(pool); await api.history(pool); await api.payouts(pool); await api.payouts(pool);
  assert.equal(reads, 2);
  complete = false;
  const partial = service(market, { indexes, indexReuseMs: 60_000 });
  await partial.history(pool); await partial.history(pool);
  assert.equal(reads, 4);
  const none = service(market, { indexes, indexReuseMs: 0 });
  await none.history(pool); await none.history(pool);
  assert.equal(reads, 6);
});

test('pool indexes anchor on the deployment block with lowercase addresses and build each index once', async () => {
  const { market, state } = fakeMarket(), historyCalls: any[] = [], payoutCalls: any[] = [], fallbackRpc = async () => null;
  const command = async () => null;
  const created = (list: any[], name: string) => (options: any) => { list.push(options); return { refresh: async () => ({ name }) }; };
  const indexes = hybridPoolIndexes({ pools: catalog().pools, market, command, fallbackRpc,
    createHistory: created(historyCalls, 'history'), createPayouts: created(payoutCalls, 'payouts') });
  const entry = indexes.get(pool.toLowerCase())!;
  await Promise.all([entry.history.refresh(), entry.history.refresh()]);
  await entry.payouts.refresh();
  assert.equal(state.blocks.filter(args => args?.blockNumber === 100n).length, 1);
  const manifest = { pool: pool.toLowerCase(), resolver: resolver.toLowerCase(), verifiedBlock: 100, verifiedBlockHash: anchorHash };
  assert.equal(historyCalls.length, 1);
  assert.deepEqual(historyCalls[0].manifest, manifest);
  assert.equal(historyCalls[0].maxBlocks, 10_000);
  assert.equal(historyCalls[0].initialWindowSize, 1000);
  assert.equal(historyCalls[0].command, command);
  assert.equal(payoutCalls.length, 1);
  assert.deepEqual(payoutCalls[0].manifest, manifest);
  assert.equal(payoutCalls[0].fallbackRpc, fallbackRpc);
  assert.equal(hybridPoolIndexes({ pools: catalog().pools, market, command: null }).size, 0);
});

test('a settled pool history is not scanned again once it holds the settlement event', async () => {
  const settledAt = catalog().pools[0].prepared.draft.closesAt + 60;
  const { market } = fakeMarket(), key = `flurbo:pilot:index:v1:${pool.toLowerCase()}`;
  const kv = new Map<string, string>(), gets: string[] = [];
  const command = async (op: string, name: string) => { if (op === 'GET') { gets.push(name); return kv.get(name) ?? null; } return null; };
  let scans = 0, settleOn = Infinity;
  const createHistory = () => ({ refresh: async () => {
    scans++;
    const logs = scans >= settleOn ? [{ address: resolver.toLowerCase(), name: 'Delivered', block: 900 }] : [];
    const value = { through: 1000 * scans, hash: '0x' + 'a'.repeat(64), target: 1000 * scans + 5, logs };
    kv.set(key, JSON.stringify(value));
    return { ...value, complete: false };
  } });
  const indexes = hybridPoolIndexes({ pools: catalog().pools, market, command, createHistory, createPayouts: () => ({ refresh: async () => null }), now: () => settledAt, blockTime: async () => 0 });
  const history = indexes.get(pool.toLowerCase())!.history;
  settleOn = 2;
  await history.refresh();
  const settled = await history.refresh();
  assert.equal(scans, 2);
  assert.equal(settled.complete, false, 'the scan that found the event reports as it was');
  const frozen = await history.refresh();
  assert.equal(scans, 2, 'no scan after the settlement event is indexed');
  assert.equal(frozen.complete, true);
  assert.equal(frozen.target, frozen.through);
  gets.length = 0;
  await history.refresh();
  assert.deepEqual(gets, [], 'a frozen index is not read from storage again');
  const restarted = hybridPoolIndexes({ pools: catalog().pools, market, command, createHistory, createPayouts: () => ({ refresh: async () => null }), now: () => settledAt, blockTime: async () => 0 });
  const after = await restarted.get(pool.toLowerCase())!.history.refresh();
  assert.equal(scans, 2, 'a new process reads the stored index and does not scan');
  assert.equal(after.complete, true);
  kv.set(key, JSON.stringify({ through: 5, hash: '0x' + 'b'.repeat(64), target: 9, logs: [{ address: pool.toLowerCase(), name: 'Traded', block: 3 }] }));
  const open = hybridPoolIndexes({ pools: catalog().pools, market, command, createHistory, createPayouts: () => ({ refresh: async () => null }), now: () => settledAt, blockTime: async () => 0 });
  await open.get(pool.toLowerCase())!.history.refresh();
  assert.equal(scans, 3, 'an unsettled stored index keeps scanning');
  gets.length = 0;
  const trading = hybridPoolIndexes({ pools: catalog().pools, market, command, createHistory, createPayouts: () => ({ refresh: async () => null }),
    now: () => settledAt - 3600, blockTime: async () => 0 });
  await trading.get(pool.toLowerCase())!.history.refresh();
  assert.deepEqual(gets, [], 'an open pool does not read its stored index for settlement');
});

test('the market rpc turns provider range limits into a retryable error', async () => {
  const market = { request: async ({ method }: any) => { if (method === 'eth_getLogs') throw Error('query exceeds block range limit'); throw Error('boom'); } };
  const rpc = hybridMarketRpc(market);
  await assert.rejects(rpc('eth_getLogs', []), (error: any) => error.code === 'LOG_RANGE_LIMIT' && /Hybrid log range rejected/.test(error.message));
  await assert.rejects(rpc('eth_blockNumber', []), /boom/);
});

test('hybrid notices reuse the shared history index', async () => {
  const { market, state } = fakeMarket();
  const value = { complete: true, logs: [], marker: 1 };
  const indexes: any = new Map([[pool.toLowerCase(), { history: { refresh: async () => value }, payouts: { refresh: async () => value } }]]);
  const pools = hybridNoticePools({ pools: catalog().pools, market, source: {}, command: async () => null, indexes });
  assert.equal(await pools[0].service.index.refresh(), value);
  assert.equal(state.blocks.length, 0);
});

function noticeClients(record: any, { delivered = false } = {}) {
  const calls: string[] = [];
  const prepared = record.prepared, events: any[] = prepared.draft.events;
  const market: any = {
    getChainId: async () => { calls.push('market:getChainId'); return 10143; },
    getBlock: async () => { calls.push('market:getBlock'); return { hash: `0x${'9'.repeat(64)}`, number: 200n, timestamp: BigInt(at + 3700) }; },
    readContract: async ({ address, functionName, args = [] }: any) => {
      calls.push(`market:${functionName}`);
      const isPool = address.toLowerCase() === record.pool.toLowerCase();
      return ({ protocolVersion: isPool ? 3 : 4, rulesHash: record.rulesHash, draftHash: prepared.draftHash,
        pool: record.pool, proposer: prepared.proposer, relay: prepared.relay, bond: 1000000n,
        eventCount: events.length, resolver: record.resolver, settlementRulesHash: record.rulesHash, funded: true,
        resolved: delivered, delivered, collateral: '0xa9012a055bd4e0edff8ce09f960291c09d5322dc', routes: 1,
        eventHashes: prepared.eventHashes[Number(args[0])], observationEnds: BigInt(events[Number(args[0])]?.observationEndsAt ?? 0),
        caseState: { phase: delivered ? 3n : 0n, result: delivered ? 2n : 0n, proposal: 0n, challengeUntil: 0n } } as any)[functionName];
    } };
  const source: any = {
    getChainId: async () => { calls.push('source:getChainId'); return 11155111; },
    getBlock: async () => { calls.push('source:getBlock'); return { timestamp: BigInt(at + 3700), number: 50n, hash: `0x${'8'.repeat(64)}` }; },
    readContract: async ({ functionName, args = [] }: any) => {
      calls.push(`source:${functionName}`);
      const item = events.find(event => event.source.questionId === args[0] || BigInt(event.source.questionId) === args[0])?.source ?? events[0].source;
      return ({ getContentHash: item.contentHash, getArbitrator: item.arbitrator, getOpeningTS: BigInt(at + 3600),
        getTimeout: 3600n, getMinBond: 100000000000000n, getBond: delivered ? 100000000000000n : 0n,
        getFinalizeTS: delivered ? BigInt(at + 7200) : 0n, getBestAnswer: `0x${'0'.repeat(63)}1`,
        getHistoryHash: `0x${'0'.repeat(64)}`, isPendingArbitration: false, isFinalized: delivered,
        getDisputeFee: 10n ** 16n, realitio: item.reality, arbitrationRequests: [0n, `0x${'0'.repeat(40)}`, 0n, 0n] } as any)[functionName];
    } };
  return { market, source, calls };
}

test('notices read a delivered pool once', async () => {
  const record = realityCatalog().pools[0];
  const { market, source, calls } = noticeClients(record, { delivered: true });
  const [notice] = hybridNoticePools({ pools: [record], market, source, command: async () => null, indexes: new Map(),
    now: () => at + 9000 });
  const first = await notice.service.status();
  assert.equal(first.delivered, true);
  assert.ok(calls.some(call => call.startsWith('source:')));
  calls.length = 0;
  assert.deepEqual(await notice.service.status(), first);
  assert.deepEqual(calls, []);
});

test('notices skip Reality reads before a question opens', async () => {
  const record = realityCatalog().pools[0];
  const { market, source, calls } = noticeClients(record);
  let clock = at + 3600 - 1;
  const [notice] = hybridNoticePools({ pools: [record], market, source, command: async () => null, indexes: new Map(),
    now: () => clock });
  const early = await notice.service.status();
  assert.equal(calls.some(call => call.startsWith('source:')), false);
  assert.deepEqual(early.cases, [0, 1].map(() => ({ phase: 0, proposal: 0, challengeUntil: 0, court: null })));
  clock = at + 3600;
  const opened = await notice.service.status();
  assert.ok(calls.some(call => call.startsWith('source:')));
  assert.deepEqual(opened.cases, early.cases);
});

test('a closed pool refreshes its notice index at most once an hour', async () => {
  const record = realityCatalog().pools[0];
  let refreshes = 0, complete = true, clock = record.prepared.draft.closesAt + 600;
  const indexes: any = new Map([[record.pool.toLowerCase(), { history: { refresh: async () => {
    refreshes++; return { complete, logs: [] }; } } }]]);
  const [notice] = hybridNoticePools({ pools: [record], market: {}, source: {}, command: async () => null, indexes,
    now: () => clock });
  await notice.service.index.refresh();
  await notice.service.index.refresh();
  assert.equal(refreshes, 1);
  clock += 3600;
  await notice.service.index.refresh();
  assert.equal(refreshes, 2);
  complete = false;
  clock += 3600;
  await notice.service.index.refresh();
  await notice.service.index.refresh();
  assert.equal(refreshes, 4);
  clock = record.prepared.draft.closesAt - 7200;
  complete = true;
  const [open] = hybridNoticePools({ pools: [record], market: {}, source: {}, command: async () => null, indexes,
    now: () => clock });
  await open.service.index.refresh();
  await open.service.index.refresh();
  assert.equal(refreshes, 6);
});
