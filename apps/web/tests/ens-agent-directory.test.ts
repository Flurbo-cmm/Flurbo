import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ensAgentDirectory } from '../server/ens-agent-directory.mjs';

function manifestFile(agents: any[]) {
  const dir = mkdtempSync(join(tmpdir(), 'ens-agents-')), path = join(dir, 'ens-agents.json');
  writeFileSync(path, JSON.stringify({ schema: 'flurbo.ens-agents.v1', chainId: 11155111, parent: 'flurbo-agents.eth', subregistry: '0x0000000000000000000000000000000000000002', agents }));
  return path;
}

const entry = { label: 'alpha', name: 'alpha.flurbo-agents.eth', address: '0x0000000000000000000000000000000000000003', agentId: '4', resolver: '0x0000000000000000000000000000000000000005', status: 'active' };

test('lists active fleet names with their resolved profiles and caches reads', async () => {
  const reads: string[] = [];
  const dir = ensAgentDirectory({ manifestPath: manifestFile([entry, { ...entry, label: 'old', name: 'old.flurbo-agents.eth', status: 'pruned' }]), discover: async () => [],
    read: async (name: string, opts: any) => { reads.push(`${name}:${opts.agentId}`); return { name, resolves: true }; } });
  const first = await dir.handle({ method: 'GET', path: '/api/agent-names' });
  assert.equal(first.status, 200);
  assert.equal(first.body.parent, 'flurbo-agents.eth');
  assert.deepEqual(first.body.agents.map((a: any) => [a.name, a.status, a.profile?.resolves ?? null]), [['alpha.flurbo-agents.eth', 'active', true], ['old.flurbo-agents.eth', 'pruned', null]]);
  await dir.handle({ method: 'GET', path: '/api/agent-names' });
  assert.deepEqual(reads, ['alpha.flurbo-agents.eth:4'], 'pruned agents are not resolved and reads are cached');
});

test('looks up any valid name and passes the fleet agent id when known', async () => {
  const dir = ensAgentDirectory({ manifestPath: manifestFile([entry]), discover: async () => [], read: async (name: string, opts: any) => ({ name, agentId: opts.agentId ?? null }) });
  assert.deepEqual((await dir.handle({ method: 'GET', path: '/api/agent-names/alpha.flurbo-agents.eth' })).body.profile, { name: 'alpha.flurbo-agents.eth', agentId: '4' });
  assert.equal((await dir.handle({ method: 'GET', path: '/api/agent-names/someone.eth' })).body.profile.agentId, null);
  for (const bad of ['/api/agent-names/UPPER.eth', '/api/agent-names/no-tld', '/api/agent-names/a..eth', '/api/agent-names/' + 'x'.repeat(260) + '.eth'])
    assert.equal((await dir.handle({ method: 'GET', path: bad })).status, 400, bad);
  assert.equal((await dir.handle({ method: 'POST', path: '/api/agent-names' })).status, 405);
});

test('reports an empty fleet when no manifest exists and hides read failures', async () => {
  const empty = ensAgentDirectory({ manifestPath: join(tmpdir(), 'missing-ens-agents.json'), discover: async () => [], read: async () => ({}) });
  assert.deepEqual((await empty.handle({ method: 'GET', path: '/api/agent-names' })).body, { parent: null, chainId: 11155111, agents: [] });
  const failing = ensAgentDirectory({ manifestPath: manifestFile([entry]), discover: async () => [], read: async () => { throw new Error('rpc https://secret.example/key'); } });
  const result = await failing.handle({ method: 'GET', path: '/api/agent-names/alpha.flurbo-agents.eth' });
  assert.equal(result.status, 503);
  assert.doesNotMatch(JSON.stringify(result.body), /secret/);
});

test('names issued on chain appear without a manifest entry, and wallets map to their names', async () => {
  const wallet = '0x00000000000000000000000000000000000000aB';
  const dir = ensAgentDirectory({ manifestPath: manifestFile([entry]),
    discover: async () => [{ label: 'issued', name: 'issued.flurbo-agents.eth' }, { label: 'gone', name: 'gone.flurbo-agents.eth' }],
    read: async (name: string) => name === 'gone.flurbo-agents.eth' ? { name, resolves: false, address: null } : { name, resolves: true, address: name === 'issued.flurbo-agents.eth' ? wallet : entry.address } });
  const body = (await dir.handle({ method: 'GET', path: '/api/agent-names' })).body;
  assert.deepEqual(body.agents.map((a: any) => [a.name, a.status]).sort(), [['alpha.flurbo-agents.eth', 'active'], ['gone.flurbo-agents.eth', 'pruned'], ['issued.flurbo-agents.eth', 'active']]);
  const wallets = await dir.namedWallets();
  assert.equal(wallets.get(wallet.toLowerCase()), 'issued.flurbo-agents.eth');
  assert.equal(wallets.has('0x0000000000000000000000000000000000000000'), false);
});
