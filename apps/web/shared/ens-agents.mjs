// ENS identities for Flurbo trading agents (ENSv2 on Sepolia).
// Records follow ENSIP-25 (agent registry link), ENSIP-26 (agent context and endpoints),
// ENSIP-28 (name-owned accounts with signed consent) and ENSIP-31 (payment preferences).
import { decodeAbiParameters, decodeFunctionResult, encodeAbiParameters, encodeFunctionData, getAddress, namehash, parseAbi,
  toHex, verifyTypedData, zeroAddress } from 'viem';
import { packetToBytes } from 'viem/ens';

export const ENS_SEPOLIA = Object.freeze({
  chainId: 11155111,
  universalResolver: '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe',
  ethRegistry: '0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4',
  factory: '0xda70306c98e97ece36f997a21368e53298572991',
  resolverImplementation: '0x115eb53f0c60696633855f90b138178fb40b2b2c',
  userRegistryImplementation: '0x0822d199699f0a9d378617817a1439663234a126',
  agentRegistry: '0x8004A818BFB912233c491871b3d84c89A494BD9e',
});
export const MONAD_TESTNET = Object.freeze({ chainId: 10143, ausd: '0xa9012a055bd4e0eDfF8Ce09f960291C09D5322dC' });

export const ALL_ROLES = BigInt('0x1111111111111111111111111111111111111111111111111111111111111111');
export const OWNER_SUBNAME_ROLES = [12n, 16n, 20n, 24n].reduce((bits, shift) => bits | (1n << shift), 0n)
  | [12n, 16n, 20n, 24n, 28n].reduce((bits, shift) => bits | ((1n << shift) << 128n), 0n);
export const CONTEXT_KEY = 'agent-context';
export const WEB_KEY = 'agent-endpoint[web]';
export const MCP_KEY = 'agent-endpoint[mcp]';
export const PAYMENT_KEY = 'payment-preference';
const MAX_CONTEXT = 2048;

export const resolverAbi = parseAbi([
  'function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls)',
  'function setText(bytes name, string key, string value)',
  'function setData(bytes name, string key, bytes value)',
  'function setAddress(bytes name, uint256 coinType, bytes addressBytes)',
  'function grantSetterRoles(bytes setter, address account)',
  'function grantRootRoles(uint256 roleBitmap, address account)',
  'function revokeRootRoles(uint256 roleBitmap, address account)',
  'function multicall(bytes[] calls) returns (bytes[] results)',
  'error EACUnauthorizedAccountRoles(uint256 resource, uint256 roleBitmap, address account)',
]);
export const registryAbi = parseAbi([
  'function initialize((address account, uint256 roleBitmap)[] grants)',
  'function getState(uint256 anyId) view returns ((uint8 status, uint64 expiry, address latestOwner, uint256 tokenId, uint256 resource))',
  'function getSubregistry(string label) view returns (address)',
  'function getResolver(string label) view returns (address)',
  'function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expires) returns (uint256 tokenId)',
  'function setResolver(uint256 anyId, address resolver)',
  'function setSubregistry(uint256 tokenId, address registry)',
]);
export const factoryAbi = parseAbi([
  'function deployProxy(address implementation, uint256 salt, bytes data) returns (address)',
  'event ProxyDeployed(address indexed sender, address indexed proxyAddress, uint256 salt, address implementation)',
]);
export const agentRegistryAbi = parseAbi([
  'function register(string agentURI) returns (uint256 agentId)',
  'function ownerOf(uint256 agentId) view returns (address)',
  'function tokenURI(uint256 agentId) view returns (string)',
  'event Registered(uint256 indexed agentId, string agentURI, address indexed owner)',
]);
export const universalResolverAbi = parseAbi([
  'function resolve(bytes name, bytes data) view returns (bytes result, address resolver)',
]);
const readAbi = parseAbi([
  'function text(bytes32 node, string key) view returns (string)',
  'function data(bytes32 node, string key) view returns (bytes)',
  'function addr(bytes32 node, uint256 coinType) view returns (bytes)',
]);

export const dnsName = name => toHex(packetToBytes(name));
export const validLabel = label => typeof label === 'string' && /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(label);
export const coinTypeForChain = chainId => chainId === 1 ? 60n : (0x80000000n | BigInt(chainId));

const hexBytes = (value, bytes) => value.toString(16).padStart(bytes * 2, '0');
function minimalBytes(n) { let hex = BigInt(n).toString(16); if (hex.length % 2) hex = '0' + hex; return hex; }

