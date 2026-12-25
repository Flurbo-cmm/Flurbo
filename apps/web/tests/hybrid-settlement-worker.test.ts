import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRealityObservation, hybridCaptureStep, hybridRealityOutcome, hybridSettlementCatalog, hybridSettlementWorker,
  nextHybridAction, nextHybridActions, planRealityAnswer, publicHybridError, readHybridSnapshot,
  realityAnswerBytes } from '../server/hybrid-settlement-worker.mjs';
import { hybridRulesHash } from '../scripts/prepare-hybrid-pilot.mjs';
import { SEPOLIA_REALITY } from '../server/oracle-integration.mjs';
import { evidenceArchive } from '../server/evidence-archive.mjs';
import { digest, settlementRuleHash } from '../server/settlement-rules.mjs';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { at, account, catalog, hybridRecord, pool, realityCatalog, resolver } from './hybrid-catalog-fixture.ts';
import { proofRule } from './proof-fixture.ts';
const state = (phase: number, challengeUntil = 0, arbitrationUntil = 0,
  sourceCaseId = `0x${'0'.repeat(64)}`) =>
  ({ phase, challengeUntil, arbitrationUntil, sourceCaseId });

test('catalog refuses changed rules and missing Kleros adapter', () => {
  const value = catalog();
  assert.equal(hybridSettlementCatalog(value).pools.length, 1);
  const changed = structuredClone(value);
  changed.pools[0].prepared.draft.events[0].rule.decision.value = '5';
  assert.throws(() => hybridSettlementCatalog(changed));
  const noAdapter = structuredClone(value);
  delete noAdapter.pools[0].adapter;
  assert.throws(() => hybridSettlementCatalog(noAdapter));
});

test('mechanical proposal, challenge freeze, deadline and delivery are phase driven', () => {
  const prepared = catalog().pools[0].prepared;
  const snapshot = (now: number, states: any[]) => ({ now, states, prepared,
    delivered: false, resolved: false });
  assert.equal(nextHybridAction(snapshot(at, [state(0), state(0)])), null);
  assert.deepEqual(nextHybridAction(snapshot(at + 3600, [state(0), state(0)])),
    { kind: 'propose', event: 0 });
  assert.deepEqual(nextHybridAction(snapshot(at + 3600, [state(1, at + 7200), state(0)])),
    { kind: 'propose', event: 1 });
  assert.deepEqual(nextHybridAction(snapshot(at + 7200, [state(2, 0, at + 30 * 86400), state(1, at + 7200)])),
    { kind: 'finalize', event: 1 });
  assert.deepEqual(nextHybridAction(snapshot(at + 30 * 86400, [state(2, 0, at + 30 * 86400), state(3)])),
    { kind: 'finalize', event: 0 });
  assert.equal(nextHybridAction(snapshot(at + 30 * 86400,
    [state(2, 0, at + 30 * 86400, `0x${'1'.repeat(64)}`), state(3)])), null);
  assert.deepEqual(nextHybridAction(snapshot(at + 30 * 86400, [state(3), state(3)])),
    { kind: 'deliver' });
  assert.deepEqual(nextHybridAction(snapshot(at + 7200, [state(0), state(0)])),
    { kind: 'finalize', event: 0 });
});

test('catalog requires keeper and answerer for rule-backed Reality events', () => {
  const value = realityCatalog();
  assert.equal(hybridSettlementCatalog(value).pools.length, 1);
  const noKeeper = structuredClone(value);
  delete noKeeper.pools[0].keeper;
  assert.throws(() => hybridSettlementCatalog(noKeeper), /Invalid hybrid pool/);
  const noAnswerer = structuredClone(value);
  delete noAnswerer.pools[0].answerer;
  assert.throws(() => hybridSettlementCatalog(noAnswerer), /Invalid hybrid pool/);
  assert.equal(hybridSettlementCatalog(catalog(['mechanical', 'reality'])).pools.length, 1);
});

const reality = (phase: number) => state(phase);
const realitySnapshot = (now: number, states: any[], routes = ['reality', 'mechanical']) =>
  ({ now, states, prepared: catalog(routes).pools[0].prepared, delivered: false, resolved: false });

test('next actions are independent per event', () => {
  const snapshot = realitySnapshot(at + 3600, [reality(0), reality(0)]);
  assert.deepEqual(nextHybridActions(snapshot),
    [{ kind: 'reality', event: 0 }, { kind: 'propose', event: 1 }]);
  assert.deepEqual(nextHybridAction(snapshot), { kind: 'reality', event: 0 });
});

test('deliver and finalize keep precedence', () => {
  assert.deepEqual(nextHybridActions(realitySnapshot(at + 3600, [reality(3), reality(3)])), [{ kind: 'deliver' }]);
  const late = realitySnapshot(at + 3600 + 3600, [reality(0), reality(0)]);
  assert.deepEqual(nextHybridActions(late), [{ kind: 'finalize', event: 1 }, { kind: 'reality', event: 0 }]);
});

