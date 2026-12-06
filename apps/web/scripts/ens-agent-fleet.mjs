// Manages the Flurbo agent fleet as ENSv2 subnames on Sepolia.
//
//   node apps/web/scripts/ens-agent-fleet.mjs setup <parent.eth>                       (owner key)
//   node apps/web/scripts/ens-agent-fleet.mjs spawn <label> --strategy "..." --markets flb-3[,..]   (owner and agent keys)
//   node apps/web/scripts/ens-agent-fleet.mjs publish <label> [--check-forbidden]      (agent key)
//   node apps/web/scripts/ens-agent-fleet.mjs prune <label>                            (owner key)
//   node apps/web/scripts/ens-agent-fleet.mjs evolve --min-ausd <amount> [--dry-run]   (owner key)
//   node apps/web/scripts/ens-agent-fleet.mjs status
//   node apps/web/scripts/ens-agent-fleet.mjs grant-issuer <address>                   (owner key; registrar role only)
//   node apps/web/scripts/ens-agent-fleet.mjs revoke-issuer <address>                  (owner key)
//
// Keys come from the environment only: FLURBO_ENS_OWNER_KEY (owns the parent name) and FLURBO_ENS_AGENT_KEY
// (the agent's own trading wallet; the same address trades on Monad and signs on Sepolia).
// RPC: FLURBO_SEPOLIA_RPC_URL and FLURBO_TESTNET_RPC_URL, falling back to public endpoints.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { createPublicClient, createWalletClient, decodeEventLog, encodeFunctionData, formatEther, formatUnits, http, labelhash,
  parseAbi, parseEther, zeroAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ALL_ROLES, CONTEXT_KEY, ENS_SEPOLIA, MONAD_TESTNET, OWNER_SUBNAME_ROLES, WEB_KEY, agentContext, agentRegistryAbi, agentSetter,
  consentTypedData, dnsName, encodeAccountProof, factoryAbi, fleetRecordCalls, readAgentProfile, registryAbi, resolverAbi, validLabel } from '../shared/ens-agents.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const manifestPath = resolve(root, 'config/ens-agents.json');
const SITE = process.env.FLURBO_ORIGIN || 'https://flurbo.tech';
const sepoliaRpc = process.env.FLURBO_SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com';
const monadRpc = process.env.FLURBO_TESTNET_RPC_URL || 'https://testnet-rpc.monad.xyz';
const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)']);

const args = process.argv.slice(2), [command, arg] = args;
const flag = name => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const has = name => args.includes(`--${name}`);
const fail = message => { console.log(message); process.exit(1); };

const sepoliaClient = createPublicClient({ chain: sepolia, transport: http(sepoliaRpc) });
const monadClient = createPublicClient({ transport: http(monadRpc) });

function key(env) {
  const raw = (process.env[env] ?? '').trim(), value = raw.startsWith('0x') ? raw : `0x${raw}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(value)) fail(`${env} is not set to a 32-byte hex private key.`);
  return privateKeyToAccount(value);
}
const wallet = account => createWalletClient({ account, chain: sepolia, transport: http(sepoliaRpc) });

function loadManifest() {
  if (!existsSync(manifestPath)) return null;
  return JSON.parse(readFileSync(manifestPath, 'utf8'));
}
function saveManifest(manifest) { writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n'); }
function requireManifest() { return loadManifest() ?? fail('Run setup first: config/ens-agents.json does not exist.'); }

async function send(account, request, what) {
  console.log(`${what}...`);
  const hash = await wallet(account).writeContract({ ...request, account });
  const receipt = await sepoliaClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') fail(`${what} reverted: https://sepolia.etherscan.io/tx/${hash}`);
  console.log(`${what}: https://sepolia.etherscan.io/tx/${hash}`);
  return receipt;
}

function parentLabel(parent) {
  const parts = parent.split('.');
  if (parts.length !== 2 || parts[1] !== 'eth' || !validLabel(parts[0])) fail(`Use a second-level .eth name such as flurbo-agents.eth, not ${parent}.`);
  return parts[0];
}

async function parentState(parent) {
  return sepoliaClient.readContract({ address: ENS_SEPOLIA.ethRegistry, abi: registryAbi, functionName: 'getState', args: [BigInt(labelhash(parentLabel(parent)))] });
}