// ERC-7930 interoperable address for an EVM chain; a null target means the chain's native asset.
export function interopAddress(chainId, address) {
  const ref = minimalBytes(chainId), target = address ? getAddress(address).slice(2).toLowerCase() : '';
  return `0x0001${'0000'}${hexBytes(ref.length / 2, 1)}${ref}${hexBytes(target.length / 2, 1)}${target}`;
}

export const agentRegistrationKey = (chainId, registry, agentId) => `agent-registration[${interopAddress(chainId, registry)}][${BigInt(agentId)}]`;

export function paymentPreference(entries) {
  return /** @type {`0x${string}`} */ ('0x' + entries.map(e => interopAddress(e.chainId, e.token).slice(2)).join(''));
}

export function decodePaymentPreference(hex) {
  const s = String(hex ?? '').replace(/^0x/, '').toLowerCase(), out = [];
  if (!/^[0-9a-f]*$/.test(s) || s.length % 2) return null;
  let i = 0;
  const take = n => { if (i + n * 2 > s.length) throw new Error('short'); const part = s.slice(i, i + n * 2); i += n * 2; return part; };
  try {
    while (i < s.length) {
      if (take(2) !== '0001' || take(2) !== '0000') return null;
      const refLen = parseInt(take(1), 16), ref = refLen ? parseInt(take(refLen), 16) : 0;
      const addrLen = parseInt(take(1), 16);
      if (addrLen !== 0 && addrLen !== 20) return null;
      out.push({ chainId: ref, token: addrLen ? '0x' + take(addrLen) : null });
    }
  } catch { return null; }
  return out;
}

export const accountsKey = chainId => `accounts[${chainId}]`;
export const accountProofKey = (chainId, account) => `accounts[${chainId}][${String(account).toLowerCase()}]`;
export const encodeAccounts = accounts => encodeAbiParameters(accounts.map(() => ({ type: 'address' })), accounts.map(a => getAddress(a)));
export function decodeAccounts(hex) {
  const s = String(hex ?? '0x').replace(/^0x/, '');
  if (!s || s.length % 64) return [];
  return [...decodeAbiParameters(Array.from({ length: s.length / 64 }, () => ({ type: 'address' })), `0x${s}`)];
}
export const encodeAccountProof = (expiresAt, signature) => encodeAbiParameters([{ type: 'uint256' }, { type: 'bytes' }], [BigInt(expiresAt), signature]);
export function decodeAccountProof(hex) {
  try { const [expiresAt, signature] = decodeAbiParameters([{ type: 'uint256' }, { type: 'bytes' }], hex); return { expiresAt, signature }; }
  catch { return null; }
}

export function consentTypedData({ name, recordsChainId, accountChainId, account, expiresAt }) {
  return {
    domain: { name: 'ENS Name Owned Accounts', version: '1', chainId: recordsChainId },
    types: { Consent: [{ name: 'node', type: 'bytes32' }, { name: 'accountChainId', type: 'uint256' }, { name: 'account', type: 'address' }, { name: 'expiresAt', type: 'uint256' }] },
    primaryType: 'Consent',
    message: { node: namehash(name), accountChainId: BigInt(accountChainId), account: getAddress(account), expiresAt: BigInt(expiresAt) },
  };
}

export function agentContext({ strategy, markets, stats, agentId }) {
  const value = JSON.stringify({ schema: 'flurbo.agent.v1', strategy: String(strategy), markets: [...markets].map(String),
    ...(agentId != null ? { agentId: String(agentId) } : {}), ...(stats ? { stats } : {}) });
  if (value.length > MAX_CONTEXT) throw new Error(`Agent context is ${value.length} characters; the limit is ${MAX_CONTEXT}.`);
  return value;
}
export function parseAgentContext(value) {
  if (!value) return null;
  try { const parsed = JSON.parse(value); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed; } catch {}
  return { text: String(value) };
}

// The setter calldata whose grant lets an agent write one text key on its own resolver.
export const agentSetter = key => encodeFunctionData({ abi: resolverAbi, functionName: 'setText', args: ['0x', key, ''] });