test('answer plan', () => {
  const ready = { now: 200, opensAt: 100, bondWei: '0', finalized: false, pendingArbitration: false,
    observation: { outcome: 2 } };
  assert.equal(planRealityAnswer({ ...ready, now: 99 }), 'waiting_open');
  assert.equal(planRealityAnswer({ ...ready, bondWei: '1' }), 'already_answered');
  assert.equal(planRealityAnswer({ ...ready, finalized: true }), 'already_answered');
  assert.equal(planRealityAnswer({ ...ready, pendingArbitration: true }), 'already_answered');
  assert.equal(planRealityAnswer({ ...ready, observation: null }), 'waiting_source');
  assert.equal(planRealityAnswer(ready), 'answer');
});

test('reader outcomes map to Reality answers', () => {
  assert.equal(realityAnswerBytes[1], `0x${'0'.repeat(64)}`);
  assert.equal(realityAnswerBytes[2], `0x${'0'.repeat(63)}1`);
  assert.equal(realityAnswerBytes[3], `0x${'f'.repeat(64)}`);
});

const origin = 'https://flurbopm.singu.online';
const questionOf = (index: number) => `0x${['a', 'b', '1'][index].repeat(64)}`;
function memory() {
  const values = new Map<string, string>();
  return { values, command: async (op: string, name: string, value?: string, ...options: string[]) => {
    if (op === 'GET') return values.get(name) ?? null;
    if (op === 'SET') {
      if (options.includes('NX') && values.has(name)) return null;
      values.set(name, value || ''); return 'OK';
    }
    if (op === 'DEL') return values.delete(name) ? 1 : 0;
    if (op === 'EVAL') return 1;
    throw Error(`Unexpected Redis operation ${op}`);
  } };
}
const jsonCapture = (rule: any, body = '{"value":4.25}', fetchedAt = at + 30) => ({
  requestedUrl: rule.source.urls[0], finalUrl: rule.source.urls[0], fetchedAt, status: 200,
  contentType: 'application/json', complete: true, body, bytes: Buffer.byteLength(body), sha256: digest(body) });
function publicRequest(store: any) {
  return async (url: string) => {
    const hash = url.slice(url.lastIndexOf('/') + 1);
    const body = Buffer.from(await store.get(hash));
    return { status: 200, redirected: false, url, body: (async function* () { yield body; })(),
      headers: { has: () => false, get: (name: string) => name === 'content-type' ? 'application/json' : null } };
  };
}

test('missing capture after the cutoff freezes a Void observation', async () => {
  const rule = (realityCatalog().pools[0].prepared.draft.events[0] as any).rule;
  const archive = evidenceArchive(memory().command, origin);
  const input = { rule, questionId: questionOf(0), captures: [], attempt: null, archive,
    packetStore: null, owner: account('9'), draftHash: `0x${'1'.repeat(64)}`, origin, request: fetch };
  assert.equal(await buildRealityObservation({ ...input, now: rule.timing.publicationCutoff }), null);
  const observation = await buildRealityObservation({ ...input, now: rule.timing.publicationCutoff + 1 });
  assert.equal(observation?.outcome, 3);
  assert.equal(observation?.answer, realityAnswerBytes[3]);
  assert.match(observation?.evidenceURI || '', /\/api\/pilot\/evidence\/0x[0-9a-f]{64}$/);
});

const keys = { proposer: `0x${'11'.repeat(32)}`, relay: `0x${'22'.repeat(32)}`, answerer: `0x${'33'.repeat(32)}` };
const actor = (name: keyof typeof keys) => privateKeyToAccount(keys[name] as `0x${string}`).address;

