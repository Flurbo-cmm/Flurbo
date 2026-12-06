import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeFunctionData, encodeAbiParameters, encodeFunctionData } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { ALL_ROLES, CONTEXT_KEY, ENS_SEPOLIA, OWNER_SUBNAME_ROLES, consentTypedData, factoryAbi, registryAbi, resolverAbi, agentSetter } from '../shared/ens-agents.mjs';
import { ensIssuer, fleetFromLogs, REGISTERED_TOPIC } from '../server/ens-agent-issuer.mjs';

const FLEET = { parent: 'flurbo-agents.eth', subregistry: '0x6E78bdD576bA5a3f8802B6F54692B51268D78BE6', owner: '0xF1feA08EbBa92eD342Acc5639dB312C3694Bc391', fromBlock: 1 };
const issuerKey = generatePrivateKey(), issuerAddress = privateKeyToAccount(issuerKey).address;
const NOW = 1_800_000_000;

function harness({ status = 0, named = [] as string[] } = {}) {
  const sent: any[] = [];
  const chain = {
    async labelStatus() { return status; },
    async parentExpiry() { return 1_828_120_776n; },
    async namedWallets() { return new Set(named.map(w => w.toLowerCase())); },
    async send(request: any) { sent.push(request); return { hash: `0x${String(sent.length).padStart(64, '0')}`, proxy: request.functionName === 'deployProxy' ? '0x00000000000000000000000000000000000000aa' : null }; },
    async liveStats() { return { chainId: 10143, ausd: '5', transactions: 3, updatedAt: NOW }; },
  };
  return { sent, issuer: ensIssuer({ fleet: FLEET, issuerKey, chain, now: () => NOW }) };
}

async function consent(label: string, expiresAt: number, key = generatePrivateKey()) {
  const agent = privateKeyToAccount(key);
  const signature = await agent.signTypedData(consentTypedData({ name: `${label}.flurbo-agents.eth`, recordsChainId: 11155111, accountChainId: 10143, account: agent.address, expiresAt: BigInt(expiresAt) }));
  return { wallet: agent.address, signature };
}

test('prepare returns the exact name, expiry and the signing command', () => {
  const { issuer } = harness();
  const p = issuer.prepare({ label: 'alpha', wallet: '0xb092B4A733C40d73674805290Bb24dAF06498f27' });
  assert.equal(p.name, 'alpha.flurbo-agents.eth');
  assert.equal(p.expiresAt, NOW + 365 * 86400);
  assert.match(p.command, /flurbo-agent sign-ens-consent --name alpha\.flurbo-agents\.eth --expires \d+/);
  assert.throws(() => issuer.prepare({ label: 'Bad.Label', wallet: '0xb092B4A733C40d73674805290Bb24dAF06498f27' }), /label/i);
});

test('issues a name in three transactions and leaves the issuer with no resolver rights', async () => {
  const { sent, issuer } = harness();
  const expiresAt = NOW + 365 * 86400, { wallet, signature } = await consent('alpha', expiresAt);
  const result = await issuer.issue({ label: 'alpha', wallet, expiresAt, signature, strategy: 'Joint forecasts', markets: ['flb-3'] });
  assert.equal(result.name, 'alpha.flurbo-agents.eth');
  assert.equal(sent.length, 3);

  assert.equal(sent[0].address.toLowerCase(), ENS_SEPOLIA.factory.toLowerCase());
  const deploy = decodeFunctionData({ abi: factoryAbi, data: encodeCall(sent[0]) });
  const init = decodeFunctionData({ abi: resolverAbi, data: deploy.args[2] as `0x${string}` });
  assert.deepEqual((init.args[0] as any[]).map(g => [g.account.toLowerCase(), g.roleBitmap]), [[FLEET.owner.toLowerCase(), ALL_ROLES], [issuerAddress.toLowerCase(), ALL_ROLES]]);

  assert.equal(sent[1].address, '0x00000000000000000000000000000000000000aa');
  assert.equal(sent[1].functionName, 'multicall');
  const inner = (sent[1].args[0] as `0x${string}`[]).map(data => decodeFunctionData({ abi: resolverAbi, data }));
  assert.deepEqual(inner.map(c => c.functionName), ['grantSetterRoles', 'revokeRootRoles']);
  assert.deepEqual(inner[0].args, [agentSetter(CONTEXT_KEY), wallet]);
  assert.deepEqual(inner[1].args, [ALL_ROLES, issuerAddress]);

  assert.equal(sent[2].address, FLEET.subregistry);
  assert.deepEqual(sent[2].args, ['alpha', FLEET.owner, '0x0000000000000000000000000000000000000000', '0x00000000000000000000000000000000000000aa', OWNER_SUBNAME_ROLES, 1_828_120_776n]);
});