async function setup(parent) {
  const owner = key('FLURBO_ENS_OWNER_KEY'), label = parentLabel(parent), state = await parentState(parent);
  if (state.status !== 2) fail(`${parent} is not registered in ENSv2 on Sepolia. Register it in the ENS app first.`);
  if (state.latestOwner.toLowerCase() !== owner.address.toLowerCase()) fail(`${parent} is owned by ${state.latestOwner}, not ${owner.address}.`);
  let subregistry = await sepoliaClient.readContract({ address: ENS_SEPOLIA.ethRegistry, abi: registryAbi, functionName: 'getSubregistry', args: [label] });
  if (subregistry === zeroAddress) {
    const init = encodeFunctionData({ abi: registryAbi, functionName: 'initialize', args: [[{ account: owner.address, roleBitmap: ALL_ROLES }]] });
    const receipt = await send(owner, { address: ENS_SEPOLIA.factory, abi: factoryAbi, functionName: 'deployProxy',
      args: [ENS_SEPOLIA.userRegistryImplementation, BigInt('0x' + randomBytes(32).toString('hex')), init] }, 'Deploy the fleet registry');
    subregistry = proxyFrom(receipt);
    await send(owner, { address: ENS_SEPOLIA.ethRegistry, abi: registryAbi, functionName: 'setSubregistry', args: [state.tokenId, subregistry] }, `Attach it to ${parent}`);
  }
  const manifest = loadManifest();
  saveManifest({ schema: 'flurbo.ens-agents.v1', chainId: ENS_SEPOLIA.chainId, parent, owner: owner.address, subregistry,
    fromBlock: manifest?.parent === parent && manifest.fromBlock ? manifest.fromBlock : Number(await sepoliaClient.getBlockNumber()) - 10,
    agents: manifest?.parent === parent ? manifest.agents : [] });
  console.log(`Fleet registry for ${parent}: ${subregistry}`);
}

function proxyFrom(receipt) {
  for (const log of receipt.logs) {
    try { const event = decodeEventLog({ abi: factoryAbi, ...log }); if (event.eventName === 'ProxyDeployed') return event.args.proxyAddress; } catch {}
  }
  fail('The factory did not report a deployed proxy.');
}

async function ensureGas(owner, agent) {
  const balance = await sepoliaClient.getBalance({ address: agent });
  if (balance >= parseEther('0.003')) return;
  const hash = await wallet(owner).sendTransaction({ account: owner, to: agent, value: parseEther('0.005') });
  await sepoliaClient.waitForTransactionReceipt({ hash });
  console.log(`Funded the agent with 0.005 Sepolia ETH: https://sepolia.etherscan.io/tx/${hash}`);
}

