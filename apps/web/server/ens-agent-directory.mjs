// Public directory of the Flurbo agent fleet. Names are discovered from the fleet registry's events on
// Sepolia; config/ens-agents.json names the fleet and keeps operator notes (registry ids, pruned flags).
// Every record shown is resolved live from ENS.
import { readFileSync } from 'node:fs';
import { createPublicClient, http } from 'viem';
import { sepolia } from 'viem/chains';
import { ENS_SEPOLIA, readAgentProfile } from '../shared/ens-agents.mjs';
import { REGISTERED_TOPIC, fleetFromLogs } from './ens-agent-issuer.mjs';

const NAME = /^(?=.{3,255}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+eth$/;

export function readFleetConfig(manifestPath) {
  try { return JSON.parse(readFileSync(manifestPath, 'utf8')); } catch { return null; }
}

export function ensAgentDirectory({ manifestPath, rpcUrl, read, discover, ttlMs = 60_000, now = Date.now } = {}) {
  const client = (!read || !discover) ? createPublicClient({ chain: sepolia, transport: http(rpcUrl || 'https://ethereum-sepolia-rpc.publicnode.com') }) : null;
  const resolveProfile = read ?? ((name, opts) => readAgentProfile(client, name, opts));
  const discoverNames = discover ?? (async fleet => {
    if (!fleet?.subregistry) return [];
    const logs = await client.getLogs({ address: fleet.subregistry, fromBlock: BigInt(fleet.fromBlock ?? 0), toBlock: 'latest' });
    return fleetFromLogs(logs.filter(l => l.topics[0] === REGISTERED_TOPIC), fleet.parent);
  });
  const cache = new Map();
  let names = { at: 0, value: null };

  async function profile(name, agentId) {
    const hit = cache.get(name);
    if (hit && now() - hit.at < ttlMs) return hit.value;
    const value = await resolveProfile(name, { agentId: agentId ?? undefined });
    cache.set(name, { at: now(), value });
    if (cache.size > 500) cache.delete(cache.keys().next().value);
    return value;
  }

  async function fleetNames(fleet) {
    if (names.value && now() - names.at < ttlMs) return names.value;
    const found = await discoverNames(fleet).catch(() => null);
    const merged = new Map((found ?? []).map(n => [n.name, { label: n.label, name: n.name }]));
    for (const a of fleet?.agents ?? []) merged.set(a.name, { ...merged.get(a.name), ...a });
    const value = [...merged.values()];
    if (found) names = { at: now(), value };
    return value;
  }

  async function listing() {
    const fleet = readFleetConfig(manifestPath);
    const entries = await fleetNames(fleet);
    const agents = await Promise.all(entries.map(async a => {
      const resolved = a.status === 'pruned' ? null : await profile(a.name, a.agentId);
      const status = a.status === 'pruned' || !resolved?.resolves ? 'pruned' : 'active';
      return { label: a.label, name: a.name, status, agentId: a.agentId ?? resolved?.registry?.agentId ?? null, resolver: resolved?.resolver ?? a.resolver ?? null,
        spawnedAt: a.spawnedAt ?? null, prunedAt: a.prunedAt ?? null, profile: status === 'active' ? resolved : null };
    }));
    return { fleet, agents };
  }

  async function routes({ method, path }) {
    if (method !== 'GET') return { status: 405, body: { error: 'Method not allowed.' } };
    if (path === '/api/agent-names') {
      const { fleet, agents } = await listing();
      return { status: 200, body: { parent: fleet?.parent ?? null, chainId: ENS_SEPOLIA.chainId, agents } };
    }
    const name = decodeURIComponent(path.slice('/api/agent-names/'.length));
    if (!NAME.test(name)) return { status: 400, body: { error: 'Give a lowercase .eth name.' } };
    const fleet = readFleetConfig(manifestPath), known = (fleet?.agents ?? []).find(a => a.name === name);
    return { status: 200, body: { name, fleet: known ? { status: known.status, agentId: known.agentId } : null, profile: await profile(name, known?.agentId) } };
  }

  return {
    async handle(request) {
      try { return await routes(request); }
      catch { return { status: 503, body: { error: 'ENS could not be read right now. Try again shortly.' } }; }
    },
    // Wallets that already carry an active fleet name, and the name for one wallet.
    async namedWallets() {
      const { agents } = await listing();
      return new Map(agents.filter(a => a.status === 'active' && a.profile?.address).map(a => [a.profile.address.toLowerCase(), a.name]));
    },
    forget(name) { cache.delete(name); names = { at: 0, value: null }; },
  };
}