const encodeCall = (request: any) => encodeFunctionData({ abi: request.abi, functionName: request.functionName, args: request.args });

test('refuses a taken label, a wallet that already has a name, and a bad consent', async () => {
  const expiresAt = NOW + 365 * 86400;
  const ok = await consent('alpha', expiresAt);
  await assert.rejects(harness({ status: 2 }).issuer.issue({ label: 'alpha', ...ok, expiresAt, strategy: 's', markets: [] }), /taken/);
  await assert.rejects(harness({ named: [ok.wallet] }).issuer.issue({ label: 'alpha', ...ok, expiresAt, strategy: 's', markets: [] }), /already has/);
  const other = await consent('beta', expiresAt);
  await assert.rejects(harness().issuer.issue({ label: 'alpha', wallet: ok.wallet, signature: other.signature, expiresAt, strategy: 's', markets: [] }), /consent/i);
  await assert.rejects(harness().issuer.issue({ label: 'alpha', ...ok, expiresAt: expiresAt + 1, strategy: 's', markets: [] }), /consent/i);
  const tooLong = NOW + 3 * 365 * 86400, far = await consent('alpha', tooLong);
  await assert.rejects(harness().issuer.issue({ label: 'alpha', ...far, expiresAt: tooLong, strategy: 's', markets: [] }), /expiry/i);
});

test('issues one name at a time so the issuer nonce never collides', async () => {
  const { sent, issuer } = harness();
  const expiresAt = NOW + 365 * 86400;
  const [a, b] = await Promise.all([consent('one', expiresAt), consent('two', expiresAt)]);
  await Promise.all([issuer.issue({ label: 'one', ...a, expiresAt, strategy: 's', markets: [] }), issuer.issue({ label: 'two', ...b, expiresAt, strategy: 's', markets: [] })]);
  assert.deepEqual(sent.filter(r => r.functionName === 'register').map(r => r.args[0]), ['one', 'two']);
  assert.deepEqual(sent.map(r => r.functionName), ['deployProxy', 'multicall', 'register', 'deployProxy', 'multicall', 'register']);
});

test('fleet names are discovered from the registry events', () => {
  const data = encodeAbiParameters([{ type: 'string' }, { type: 'address' }, { type: 'uint64' }], ['momentum', FLEET.owner, 1_828_120_776n]);
  const logs = [{ topics: [REGISTERED_TOPIC], data, blockNumber: 5n }, { topics: ['0x' + '0'.repeat(64)], data: '0x', blockNumber: 6n },
    { topics: [REGISTERED_TOPIC], data: encodeAbiParameters([{ type: 'string' }, { type: 'address' }, { type: 'uint64' }], ['Bad.Label', FLEET.owner, 1n]), blockNumber: 7n }];
  assert.deepEqual(fleetFromLogs(logs, 'flurbo-agents.eth'), [{ label: 'momentum', name: 'momentum.flurbo-agents.eth', block: 5 }]);
  assert.equal(REGISTERED_TOPIC, '0x2fe093918572373e9f1f0368f414dffd0043a74ae8c9fd7b0e390b26a0d20b6e');
});