function workerFixture({ failChain = false, answeredBond = 0n, finalAtLatest = false, finalAtBlock = false,
  finalAnswer = `0x${'0'.repeat(64)}`, realityBalance = 0n, secondPool = false, failFirstPool = false,
  ls = false, resolved = false, surplus = 0n, blockTime = at + 3700, routes = ['reality', 'reality'],
  finalQuestions = null as number[] | null, answeredQuestions = null as number[] | null,
  failQuestion = null as number | null, capturesFor = null as ((index: number) => any[]) | null,
  relayBalance = 10n ** 18n, relayWrite = null as ((request: any) => Promise<string>) | null } = {}) {
  const first = catalog(routes, { proposer: actor('proposer'), relay: actor('relay'),
    answerer: actor('answerer') }, ls ? { commissionBps: 500 } : {}).pools[0];
  const pools = secondPool ? [first, { ...first, id: 'objective-test-2', pool: account('6'), resolver: account('7'),
    rulesHash: hybridRulesHash(first.prepared, account('7')) }] : [first];
  const events: any[] = pools[0].prepared.draft.events;
  const controls = { failQuestion };
  const redis = memory();
  const archive = evidenceArchive(redis.command, origin);
  const writes: any[] = [], reads: string[] = [];
  const market = {
    getChainId: async () => 10143,
    getBlock: async () => ({ hash: `0x${'9'.repeat(64)}`, number: 200n, timestamp: BigInt(blockTime) }),
    simulateContract: async (request: any) => ({ request }),
    getTransactionReceipt: async () => null,
    estimateContractGas: async () => 127_532n,
    getGasPrice: async () => 102_000_000_000n,
    getBalance: async ({ address }: any) => address.toLowerCase() === actor('relay').toLowerCase() ? relayBalance : 10n ** 18n,
    readContract: async ({ address, functionName, args = [] }: any) => {
      const record = pools.find(item => [item.pool, item.resolver].some(value => value.toLowerCase() === address.toLowerCase()))!;
      if (failFirstPool && record === pools[0] && address.toLowerCase() === record.resolver.toLowerCase())
        throw Error('request to https://secret.example/abc failed');
      const isPool = address.toLowerCase() === record.pool.toLowerCase();
      const prepared = record.prepared;
      reads.push(functionName);
      const values: Record<string, unknown> = {
        protocolVersion: isPool ? (ls ? 5n : 3n) : 4n, liquidity: 10000000n, commissionBps: 500,
        sponsor: prepared.creator, surplus, rulesHash: record.rulesHash, draftHash: prepared.draftHash,
        pool: record.pool, proposer: prepared.proposer, relay: prepared.relay, bond: 1000000n,
        eventCount: BigInt(events.length),
        resolver: record.resolver, settlementRulesHash: record.rulesHash, funded: true, resolved, delivered: resolved,
        collateral: '0xa9012a055bd4e0edff8ce09f960291c09d5322dc', routes: 1n,
        eventHashes: prepared.eventHashes[Number(args[0])], observationEnds: BigInt(at + 3600),
        caseState: { phase: 0n, challengeUntil: 0n, arbitrationUntil: 0n, sourceCaseId: `0x${'0'.repeat(64)}` } };
      return values[functionName];
    },
  };
  const bond = 100000000000000n;
  const source = {
    getChainId: async () => { if (failChain) throw Error('request to https://secret.example/abc failed'); return 11155111; },
    getBlock: async () => ({ timestamp: BigInt(at + 3700), number: 50n, hash: `0x${'8'.repeat(64)}` }),
    getBalance: async () => 10n ** 18n,
    getTransactionReceipt: async () => { const error = Error('pending'); error.name = 'TransactionReceiptNotFoundError'; throw error; },
    simulateContract: async (request: any) => ({ request }),
    readContract: async ({ functionName, args = [], blockNumber }: any) => {
      if (controls.failQuestion !== null && args[0] === questionOf(controls.failQuestion))
        throw Error('request to https://secret.example/abc failed');
      const index = Math.max(0, events.findIndex(event => event.source?.questionId === args[0])), item = events[index].source;
      const final = finalQuestions ? finalQuestions.includes(index)
        : blockNumber === undefined ? finalAtLatest : finalAtBlock;
      const values: Record<string, unknown> = {
        getContentHash: item.contentHash, getArbitrator: item.arbitrator, getOpeningTS: BigInt(at + 3600),
        getTimeout: 3600n, getMinBond: bond,
        getBond: answeredQuestions && !answeredQuestions.includes(index) ? 0n : answeredBond, getFinalizeTS: 0n,
        getBestAnswer: `0x${'0'.repeat(64)}`, getHistoryHash: `0x${'0'.repeat(64)}`,
        isPendingArbitration: false, isFinalized: final,
        getFinalAnswerIfMatches: finalAnswer, getDisputeFee: 10n ** 16n,
        realitio: item.reality, arbitrationRequests: [0n, account('1'), 0n, 0n], balanceOf: realityBalance };
      return values[functionName];
    },
  };
  const capturesOf = capturesFor || ((index: number) => [jsonCapture(events[index].rule)]);
  const captureStore = { list: async (ruleHash: string) => {
      const index = events.findIndex(event => settlementRuleHash(event.rule) === ruleHash);
      return index < 0 ? [] : capturesOf(index);
    }, put: async () => ({}), recordAttempt: async () => true, latestAttempt: async () => null };
  const packetStore = { put: async () => { throw Error('unused'); }, get: async () => { throw Error('unused'); } };
  const answererWallet = { writeContract: async (request: any) => {
    writes.push(request); return `0x${String(writes.length).repeat(64)}`; } };
  const build = (extra: Record<string, unknown> = {}) => hybridSettlementWorker({ pools, market, source, command: redis.command, archive,
    captureStore, packetStore, origin,
    oracleEvidence: { putRelay: async (evidence: string) => `${origin}/api/oracle/evidence/${keccak256(toHex(evidence))}` },
    marketRpcUrl: 'https://market.example', sourceRpcUrl: 'https://source.example',
    proposerPrivateKey: keys.proposer, relayPrivateKey: keys.relay, answererPrivateKey: keys.answerer,
    answererWallet, proposerWallet: {}, request: publicRequest(archive),
    relayWallet: { writeContract: relayWrite || (async (request: any) => {
      writes.push(request); return `0x${String(writes.length).repeat(64)}`; }) },
    now: () => at + 3700, ...extra });
  return { build, writes, reads, redis, bond, pool: first.pool, controls, events, source, market };
}