async function spawn(label) {
  if (!validLabel(label)) fail('Use a lowercase label of letters, digits and hyphens.');
  const manifest = requireManifest(), owner = key('FLURBO_ENS_OWNER_KEY'), agent = key('FLURBO_ENS_AGENT_KEY');
  const name = `${label}.${manifest.parent}`, strategy = flag('strategy'), markets = (flag('markets') ?? '').split(',').filter(Boolean);
  if (!strategy || !markets.length) fail('Give --strategy "..." and --markets pool-a,pool-b.');
  if (manifest.agents.some(a => a.label === label && a.status === 'active')) fail(`${name} is already active.`);
  const parent = await parentState(manifest.parent);
  await ensureGas(owner, agent.address);

  const registration = { type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1', name, description: strategy,
    services: [{ name: 'ENS', endpoint: name }, { name: 'web', endpoint: `${SITE}/agents/names/${name}` }], active: true };
  const uri = `data:application/json;base64,${Buffer.from(JSON.stringify(registration)).toString('base64')}`;
  let agentId = flag('agent-id') != null ? BigInt(flag('agent-id')) : null;
  if (agentId != null) {
    const holder = await sepoliaClient.readContract({ address: ENS_SEPOLIA.agentRegistry, abi: agentRegistryAbi, functionName: 'ownerOf', args: [agentId] });
    if (holder.toLowerCase() !== agent.address.toLowerCase()) fail(`ERC-8004 agent ${agentId} belongs to ${holder}, not ${agent.address}.`);
    console.log(`Reusing ERC-8004 agent ${agentId}.`);
  } else {
    const registered = await send(agent, { address: ENS_SEPOLIA.agentRegistry, abi: agentRegistryAbi, functionName: 'register', args: [uri] }, 'Register the agent in the ERC-8004 registry');
    for (const log of registered.logs) {
      try { const event = decodeEventLog({ abi: agentRegistryAbi, ...log }); if (event.eventName === 'Registered') agentId = event.args.agentId; } catch {}
    }
    if (agentId == null) fail('The agent registry did not report an agent id.');
    console.log(`ERC-8004 agent id ${agentId}.`);
  }

  console.log('Signing the trading account consent and reading Monad stats...');
  const expiresAt = BigInt(Math.floor(Date.now() / 1000) + 365 * 86400);
  const signature = await agent.signTypedData(consentTypedData({ name, recordsChainId: ENS_SEPOLIA.chainId, accountChainId: MONAD_TESTNET.chainId, account: agent.address, expiresAt }));
  const calls = fleetRecordCalls({ name, agent: agent.address, agentId, web: `${SITE}/agents/names/${name}`, proof: encodeAccountProof(expiresAt, signature),
    context: agentContext({ strategy, markets, agentId, stats: await liveStats(agent.address) }) });
  const init = encodeFunctionData({ abi: resolverAbi, functionName: 'initialize', args: [[{ account: owner.address, roleBitmap: ALL_ROLES }], calls] });
  const deployed = await send(owner, { address: ENS_SEPOLIA.factory, abi: factoryAbi, functionName: 'deployProxy',
    args: [ENS_SEPOLIA.resolverImplementation, BigInt('0x' + randomBytes(32).toString('hex')), init] }, `Deploy ${name}'s resolver with its records`);
  const resolver = proxyFrom(deployed);
  await send(owner, { address: resolver, abi: resolverAbi, functionName: 'grantSetterRoles', args: [agentSetter(CONTEXT_KEY), agent.address] },
    `Delegate ${CONTEXT_KEY} to the agent`);
  await send(owner, { address: manifest.subregistry, abi: registryAbi, functionName: 'register',
    args: [label, owner.address, zeroAddress, resolver, OWNER_SUBNAME_ROLES, parent.expiry] }, `Create ${name}`);

  manifest.agents = manifest.agents.filter(a => a.label !== label);
  manifest.agents.push({ label, name, address: agent.address, agentId: String(agentId), resolver, status: 'active', spawnedAt: new Date().toISOString() });
  saveManifest(manifest);
  console.log(`${name} resolves to ${agent.address} (ERC-8004 agent ${agentId}).`);
}

async function liveStats(address) {
  const [balance, trades] = await Promise.all([
    monadClient.readContract({ address: MONAD_TESTNET.ausd, abi: erc20, functionName: 'balanceOf', args: [address] }),
    monadClient.getTransactionCount({ address }),
  ]);
  return { chainId: MONAD_TESTNET.chainId, ausd: formatUnits(balance, 6), transactions: trades, updatedAt: Math.floor(Date.now() / 1000) };
}

function findAgent(manifest, label) {
  return manifest.agents.find(a => a.label === label) ?? fail(`${label} is not in the fleet.`);
}

async function publish(label) {
  const manifest = requireManifest(), entry = findAgent(manifest, label), agent = key('FLURBO_ENS_AGENT_KEY');
  if (agent.address.toLowerCase() !== entry.address.toLowerCase()) fail(`FLURBO_ENS_AGENT_KEY is ${agent.address}, but ${entry.name} belongs to ${entry.address}.`);
  const current = await readAgentProfile(sepoliaClient, entry.name, { agentId: entry.agentId });
  if (!current.resolves) fail(`${entry.name} does not resolve.`);
  const stats = await liveStats(agent.address);
  const context = agentContext({ strategy: current.context?.strategy ?? '', markets: current.context?.markets ?? [], agentId: current.registry?.agentId ?? current.context?.agentId, stats });
  await send(agent, { address: entry.resolver, abi: resolverAbi, functionName: 'setText', args: [dnsName(entry.name), CONTEXT_KEY, context] },
    `${entry.name} publishes its own stats`);
  if (has('check-forbidden')) {
    try {
      await sepoliaClient.simulateContract({ account: agent, address: entry.resolver, abi: resolverAbi, functionName: 'setText', args: [dnsName(entry.name), WEB_KEY, 'https://example.com'] });
      console.log(`Unexpected: the agent may change ${WEB_KEY}.`);
    } catch (e) { console.log(`Refused as intended: the agent may not change ${WEB_KEY} (${e.shortMessage ?? e.message}).`); }
  }
}

