import assert from 'node:assert/strict';
import { test } from 'node:test';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { alice, bob, setup } from './agent-fixture.ts';
import { IssueError } from '../server/ens-agent-issuer.mjs';

// Agent ENS names from the signed-in dashboard: only the owner of a runtime agent with a verified wallet may
// ask for one, and the name always points to that verified wallet.
function fakeNames(named = new Map<string, string>()) {
  const calls: any[] = [];
  return { calls, ensNames: {
    parent: 'flurbo-agents.eth',
    limit: async () => {},
    directory: { namedWallets: async () => named, forget: (name: string) => calls.push(['forget', name]) },
    issuer: {
      prepare: ({ label, wallet }: any) => { calls.push(['prepare', label, wallet]); return { name: `${label}.flurbo-agents.eth`, expiresAt: 2_000_000_000, command: 'flurbo-agent sign-ens-consent' }; },
      issue: async (input: any) => { calls.push(['issue', input]); if (input.label === 'taken') throw new IssueError(409, 'taken.flurbo-agents.eth is taken.');
        named.set(input.wallet.toLowerCase(), `${input.label}.flurbo-agents.eth`); return { name: `${input.label}.flurbo-agents.eth`, resolver: '0x' + 'aa'.repeat(20), transactions: ['0x1', '0x2', '0x3'] }; },
    },
  } };
}

async function runtimeAgentWithWallet(s: ReturnType<typeof setup>, associate = true) {
  const agent = (await s.call(alice, 'POST', '/api/agents', { kind: 'runtime', name: 'Named agent', markets: ['pilot'] })).body;
  if (!associate) return { agent, wallet: null };
  const wallet = privateKeyToAccount(generatePrivateKey());
  const challenge = (await s.call(alice, 'POST', `/api/agents/${agent.id}/wallet/challenge`, { wallet: wallet.address })).body;
  assert.equal((await s.call(alice, 'POST', `/api/agents/${agent.id}/wallet/verify`, { id: challenge.id, signature: await wallet.signMessage({ message: challenge.message }) })).status, 200);
  return { agent, wallet };
}

test('a server without names says so and refuses to issue', async () => {
  const s = setup(), { agent } = await runtimeAgentWithWallet(s);
  assert.deepEqual((await s.call(alice, 'GET', `/api/agents/${agent.id}`)).body.ens, { available: false, name: null });
  assert.equal((await s.call(alice, 'POST', `/api/agents/${agent.id}/ens/prepare`, { label: 'alpha' })).status, 503);
});

test('the owner of a runtime agent with a verified wallet gets a name for that wallet only', async () => {
  const s = setup(), names = fakeNames(), api = s.make({ ensNames: names.ensNames });
  const call = (login: string, method: string, path: string, input?: unknown) => s.call(login, method, path, input, api);
  const bare = await runtimeAgentWithWallet(s, false);
  assert.equal((await call(alice, 'POST', `/api/agents/${bare.agent.id}/ens/prepare`, { label: 'alpha' })).status, 400, 'needs a verified wallet');

  const { agent, wallet } = await runtimeAgentWithWallet(s);
  assert.equal((await call(bob, 'POST', `/api/agents/${agent.id}/ens/prepare`, { label: 'alpha' })).status, 404, 'only the owner');
  assert.equal((await call(alice, 'POST', `/api/agents/${agent.id}/ens/prepare`, { label: 'alpha', wallet: '0x' + '11'.repeat(20) })).status, 400, 'the wallet is never chosen by the request');
  const prepared = await call(alice, 'POST', `/api/agents/${agent.id}/ens/prepare`, { label: 'alpha' });
  assert.equal(prepared.status, 200);
  assert.deepEqual(names.calls[0], ['prepare', 'alpha', wallet!.address.toLowerCase()]);

  assert.equal((await call(alice, 'POST', `/api/agents/${agent.id}/ens`, { label: 'taken', expiresAt: 2_000_000_000, signature: '0x' + '22'.repeat(65) })).status, 409);
  const issued = await call(alice, 'POST', `/api/agents/${agent.id}/ens`, { label: 'alpha', expiresAt: 2_000_000_000, signature: '0x' + '22'.repeat(65) });
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  const sent = names.calls.find(c => c[0] === 'issue' && c[1].label === 'alpha')[1];
  assert.equal(sent.wallet, wallet!.address.toLowerCase());
  assert.deepEqual(sent.markets, ['pilot']);
  assert.ok(names.calls.some(c => c[0] === 'forget' && c[1] === 'alpha.flurbo-agents.eth'));
  assert.deepEqual((await call(alice, 'GET', `/api/agents/${agent.id}`)).body.ens, { available: true, name: 'alpha.flurbo-agents.eth', parent: 'flurbo-agents.eth' });
});