test('answer is submitted once across restarts', async () => {
  const { build, writes, bond } = workerFixture();
  await build().tick();
  await build().tick();
  for (const index of [0, 1]) {
    const calls = writes.filter(call => call.args[0] === questionOf(index));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].functionName, 'submitAnswer');
    assert.equal(calls[0].value, bond);
    assert.equal(calls[0].args[1], realityAnswerBytes[2]);
    assert.equal(calls[0].args[2], 0n);
  }
  const worker = build();
  await worker.tick();
  assert.equal(writes.length, 2);
  assert.equal(worker.status().lastError, null);
});

test('worker errors are masked', async () => {
  const { build } = workerFixture({ failChain: true });
  const worker = build();
  await worker.tick();
  assert.equal(worker.status().lastError, 'objective-test event 0 answer ANSWER_FAILED: Hybrid settlement source or transaction request failed; objective-test event 1 answer ANSWER_FAILED: Hybrid settlement source or transaction request failed');
});

test('non-boolean final Reality answers deliver as Void', () => {
  assert.equal(hybridRealityOutcome(`0x${'0'.repeat(64)}`), 1);
  assert.equal(hybridRealityOutcome(`0x${'0'.repeat(63)}1`), 2);
  assert.equal(hybridRealityOutcome(`0x${'f'.repeat(64)}`), 3);
  assert.equal(hybridRealityOutcome(`0x${'0'.repeat(63)}2`), 3);
  assert.throws(() => hybridRealityOutcome('0x01'), /Reality answer is malformed/);
});

test('relay waits for the finalized Sepolia block before reporting', async () => {
  const yes = `0x${'0'.repeat(63)}1`;
  const waiting = workerFixture({ answeredBond: 10n ** 14n, finalAtLatest: true, finalAtBlock: false, finalAnswer: yes });
  const worker = waiting.build();
  await worker.tick();
  assert.equal(waiting.writes.some(call => call.functionName === 'reportReality'), false);
  assert.equal(worker.status().lastError, null);
  const ready = workerFixture({ answeredBond: 10n ** 14n, finalAtLatest: true, finalAtBlock: true, finalAnswer: yes });
  await ready.build().tick();
  const report = ready.writes.find(call => call.functionName === 'reportReality');
  assert.equal(report.args[0], 0);
  assert.equal(report.args[1], 2);
  assert.match(report.args[3], /\/api\/oracle\/evidence\/0x[0-9a-f]{64}$/);
});

test('one failing pool does not stop the next pool', async () => {
  const { build, writes } = workerFixture({ secondPool: true, failFirstPool: true });
  const worker = build();
  await worker.tick();
  assert.equal(writes.filter(call => call.functionName === 'submitAnswer').length, 2);
  assert.equal(worker.status().lastError, 'objective-test snapshot SNAPSHOT_FAILED: Hybrid settlement source or transaction request failed');
});

const yes = `0x${'0'.repeat(63)}1`;
const journalOf = (address: string, event: number) => `flurbo:hybrid-settlement:v1:${address.toLowerCase()}:reality:${event}`;
const answeredTo = (writes: any[]) => writes.filter(call => call.functionName === 'submitAnswer').map(call => call.args[0]);
const finalFirst = { answeredBond: 10n ** 14n, answeredQuestions: [0], finalQuestions: [0], finalAnswer: yes };

test('a failing event does not block later events', async () => {
  const { build, writes } = workerFixture({ routes: ['reality', 'reality', 'reality'], failQuestion: 0 });
  const worker = build();
  await worker.tick();
  assert.deepEqual(answeredTo(writes), [questionOf(1), questionOf(2)]);
  const failure = worker.status().events['objective-test']['0'];
  assert.equal(failure.stage, 'answer');
  assert.equal(failure.code, 'ANSWER_FAILED');
  assert.equal(typeof failure.since, 'string');
  assert.equal(worker.status().lastError,
    'objective-test event 0 answer ANSWER_FAILED: Hybrid settlement source or transaction request failed');
  assert.doesNotMatch(worker.status().lastError, /secret\.example/);
});

test('a pending transaction on one event does not stop later events', async () => {
  const { build, writes } = workerFixture({ answeredBond: 10n ** 14n, finalQuestions: [0, 1], finalAnswer: yes });
  const worker = build();
  const reports = () => writes.filter(call => call.functionName === 'reportReality').map(call => call.args[0]);
  await worker.tick();
  assert.deepEqual(reports(), [0]);
  await worker.tick();
  assert.deepEqual(reports(), [0, 1]);
});

