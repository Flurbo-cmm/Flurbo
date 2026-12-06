// Issues <label>.<fleet parent> to a Flurbo runtime agent. The issuer key holds only the fleet registry's
// registrar role: it is admin of each new resolver for one transaction, delegates agent-context to the
// agent wallet and removes its own rights in that same transaction. The fleet owner keeps every name.
import { randomBytes } from 'node:crypto';
import { createPublicClient, createWalletClient, decodeAbiParameters, decodeEventLog, encodeFunctionData, formatUnits, getAddress, http,
  labelhash, parseAbi, verifyTypedData, zeroAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ALL_ROLES, CONTEXT_KEY, ENS_SEPOLIA, MONAD_TESTNET, OWNER_SUBNAME_ROLES, agentContext, agentSetter, consentTypedData,
  encodeAccountProof, factoryAbi, fleetRecordCalls, registryAbi, resolverAbi, validLabel } from '../shared/ens-agents.mjs';

export const REGISTERED_TOPIC = '0x2fe093918572373e9f1f0368f414dffd0043a74ae8c9fd7b0e390b26a0d20b6e';
const YEAR = 365 * 86400;
const SITE = process.env.FLURBO_ORIGIN || 'https://flurbo.tech';

export class IssueError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const reject = (status, message) => { throw new IssueError(status, message); };

export function fleetFromLogs(logs, parent) {
  const seen = new Set(), out = [];
  for (const log of logs) {
    if (log.topics?.[0] !== REGISTERED_TOPIC) continue;
    let label;
    try { [label] = decodeAbiParameters([{ type: 'string' }, { type: 'address' }, { type: 'uint64' }], log.data); } catch { continue; }
    if (!validLabel(label) || seen.has(label)) continue;
    seen.add(label);
    out.push({ label, name: `${label}.${parent}`, block: Number(log.blockNumber) });
  }
  return out;
}

export function ensIssuer({ fleet, issuerKey, chain, now = () => Math.floor(Date.now() / 1000) }) {
  const issuer = privateKeyToAccount(issuerKey);
  let queue = Promise.resolve();

  function checkLabel(label) { if (!validLabel(label)) reject(400, 'Choose a label of lowercase letters, digits and hyphens.'); }
  function checkWallet(wallet) { if (typeof wallet !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(wallet)) reject(400, 'The agent has no verified wallet yet.'); return getAddress(wallet); }

  function prepare({ label, wallet }) {
    checkLabel(label); checkWallet(wallet);
    const name = `${label}.${fleet.parent}`, expiresAt = now() + YEAR;
    return { name, expiresAt, command: `flurbo-agent sign-ens-consent --name ${name} --expires ${expiresAt}` };
  }

  async function issueNow({ label, wallet, name, expiresAt, signature, strategy, markets, agentId }) {
    if (await chain.labelStatus(label) !== 0) reject(409, `${name} is taken. Choose another label.`);
    if ((await chain.namedWallets()).has(wallet.toLowerCase())) reject(409, 'This agent wallet already has a name.');
    const context = agentContext({ strategy, markets, agentId, stats: await chain.liveStats(wallet).catch(() => undefined) });
    const calls = fleetRecordCalls({ name, agent: wallet, agentId, web: `${SITE}/agents/names/${name}`, proof: encodeAccountProof(BigInt(expiresAt), signature), context });
    const init = encodeFunctionData({ abi: resolverAbi, functionName: 'initialize', args: [[{ account: getAddress(fleet.owner), roleBitmap: ALL_ROLES }, { account: issuer.address, roleBitmap: ALL_ROLES }], calls] });
    const deployed = await chain.send({ address: ENS_SEPOLIA.factory, abi: factoryAbi, functionName: 'deployProxy',
      args: [ENS_SEPOLIA.resolverImplementation, BigInt('0x' + randomBytes(32).toString('hex')), init] });
    const resolver = deployed.proxy ?? reject(503, 'The resolver was not deployed.');
    const handOff = await chain.send({ address: resolver, abi: resolverAbi, functionName: 'multicall', args: [[
      encodeFunctionData({ abi: resolverAbi, functionName: 'grantSetterRoles', args: [agentSetter(CONTEXT_KEY), wallet] }),
      encodeFunctionData({ abi: resolverAbi, functionName: 'revokeRootRoles', args: [ALL_ROLES, issuer.address] })]] });
    const registered = await chain.send({ address: fleet.subregistry, abi: registryAbi, functionName: 'register',
      args: [label, getAddress(fleet.owner), zeroAddress, resolver, OWNER_SUBNAME_ROLES, await chain.parentExpiry()] });
    return { name, resolver, transactions: [deployed.hash, handOff.hash, registered.hash] };
  }

  async function issue({ label, wallet, expiresAt, signature, strategy = '', markets = [], agentId = null }) {
    checkLabel(label);
    const account = checkWallet(wallet), name = `${label}.${fleet.parent}`;
    if (!Number.isSafeInteger(expiresAt) || expiresAt < now() + 86400 || expiresAt > now() + 2 * YEAR) reject(400, 'The consent expiry must be between one day and two years away.');
    if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(signature)) reject(400, 'Paste the consent signature printed by flurbo-agent.');
    const typed = consentTypedData({ name, recordsChainId: ENS_SEPOLIA.chainId, accountChainId: MONAD_TESTNET.chainId, account, expiresAt: BigInt(expiresAt) });
    if (!await verifyTypedData({ address: account, ...typed, signature }).catch(() => false)) reject(400, 'The consent was not signed by the agent wallet for this name and expiry.');
    const run = queue.then(() => issueNow({ label, wallet: account, name, expiresAt, signature, strategy: String(strategy).slice(0, 300), markets: markets.slice(0, 20), agentId }));
    queue = run.catch(() => undefined);
    return run;
  }

  return { address: issuer.address, prepare, issue };
}

