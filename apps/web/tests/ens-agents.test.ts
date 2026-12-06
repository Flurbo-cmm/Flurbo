import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeFunctionData, hashDomain, hashStruct, keccak256, namehash, parseAbi, stringToHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import {
  ENS_SEPOLIA, MONAD_TESTNET, agentContext, agentRegistrationKey, agentSetter, accountProofKey, accountsKey, coinTypeForChain,
  consentTypedData, decodeAccountProof, decodeAccounts, decodePaymentPreference, encodeAccountProof, encodeAccounts,
  fleetRecordCalls, interopAddress, parseAgentContext, paymentPreference, readAgentProfile, resolverAbi, validLabel,
} from '../shared/ens-agents.mjs';

const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';

test('interop addresses follow the ENSIP-25 and ENSIP-31 examples', () => {
  assert.equal(interopAddress(1, '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432'), '0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432');
  assert.equal(interopAddress(1, null), '0x00010000010100');
  assert.equal(agentRegistrationKey(1, '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432', 167n),
    'agent-registration[0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432][167]');
  assert.equal(interopAddress(11155111, ENS_SEPOLIA.agentRegistry).slice(0, 18), '0x0001000003aa36a7');
});

test('payment preference encodes and decodes the ENSIP-31 example exactly', () => {
  const value = paymentPreference([{ chainId: 1, token: USDC }, { chainId: 8453, token: BASE_USDC }, { chainId: 1, token: null }]);
  assert.equal(value, '0x00010000010114a0b86991c6218b36c1d19d4a2e9eb0ce3606eb480001000002210514833589fcd6edb6e08f4c7c32d4f71b54bda0291300010000010100');
  assert.deepEqual(decodePaymentPreference(value), [
    { chainId: 1, token: USDC.toLowerCase() }, { chainId: 8453, token: BASE_USDC.toLowerCase() }, { chainId: 1, token: null }]);
  assert.equal(decodePaymentPreference('0x0001000001'), null, 'a malformed record is ignored as a whole');
  assert.deepEqual(decodePaymentPreference(paymentPreference([{ chainId: MONAD_TESTNET.chainId, token: MONAD_TESTNET.ausd }])),
    [{ chainId: 10143, token: MONAD_TESTNET.ausd.toLowerCase() }]);
});

test('owned account listings and proofs round trip', () => {
  const a = privateKeyToAccount(generatePrivateKey()).address, b = privateKeyToAccount(generatePrivateKey()).address;
  assert.equal(accountsKey(10143), 'accounts[10143]');
  assert.equal(accountProofKey(10143, a), `accounts[10143][${a.toLowerCase()}]`);
  assert.deepEqual(decodeAccounts(encodeAccounts([a, b])), [a, b]);
  const proof = encodeAccountProof(1_900_000_000n, '0x1234');
  assert.deepEqual(decodeAccountProof(proof), { expiresAt: 1_900_000_000n, signature: '0x1234' });
});

test('consent typed data matches the ENSIP-28 domain and type hashes', () => {
  const typed = consentTypedData({ name: 'alpha.flurbo-agents.eth', recordsChainId: 11155111, accountChainId: 10143, account: USDC, expiresAt: 1n });
  assert.equal(hashDomain({ domain: typed.domain, types: { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }] } }),
    '0x0e8de794261382cbb6e04b05bebc36d7e32e3461ee7f992d81fb7236a1419cd6');
  assert.equal(keccak256(stringToHex('Consent(bytes32 node,uint256 accountChainId,address account,uint256 expiresAt)')),
    '0x8dff32c14409d396587044aa7663b77f60b1d374ec13710f3f0acdc3a810a94d');
  assert.equal(typed.message.node, namehash('alpha.flurbo-agents.eth'));
  assert.ok(hashStruct({ data: typed.message, primaryType: 'Consent', types: typed.types }));
});

test('agent context is bounded JSON that round trips', () => {
  const value = agentContext({ strategy: 'Joint forecast vs pool quotes', markets: ['flb-3'], stats: { trades: 4, balance: '12.5', updatedAt: 1 } });
  assert.deepEqual(parseAgentContext(value)?.markets, ['flb-3']);
  assert.equal(parseAgentContext('not json')?.text, 'not json');
  assert.throws(() => agentContext({ strategy: 'x'.repeat(5000), markets: [] }));
});

test('labels are lowercase DNS-safe single labels', () => {
  assert.ok(validLabel('momentum-1'));
  for (const bad of ['', 'Alpha', 'a.b', '-x', 'x'.repeat(64)]) assert.equal(validLabel(bad), false, bad);
});

test('fleet records are resolver calls on the agent name', () => {
  const agent = privateKeyToAccount(generatePrivateKey()).address;
  const calls = fleetRecordCalls({ name: 'alpha.flurbo-agents.eth', agent, agentId: 7n, context: agentContext({ strategy: 's', markets: ['flb-3'] }),
    web: 'https://flurbo.tech/agents/names/alpha.flurbo-agents.eth', proof: encodeAccountProof(2n, '0xab') });
  const decoded = calls.map(data => decodeFunctionData({ abi: resolverAbi, data }));
  const texts = Object.fromEntries(decoded.filter(c => c.functionName === 'setText').map(c => [c.args[1], c.args[2]]));
  const datas = Object.fromEntries(decoded.filter(c => c.functionName === 'setData').map(c => [c.args[1], c.args[2]]));
  const addrs = decoded.filter(c => c.functionName === 'setAddress').map(c => c.args[1]);
  assert.equal(texts['agent-endpoint[web]'], 'https://flurbo.tech/agents/names/alpha.flurbo-agents.eth');
  assert.equal(texts[agentRegistrationKey(11155111, ENS_SEPOLIA.agentRegistry, 7n)], '1');
  assert.deepEqual(decodeAccounts(datas['accounts[10143]']), [agent]);
  assert.ok(datas[accountProofKey(10143, agent)]);
  assert.deepEqual(decodePaymentPreference(datas['payment-preference']), [{ chainId: 10143, token: MONAD_TESTNET.ausd.toLowerCase() }]);
  assert.deepEqual(addrs.sort(), [60n, coinTypeForChain(10143)].sort());
  assert.ok(decoded.every(c => c.args[0] === decoded[0].args[0]), 'every record targets the same DNS-encoded name');
});