test('one Monad transaction per pool per tick while answers continue', async () => {
  const { build, writes } = workerFixture({ routes: ['reality', 'reality', 'reality'], ...finalFirst });
  await build().tick();
  const monad = writes.filter(call => ['reportReality', 'propose', 'finalize', 'deliver'].includes(call.functionName));
  assert.deepEqual(monad.map(call => [call.functionName, call.args[0]]), [['reportReality', 0]]);
  assert.deepEqual(answeredTo(writes), [questionOf(1), questionOf(2)]);
});

test('a relay without MON is reported per event and frees its journal', async () => {
  const { build, writes, redis, pool: address } = workerFixture({ ...finalFirst, relayBalance: 0n });
  const worker = build();
  await worker.tick();
  assert.equal(writes.some(call => call.functionName === 'reportReality'), false);
  assert.equal(await redis.command('GET', journalOf(address, 0)), null);
  const failure = worker.status().events['objective-test']['0'];
  assert.deepEqual({ ...failure, since: typeof failure.since }, { stage: 'report', code: 'RELAY_GAS_LOW', since: 'string' });
  assert.match(worker.status().lastError, /objective-test event 0 report RELAY_GAS_LOW: Hybrid relay wallet needs MON for gas/);
});

test('a write rejected before broadcast clears its journal', async () => {
  const relayWrite = async (): Promise<string> => { throw Object.assign(Error('wrapped'), { name: 'ContractFunctionExecutionError',
    cause: Object.assign(Error('x'), { name: 'InsufficientFundsError' }) }); };
  const { build, redis, pool: address } = workerFixture({ ...finalFirst, relayWrite });
  const worker = build();
  await worker.tick();
  assert.equal(await redis.command('GET', journalOf(address, 0)), null);
  assert.equal(worker.status().events['objective-test']['0'].code, 'RELAY_GAS_LOW');
});

test('an uncertain write keeps its journal and later events still run', async () => {
  const relayWrite = async (): Promise<string> => { throw Object.assign(Error('timeout'), { name: 'TimeoutError' }); };
  const { build, writes, redis, pool: address } = workerFixture({ routes: ['reality', 'reality', 'reality'],
    ...finalFirst, relayWrite });
  const worker = build();
  await worker.tick();
  assert.equal(await redis.command('GET', journalOf(address, 0)), 'preparing');
  assert.equal(worker.status().events['objective-test']['0'].code, 'SUBMISSION_UNCERTAIN');
  assert.match(worker.status().lastError,
    /SUBMISSION_UNCERTAIN: Hybrid settlement submission uncertain; inspect the wallet before retrying/);
  assert.deepEqual(answeredTo(writes), [questionOf(1), questionOf(2)]);
});

test('public errors map to stable codes and unknown errors to their stage', () => {
  assert.deepEqual(publicHybridError(Error('Hybrid relay wallet needs MON for gas'), 'report'),
    { code: 'RELAY_GAS_LOW', message: 'Hybrid relay wallet needs MON for gas' });
  assert.deepEqual(publicHybridError(Error('Sepolia answer signer needs ETH for bond and gas'), 'answer'),
    { code: 'ANSWERER_ETH_LOW', message: 'Sepolia answer signer needs ETH for bond and gas' });
  assert.deepEqual(publicHybridError(Error('fetch https://rpc.example/KEY failed'), 'capture'),
    { code: 'CAPTURE_FAILED', message: 'Hybrid settlement source or transaction request failed' });
});

test('an event error clears when the event succeeds', async () => {
  const { build, controls } = workerFixture({ failQuestion: 0 });
  const worker = build();
  await worker.tick();
  assert.equal(worker.status().events['objective-test']['0'].code, 'ANSWER_FAILED');
  controls.failQuestion = null;
  await worker.tick();
  assert.deepEqual(worker.status().events, {});
  assert.equal(worker.status().lastError, null);
});

test('a relay without gas no longer stops answers for later questions', async () => {
  const rules = catalog(['reality', 'reality', 'reality']).pools[0].prepared.draft.events.map((event: any) => event.rule);
  const fixture = workerFixture({ routes: ['reality', 'reality', 'reality'], ...finalFirst, relayBalance: 0n,
    capturesFor: (index: number) => index === 1 ? [] : [jsonCapture(rules[index], '{"value":4.25}')] });
  const worker = fixture.build();
  await worker.tick();
  const answers = fixture.writes.filter(call => call.functionName === 'submitAnswer');
  assert.equal(answers.find(call => call.args[0] === questionOf(1))?.args[1], realityAnswerBytes[3]);
  assert.equal(answers.find(call => call.args[0] === questionOf(2))?.args[1], realityAnswerBytes[2]);
  assert.equal(worker.status().events['objective-test']['0'].code, 'RELAY_GAS_LOW');
  const answered = worker.status().answers;
  assert.equal(answered[`${fixture.pool}-1`], 'submitted');
  assert.equal(answered[`${fixture.pool}-2`], 'submitted');
});

