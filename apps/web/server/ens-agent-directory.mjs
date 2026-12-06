// Public directory of the Flurbo agent fleet: names come from config/ens-agents.json (written by
// scripts/ens-agent-fleet.mjs), every record shown is resolved live from ENS on Sepolia.
import { readFileSync } from 'node:fs';
import { createPublicClient, http } from 'viem';
import { sepolia } from 'viem/chains';
import { ENS_SEPOLIA, readAgentProfile } from '../shared/ens-agents.mjs';

const NAME = /^(?=.{3,255}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+eth$/;

export function ensAgentDirectory({ manifestPath, rpcUrl, read, ttlMs = 60_000, now = Date.now } = {}) {
  const resolveProfile = read ?? (() => {
    const client = createPublicClient({ chain: sepolia, transport: http(rpcUrl || 'https://ethereum-sepolia-rpc.publicnode.com') });
    return (name, opts) => readAgentProfile(client, name, opts);
  })();
  const cache = new Map();

  function manifest() {
    try { return JSON.parse(readFileSync(manifestPath, 'utf8')); } catch { return null; }
  }
  async function profile(name, agentId) {
    const hit = cache.get(name);
    if (hit && now() - hit.at < ttlMs) return hit.value;
    const value = await resolveProfile(name, { agentId: agentId ?? undefined });
    cache.set(name, { at: now(), value });
    if (cache.size > 500) cache.delete(cache.keys().next().value);
    return value;
  }

  async function routes({ method, path }) {
    if (method !== 'GET') return { status: 405, body: { error: 'Method not allowed.' } };
    const fleet = manifest(), agents = fleet?.agents ?? [];
    if (path === '/api/agent-names') {
      const listed = await Promise.all(agents.map(async a => ({ label: a.label, name: a.name, status: a.status, agentId: a.agentId, resolver: a.resolver,
        spawnedAt: a.spawnedAt ?? null, prunedAt: a.prunedAt ?? null, profile: a.status === 'active' ? await profile(a.name, a.agentId) : null })));
      return { status: 200, body: { parent: fleet?.parent ?? null, chainId: ENS_SEPOLIA.chainId, agents: listed } };
    }
    const name = decodeURIComponent(path.slice('/api/agent-names/'.length));
    if (!NAME.test(name)) return { status: 400, body: { error: 'Give a lowercase .eth name.' } };
    const known = agents.find(a => a.name === name);
    return { status: 200, body: { name, fleet: known ? { status: known.status, agentId: known.agentId } : null, profile: await profile(name, known?.agentId) } };
  }

  return {
    async handle(request) {
      try { return await routes(request); }
      catch { return { status: 503, body: { error: 'ENS could not be read right now. Try again shortly.' } }; }
    },
  };
}