async function prune(label, owner = key('FLURBO_ENS_OWNER_KEY')) {
  const manifest = requireManifest(), entry = findAgent(manifest, label);
  await send(owner, { address: manifest.subregistry, abi: registryAbi, functionName: 'setResolver', args: [BigInt(labelhash(label)), zeroAddress] },
    `Unlink ${entry.name}`);
  entry.status = 'pruned'; entry.prunedAt = new Date().toISOString();
  saveManifest(manifest);
}

async function evolve() {
  const manifest = requireManifest(), min = Number(flag('min-ausd'));
  if (!Number.isFinite(min)) fail('Give --min-ausd <amount>.');
  for (const entry of manifest.agents.filter(a => a.status === 'active')) {
    const profile = await readAgentProfile(sepoliaClient, entry.name, { agentId: entry.agentId });
    const ausd = Number(profile.context?.stats?.ausd ?? 0);
    const verdict = ausd < min ? 'prune' : 'keep';
    console.log(`${entry.name}: ${ausd} AUSD published -> ${verdict}`);
    if (verdict === 'prune' && !has('dry-run')) await prune(entry.label);
  }
  console.log('Spawn replacements with: spawn <label> using a fresh FLURBO_ENS_AGENT_KEY.');
}

async function status() {
  const manifest = requireManifest();
  console.log(`${manifest.parent} -> fleet registry ${manifest.subregistry}`);
  for (const entry of manifest.agents) {
    const profile = await readAgentProfile(sepoliaClient, entry.name, { agentId: entry.agentId });
    const gas = await sepoliaClient.getBalance({ address: entry.address });
    console.log(JSON.stringify({ name: entry.name, status: entry.status, resolves: profile.resolves, address: profile.address,
      accounts: profile.accounts, payment: profile.payment, registry: profile.registry, stats: profile.context?.stats ?? null, sepoliaGas: formatEther(gas) }, null, 2));
  }
}

const ROLE_REGISTRAR = 1n;
const rolesAbi = parseAbi(['function grantRootRoles(uint256 roleBitmap, address account) returns (bool)', 'function revokeRootRoles(uint256 roleBitmap, address account) returns (bool)',
  'function hasRootRoles(uint256 roleBitmap, address account) view returns (bool)']);
async function issuerRole(address, grant) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address ?? '')) fail('Give the issuer wallet address.');
  const manifest = requireManifest(), owner = key('FLURBO_ENS_OWNER_KEY');
  await send(owner, { address: manifest.subregistry, abi: rolesAbi, functionName: grant ? 'grantRootRoles' : 'revokeRootRoles', args: [ROLE_REGISTRAR, address] },
    `${grant ? 'Grant' : 'Revoke'} the registrar role ${grant ? 'to' : 'from'} ${address}`);
  const has = await sepoliaClient.readContract({ address: manifest.subregistry, abi: rolesAbi, functionName: 'hasRootRoles', args: [ROLE_REGISTRAR, address] });
  console.log(`${address} ${has ? 'may' : 'may not'} create names under ${manifest.parent}. It holds no other role.`);
  if (grant) console.log(`Fund it with about 0.05 Sepolia ETH and set FLURBO_ENS_ISSUER_KEY on the server.`);
}

const commands = { 'grant-issuer': () => issuerRole(arg, true), 'revoke-issuer': () => issuerRole(arg, false), setup: () => setup(arg), spawn: () => spawn(arg), publish: () => publish(arg), prune: () => prune(arg), evolve, status };
if (!commands[command]) fail('Commands: grant-issuer <address>, revoke-issuer <address>, setup <parent.eth>, spawn <label>, publish <label>, prune <label>, evolve --min-ausd N, status');
try { await commands[command](); }
catch (e) { console.log(`Stopped: ${e.shortMessage ?? e.message}`); if (e.details) console.log(e.details); process.exitCode = 1; }