// The live chain adapter: Sepolia for ENS, Monad testnet for the agent's starting stats.
export function sepoliaIssuerChain({ fleet, issuerKey, sepoliaRpc, monadRpc, namedWallets }) {
  const account = privateKeyToAccount(issuerKey);
  const client = createPublicClient({ chain: sepolia, transport: http(sepoliaRpc || 'https://ethereum-sepolia-rpc.publicnode.com') });
  const wallet = createWalletClient({ account, chain: sepolia, transport: http(sepoliaRpc || 'https://ethereum-sepolia-rpc.publicnode.com') });
  const monad = createPublicClient({ transport: http(monadRpc || 'https://testnet-rpc.monad.xyz') });
  const parentLabel = fleet.parent.split('.')[0];
  return {
    async labelStatus(label) {
      const state = await client.readContract({ address: fleet.subregistry, abi: registryAbi, functionName: 'getState', args: [BigInt(labelhash(label))] });
      return Number(state.status);
    },
    async parentExpiry() {
      return (await client.readContract({ address: ENS_SEPOLIA.ethRegistry, abi: registryAbi, functionName: 'getState', args: [BigInt(labelhash(parentLabel))] })).expiry;
    },
    namedWallets,
    async liveStats(address) {
      const [balance, transactions] = await Promise.all([
        monad.readContract({ address: MONAD_TESTNET.ausd, abi: parseAbi(['function balanceOf(address) view returns (uint256)']), functionName: 'balanceOf', args: [address] }),
        monad.getTransactionCount({ address })]);
      return { chainId: MONAD_TESTNET.chainId, ausd: formatUnits(balance, 6), transactions, updatedAt: Math.floor(Date.now() / 1000) };
    },
    async send(request) {
      const hash = await wallet.writeContract({ ...request, account });
      const receipt = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
      if (receipt.status !== 'success') throw new IssueError(503, `An ENS transaction reverted: https://sepolia.etherscan.io/tx/${hash}`);
      let proxy = null;
      for (const log of receipt.logs) {
        try { const event = decodeEventLog({ abi: factoryAbi, ...log }); if (event.eventName === 'ProxyDeployed') proxy = event.args.proxyAddress; } catch {}
      }
      return { hash, proxy };
    },
  };
}
