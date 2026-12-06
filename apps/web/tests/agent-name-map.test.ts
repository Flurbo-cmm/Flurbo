import test from 'node:test';
import assert from 'node:assert/strict';
import { agentNameMap, traderLabel } from '../src/agent-name-map.ts';

const A = '0xb092B4A733C40d73674805290Bb24dAF06498f27', B = '0x1111111111111111111111111111111111111111';
const profile = (address: string, verified = true, resolves = true) => ({ resolves, address,
  accounts: [{ chainId: 10143, address, verified, expiresAt: '9999999999' }] });

test('maps a trading wallet to its name only when the name resolves and the wallet signed consent', () => {
  const map = agentNameMap({ agents: [
    { name: 'momentum.flurbo-agents.eth', status: 'active', profile: profile(A) },
    { name: 'unsigned.flurbo-agents.eth', status: 'active', profile: profile(B, false) },
    { name: 'gone.flurbo-agents.eth', status: 'pruned', profile: null },
  ] });
  assert.equal(map.get(A.toLowerCase()), 'momentum.flurbo-agents.eth');
  assert.equal(map.has(B.toLowerCase()), false);
  assert.equal(map.size, 1);
});

test('ignores consent for another chain and malformed bodies', () => {
  const other = { name: 'x.flurbo-agents.eth', status: 'active', profile: { resolves: true, address: A, accounts: [{ chainId: 1, address: A, verified: true }] } };
  assert.equal(agentNameMap({ agents: [other] }).size, 0);
  assert.equal(agentNameMap(null).size, 0);
  assert.equal(agentNameMap({ agents: 'nope' }).size, 0);
});

test('labels a trader by name or by a short address', () => {
  const map = new Map([[A.toLowerCase(), 'momentum.flurbo-agents.eth']]);
  assert.deepEqual(traderLabel(A, map), { name: 'momentum.flurbo-agents.eth', text: 'momentum.flurbo-agents.eth' });
  assert.deepEqual(traderLabel(B, map), { name: null, text: '0x1111...1111' });
});