test('answerer withdraws its Reality credit once', async () => {
  const funded = workerFixture({ realityBalance: 10n ** 14n });
  await funded.build().tick();
  await funded.build().tick();
  const withdrawals = funded.writes.filter(call => call.functionName === 'withdraw');
  assert.equal(withdrawals.length, 1);
  assert.equal(withdrawals[0].address.toLowerCase(), SEPOLIA_REALITY.toLowerCase());
  const dust = workerFixture({ realityBalance: 10n ** 14n - 1n });
  await dust.build().tick();
  assert.equal(dust.writes.some(call => call.functionName === 'withdraw'), false);
});

test('credentialed rules wait for an uploaded proof', () => {
  const proof = proofRule(), start = proof.timing.scheduledAt, end = proof.timing.publicationCutoff;
  assert.equal(hybridCaptureStep(proof, start - 1, false), 'outside-window');
  assert.equal(hybridCaptureStep(proof, end + 1, false), 'outside-window');
  assert.equal(hybridCaptureStep(proof, start + 60, true), 'retained');
  assert.equal(hybridCaptureStep(proof, start + 60, false), 'proof-pending');
  assert.equal(hybridCaptureStep(proof, start, false), 'proof-pending');
  assert.equal(hybridCaptureStep(proof, end, false), 'proof-pending');
  const chain = catalog().pools[0].prepared.draft.events[0].rule;
  assert.equal(hybridCaptureStep(chain, chain.timing.scheduledAt + 1, false), 'fetch');
  assert.equal(hybridCaptureStep(chain, chain.timing.scheduledAt + 1, true), 'retained');
  assert.equal(hybridCaptureStep(chain, chain.timing.scheduledAt - 1, false), 'outside-window');
});

function snapshotMarket(record: any, pool_: Record<string, unknown> = {}) {
  const prepared = record.prepared;
  return { getChainId: async () => 10143,
    getBlock: async () => ({ hash: `0x${'9'.repeat(64)}`, number: 200n, timestamp: BigInt(at + 3700) }),
    estimateContractGas: async () => 127_532n, getGasPrice: async () => 102_000_000_000n,
    getBalance: async () => 10n ** 18n,
    readContract: async ({ address, functionName, args = [] }: any) => {
      const isPool = address.toLowerCase() === record.pool.toLowerCase();
      const values: Record<string, unknown> = { protocolVersion: isPool ? 3 : 4, rulesHash: record.rulesHash,
        draftHash: prepared.draftHash, pool: record.pool, proposer: prepared.proposer, relay: prepared.relay,
        bond: 1000000n, eventCount: prepared.draft.events.length, resolver: record.resolver,
        settlementRulesHash: record.rulesHash, funded: true, resolved: false, delivered: false,
        collateral: '0xa9012a055bd4e0edff8ce09f960291c09d5322dc', routes: 0,
        eventHashes: prepared.eventHashes[Number(args[0])],
        observationEnds: BigInt(prepared.draft.events[Number(args[0])]?.observationEndsAt ?? 0),
        caseState: { phase: 0n, challengeUntil: 0n, arbitrationUntil: 0n, sourceCaseId: `0x${'0'.repeat(64)}` },
        ...(isPool ? pool_ : {}) };
      if (!(functionName in values)) throw Error(`Unexpected ${functionName}`);
      return values[functionName];
    } };
}

test('v5 records require pool protocol 5 and the committed depth and commission', async () => {
  const record = hybridRecord({ commissionBps: 500 });
  assert.equal(record.prepared.schema, 'flurbo.hybrid-prepared.v5');
  const good = { protocolVersion: 5, liquidity: 10000000n, commissionBps: 500, sponsor: record.prepared.creator };
  const snapshot = await readHybridSnapshot(record, snapshotMarket(record, good));
  assert.equal(snapshot.states.length, 2);
  assert.equal(snapshot.blockNumber, 200n);
  for (const change of [{ protocolVersion: 3 }, { liquidity: 10000001n }, { commissionBps: 1000 }])
    await assert.rejects(() => readHybridSnapshot(record, snapshotMarket(record, { ...good, ...change })),
      /Hybrid pool differs from verified catalog/);
});

test('v4 records still require pool protocol 3', async () => {
  const record = hybridRecord();
  assert.equal(record.prepared.schema, 'flurbo.hybrid-prepared.v4');
  assert.equal((await readHybridSnapshot(record, snapshotMarket(record))).states.length, 2);
  await assert.rejects(() => readHybridSnapshot(record, snapshotMarket(record, { protocolVersion: 5 })),
    /Hybrid pool differs from verified catalog/);
});