export function fleetRecordCalls({ name, agent, agentId, context, web, mcp, proof }) {
  const dns = dnsName(name), text = (key, value) => encodeFunctionData({ abi: resolverAbi, functionName: 'setText', args: [dns, key, value] });
  const data = (key, value) => encodeFunctionData({ abi: resolverAbi, functionName: 'setData', args: [dns, key, value] });
  const addr = coinType => encodeFunctionData({ abi: resolverAbi, functionName: 'setAddress', args: [dns, coinType, getAddress(agent)] });
  return [
    addr(60n), addr(coinTypeForChain(MONAD_TESTNET.chainId)),
    text(CONTEXT_KEY, context),
    ...(web ? [text(WEB_KEY, web)] : []),
    ...(mcp ? [text(MCP_KEY, mcp)] : []),
    ...(agentId != null ? [text(agentRegistrationKey(ENS_SEPOLIA.chainId, ENS_SEPOLIA.agentRegistry, agentId), '1')] : []),
    data(accountsKey(MONAD_TESTNET.chainId), encodeAccounts([agent])),
    ...(proof ? [data(accountProofKey(MONAD_TESTNET.chainId, agent), proof)] : []),
    data(PAYMENT_KEY, paymentPreference([{ chainId: MONAD_TESTNET.chainId, token: MONAD_TESTNET.ausd }])),
  ];
}

// Reads one record through the Universal Resolver. Returns null when the name has no resolver or no record.
async function resolveRecord(client, name, functionName, args) {
  const node = namehash(name);
  try {
    const [result, resolver] = await client.readContract({ address: ENS_SEPOLIA.universalResolver, abi: universalResolverAbi, functionName: 'resolve',
      args: [dnsName(name), encodeFunctionData({ abi: readAbi, functionName, args: [node, ...args] })] });
    if (!resolver || resolver === zeroAddress) return null;
    return { value: decodeFunctionResult({ abi: readAbi, functionName, data: result }), resolver };
  } catch { return null; }
}

async function verifyConsent(client, name, chainId, account, proofHex) {
  const proof = proofHex ? decodeAccountProof(proofHex) : null;
  if (!proof || proof.expiresAt <= BigInt(Math.floor(Date.now() / 1000)) || proof.signature === '0x') return { verified: false, expiresAt: proof ? String(proof.expiresAt) : null };
  const typed = consentTypedData({ name, recordsChainId: ENS_SEPOLIA.chainId, accountChainId: chainId, account, expiresAt: proof.expiresAt });
  let verified = false;
  try { verified = typeof client.verifyTypedData === 'function' ? await client.verifyTypedData({ address: account, ...typed, signature: proof.signature })
    : await verifyTypedData({ address: account, ...typed, signature: proof.signature }); } catch { verified = false; }
  return { verified, expiresAt: String(proof.expiresAt) };
}

// Resolves an agent's public profile. agentId comes from the fleet manifest so the ENSIP-25 key can be checked.
export async function readAgentProfile(client, name, options = {}) {
  let { agentId } = options;
  const chainId = MONAD_TESTNET.chainId;
  const text = key => resolveRecord(client, name, 'text', [key]), data = key => resolveRecord(client, name, 'data', [key]);
  const [context, web, mcp, accounts, payment, addr] = await Promise.all([text(CONTEXT_KEY), text(WEB_KEY), text(MCP_KEY),
    data(accountsKey(chainId)), data(PAYMENT_KEY), resolveRecord(client, name, 'addr', [60n])]);
  const parsedContext = parseAgentContext(context?.value ?? '');
  if (agentId == null && /^[0-9]{1,30}$/.test(String(parsedContext?.agentId ?? ''))) agentId = BigInt(parsedContext.agentId);
  const registryKey = agentId != null ? agentRegistrationKey(ENS_SEPOLIA.chainId, ENS_SEPOLIA.agentRegistry, agentId) : null;
  const registryRecord = registryKey ? await text(registryKey) : null;
  const listed = accounts ? decodeAccounts(accounts.value) : [];
  const verifiedAccounts = await Promise.all(listed.map(async address => {
    const proof = await data(accountProofKey(chainId, address));
    return { chainId, address, ...(await verifyConsent(client, name, chainId, address, proof?.value)) };
  }));
  const address = addr?.value && addr.value !== '0x' ? getAddress(addr.value) : null;
  const resolver = [context, web, accounts, payment, addr].find(r => r?.resolver)?.resolver ?? null;
  return {
    name, resolves: !!address, resolver, address,
    context: parsedContext,
    endpoints: { web: web?.value || null, mcp: mcp?.value || null },
    accounts: verifiedAccounts,
    payment: payment?.value ? decodePaymentPreference(payment.value) : null,
    registry: registryKey && registryRecord?.value ? { chainId: ENS_SEPOLIA.chainId, address: ENS_SEPOLIA.agentRegistry, agentId: String(agentId), key: registryKey } : null,
  };
}