test('the agent setter grant only covers its context text key', () => {
  const decoded = decodeFunctionData({ abi: resolverAbi, data: agentSetter('agent-context') });
  assert.equal(decoded.functionName, 'setText');
  assert.equal(decoded.args[1], 'agent-context');
  assert.equal(decoded.args[2], '');
});

// A fake public client that answers the resolver reads made through the Universal Resolver.
function fakeClient(records: { texts: Record<string, string>, datas: Record<string, `0x${string}`>, addr?: `0x${string}`, resolver?: `0x${string}` }) {
  const read = parseAbi(['function text(bytes32,string) view returns (string)', 'function data(bytes32,string) view returns (bytes)', 'function addr(bytes32,uint256) view returns (bytes)']);
  return {
    chain: { id: 11155111 },
    async readContract({ functionName, args }: { functionName: string, args: any[] }) {
      if (functionName === 'resolve') {
        const call = decodeFunctionData({ abi: read, data: args[1] });
        const key = call.args[1] as any;
        const { encodeAbiParameters } = await import('viem');
        if (call.functionName === 'text') return [encodeAbiParameters([{ type: 'string' }], [records.texts[key] ?? '']), records.resolver ?? '0x0000000000000000000000000000000000000001'];
        if (call.functionName === 'data') return [encodeAbiParameters([{ type: 'bytes' }], [records.datas[key] ?? '0x']), records.resolver ?? '0x0000000000000000000000000000000000000001'];
        return [encodeAbiParameters([{ type: 'bytes' }], [records.addr ?? '0x']), records.resolver ?? '0x0000000000000000000000000000000000000001'];
      }
      throw new Error(`unexpected ${functionName}`);
    },
  };
}

async function signedFleetRecords(name: string, expiresAt: bigint, signerKey?: `0x${string}`) {
  const agentKey = generatePrivateKey(), agent = privateKeyToAccount(agentKey);
  const signer = privateKeyToAccount(signerKey ?? agentKey);
  const typed = consentTypedData({ name, recordsChainId: 11155111, accountChainId: 10143, account: agent.address, expiresAt });
  const signature = await signer.signTypedData(typed);
  return {
    agent: agent.address,
    texts: { 'agent-context': agentContext({ strategy: 'joint forecast', markets: ['flb-3'], stats: { trades: 2, balance: '10', updatedAt: 5 } }),
      'agent-endpoint[web]': 'https://flurbo.tech/x', [agentRegistrationKey(11155111, ENS_SEPOLIA.agentRegistry, 9n)]: '1' },
    datas: { [accountsKey(10143)]: encodeAccounts([agent.address]), [accountProofKey(10143, agent.address)]: encodeAccountProof(expiresAt, signature),
      'payment-preference': paymentPreference([{ chainId: 10143, token: MONAD_TESTNET.ausd }]) },
    addr: agent.address.toLowerCase() as `0x${string}`,
  };
}

test('a profile verifies the trading account consent signed by that account', async () => {
  const name = 'alpha.flurbo-agents.eth', future = BigInt(Math.floor(Date.now() / 1000) + 86400);
  const r = await signedFleetRecords(name, future);
  const profile = await readAgentProfile(fakeClient(r) as any, name, { agentId: 9n });
  assert.equal(profile.resolves, true);
  assert.equal(profile.address, r.agent);
  assert.deepEqual(profile.accounts.map((a: any) => [a.address, a.verified]), [[r.agent, true]]);
  assert.deepEqual(profile.payment, [{ chainId: 10143, token: MONAD_TESTNET.ausd.toLowerCase() }]);
  assert.equal(profile.registry?.agentId, '9');
  assert.equal(profile.context?.stats?.trades, 2);
});

test('a consent signed by someone else, or expired, does not verify', async () => {
  const name = 'alpha.flurbo-agents.eth', future = BigInt(Math.floor(Date.now() / 1000) + 86400);
  const forged = await signedFleetRecords(name, future, generatePrivateKey());
  assert.equal((await readAgentProfile(fakeClient(forged) as any, name, { agentId: 9n })).accounts[0].verified, false);
  const expired = await signedFleetRecords(name, 5n);
  assert.equal((await readAgentProfile(fakeClient(expired) as any, name, { agentId: 9n })).accounts[0].verified, false);
  const other = await signedFleetRecords('beta.flurbo-agents.eth', future);
  assert.equal((await readAgentProfile(fakeClient(other) as any, name, { agentId: 9n })).accounts[0].verified, false, 'consent is bound to the name');
});

test('a name without records does not resolve', async () => {
  const profile = await readAgentProfile(fakeClient({ texts: {}, datas: {}, resolver: '0x0000000000000000000000000000000000000000' }) as any, 'ghost.flurbo-agents.eth', {});
  assert.equal(profile.resolves, false);
  assert.deepEqual(profile.accounts, []);
});