test('v5 records require the pool sponsor to be the creator', async () => {
  const record = hybridRecord({ commissionBps: 500 });
  const good = { protocolVersion: 5, liquidity: 10000000n, commissionBps: 500, sponsor: record.prepared.creator };
  assert.equal((await readHybridSnapshot(record, snapshotMarket(record, good))).states.length, 2);
  for (const sponsor of [account('2'), `0x${'0'.repeat(40)}`, undefined])
    await assert.rejects(() => readHybridSnapshot(record, snapshotMarket(record, { ...good, sponsor })),
      /Hybrid pool differs from verified catalog/);
});

test('closed protocol 5 pool returns its surplus to the sponsor once', async () => {
  const fixture = workerFixture({ ls: true, surplus: 2_000_000n });
  const journal = `flurbo:hybrid-settlement:v1:${fixture.pool.toLowerCase()}:sweep:closed`;
  const worker = fixture.build();
  await worker.tick();
  const sweeps = fixture.writes.filter(call => call.functionName === 'withdrawSurplus');
  assert.equal(sweeps.length, 1);
  assert.equal(sweeps[0].address.toLowerCase(), fixture.pool.toLowerCase());
  assert.deepEqual(sweeps[0].args, []);
  assert.equal(sweeps[0].account.address, actor('relay'));
  assert.equal(worker.status().sweeps['objective-test'], 'submitted');
  assert.match(fixture.redis.values.get(journal) || '', /^0x[0-9a-f]{64}$/);
  const again = fixture.build();
  await again.tick();
  assert.equal(fixture.writes.filter(call => call.functionName === 'withdrawSurplus').length, 1);
  assert.equal(again.status().sweeps['objective-test'], 'pending');
  assert.equal(again.status().lastError, null);
});

test('settled protocol 5 pool returns the rest under its own journal', async () => {
  const fixture = workerFixture({ ls: true, resolved: true, surplus: 1_500_000n });
  const base = `flurbo:hybrid-settlement:v1:${fixture.pool.toLowerCase()}:sweep`;
  fixture.redis.values.set(`${base}:closed`, `0x${'e'.repeat(64)}`);
  const worker = fixture.build();
  await worker.tick();
  assert.equal(fixture.writes.filter(call => call.functionName === 'withdrawSurplus').length, 1);
  assert.equal(fixture.writes.some(call => ['finalize', 'deliver', 'reportReality'].includes(call.functionName)), false);
  assert.match(fixture.redis.values.get(`${base}:settled`) || '', /^0x[0-9a-f]{64}$/);
  assert.equal(worker.status().lastError, null);
});

test('no sweep below the minimum, before close or on a protocol 3 pool', async () => {
  const dust = workerFixture({ ls: true, surplus: 999_999n });
  const idle = dust.build();
  await idle.tick();
  assert.equal(dust.writes.some(call => call.functionName === 'withdrawSurplus'), false);
  assert.equal(idle.status().sweeps['objective-test'], 'idle');
  const open = workerFixture({ ls: true, surplus: 5_000_000n, blockTime: at - 7200 });
  await open.build().tick();
  assert.equal(open.reads.includes('surplus'), false);
  assert.equal(open.writes.some(call => call.functionName === 'withdrawSurplus'), false);
  const fixed = workerFixture({ surplus: 5_000_000n });
  await fixed.build().tick();
  assert.equal(fixed.reads.includes('surplus'), false);
  assert.equal(fixed.writes.some(call => call.functionName === 'withdrawSurplus'), false);
});

test('a pool is not read before its first question ends or it closes', async () => {
  const fixture = workerFixture();
  let clock = at - 3600 - 301;
  const worker = fixture.build({ now: () => clock });
  await worker.tick();
  assert.deepEqual(fixture.reads, []);
  clock = at - 3600 - 300;
  await worker.tick();
  assert.ok(fixture.reads.includes('caseState'));
});

test('a delivered pool is checked at most once an hour', async () => {
  const fixture = workerFixture({ resolved: true });
  let clock = at + 3700;
  const worker = fixture.build({ now: () => clock });
  await worker.tick();
  assert.ok(fixture.reads.includes('delivered'));
  fixture.reads.length = 0;
  clock += 60;
  await worker.tick();
  assert.deepEqual(fixture.reads, []);
  clock += 3600;
  await worker.tick();
  assert.ok(fixture.reads.includes('delivered'));
  assert.equal(worker.status().lastError, null);
});

test('a delivered pool with a pending sweep stays watched', async () => {
  const fixture = workerFixture({ ls: true, resolved: true, surplus: 1_500_000n });
  const worker = fixture.build();
  await worker.tick();
  assert.equal(worker.status().sweeps['objective-test'], 'submitted');
  fixture.reads.length = 0;
  await worker.tick();
  assert.ok(fixture.reads.includes('surplus'));
});

test('a pool whose reads fail backs off, doubling up to thirty minutes, and resets after a good read', async () => {
  const fixture = workerFixture({ resolved: true });
  const read = fixture.market.readContract;
  let broken = true, attempts = 0;
  fixture.market.readContract = async (input: any) => { if (input.functionName === 'delivered') attempts++; if (broken) throw Error('quota'); return read(input); };
  let clock = at + 3700;
  const worker = fixture.build({ now: () => clock });
  const gaps = [];
  for (let step = 0; step < 16; step++) {
    const before = attempts;
    await worker.tick();
    if (attempts > before) gaps.push(clock);
    clock += 120;
  }
  const spacing = gaps.slice(1).map((t, i) => t - gaps[i]);
  assert.deepEqual(spacing.slice(0, 3), [240, 480, 960], 'waits double after each failure');
  assert.ok(gaps.length <= 5, 'sixteen ticks make at most five attempts');
  assert.match(worker.status().lastError, /SNAPSHOT_FAILED/);
  broken = false;
  clock += 1800;
  await worker.tick();
  assert.equal(worker.status().lastError, null);
});

test('a failed Reality credit check also waits an hour', async () => {
  const fixture = workerFixture({ resolved: true });
  let checks = 0;
  fixture.source.readContract = async (input: any) => { if (input.functionName === 'balanceOf') { checks++; throw Error('down'); } throw Error('unexpected'); };
  let clock = at + 3700;
  const worker = fixture.build({ now: () => clock });
  await worker.tick();
  clock += 120;
  await worker.tick();
  assert.equal(checks, 1);
});

test('answer wallet Reality credit is checked at most once an hour', async () => {
  const fixture = workerFixture({ resolved: true });
  const read = fixture.source.readContract;
  let checks = 0;
  fixture.source.readContract = async (input: any) => { if (input.functionName === 'balanceOf') checks++; return read(input); };
  let clock = at + 3700;
  const worker = fixture.build({ now: () => clock });
  await worker.tick();
  assert.equal(checks, 1);
  clock += 60;
  await worker.tick();
  assert.equal(checks, 1);
  clock += 3600;
  await worker.tick();
  assert.equal(checks, 2);
});

function captureFixture() {
  const fixture = workerFixture({ capturesFor: () => [] });
  const stored = new Map<string, any[]>(), control = { storage: true, fetched: 0 };
  const guard = () => { if (!control.storage) throw Error('Session storage unavailable'); };
  const captureStore = {
    list: async (hash: string) => { guard(); return stored.get(hash) || []; },
    put: async (hash: string, capture: any) => { guard(); stored.set(hash, [...(stored.get(hash) || []), capture]); return {}; },
    recordAttempt: async () => { guard(); return true; }, latestAttempt: async () => { guard(); return null; } };
  const request = async (url: string) => {
    control.fetched++;
    const body = Buffer.from('{"value":4.25}');
    return { status: 200, redirected: false, url, body: (async function* () { yield body; })(),
      headers: { has: () => false, get: (name: string) => name === 'content-type' ? 'application/json' : null } };
  };
  let clock = at + 60;
  const worker = fixture.build({ captureStore, request, now: () => clock });
  const run = async (ticks: number) => { for (let i = 0; i < ticks; i++) { await worker.tick(); clock += 120; } };
  return { ...fixture, worker, stored, control, run, setClock: (t: number) => { clock = t; } };
}

test('sources are captured while the Monad RPC is down', async () => {
  const f = captureFixture();
  f.market.readContract = async () => { throw Error('quota'); };
  await f.run(1);
  assert.equal(f.stored.size, 2);
  assert.equal(f.worker.status().captures['objective-test-0'].state, 'captured');
  assert.match(f.worker.status().lastError || '', /SNAPSHOT_FAILED/);
  await f.run(5);
  assert.equal(f.control.fetched, 2, 'a stored first reading is not fetched again');
});

test('a reading taken while storage is down is held and stored with its own time', async () => {
  const f = captureFixture();
  f.control.storage = false;
  await f.run(3);
  assert.equal(f.control.fetched, 2);
  assert.equal(f.stored.size, 0);
  assert.equal(f.worker.status().captures['objective-test-0'].state, 'held');
  assert.match(f.worker.status().lastError || '', /capture CAPTURE_FAILED/);
  f.setClock(at + 3700);
  f.control.storage = true;
  await f.run(1);
  assert.equal(f.stored.size, 2);
  for (const [capture] of f.stored.values()) assert.equal(capture.fetchedAt, at + 60);
  assert.equal(f.worker.status().captures['objective-test-0'].state, 'captured');
});

test('no answer is built while a held reading is not stored yet', async () => {
  const f = captureFixture();
  f.control.storage = false;
  await f.run(1);
  f.setClock(at + 3700);
  await f.run(1);
  assert.equal(f.writes.length, 0);
  assert.equal([...f.redis.values.keys()].some(key => key.endsWith(':observation')), false);
});

test('a source that cannot be read is reported as missing', async () => {
  const f = captureFixture();
  const worker = f.build({ request: async () => { throw Error('down'); }, now: () => at + 60 });
  await worker.tick();
  assert.deepEqual(worker.status().captures['objective-test-0'],
    { state: 'missing', opensAt: at, closesAt: at + 3600 });
});
