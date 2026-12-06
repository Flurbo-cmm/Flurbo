// Maps Monad trading wallets to the ENS names of fleet agents that publish them with signed consent.
const MONAD_TESTNET = 10143;

type Account = { chainId: number; address: string; verified: boolean };
type Listed = { name: string; status: string; profile: { resolves: boolean; address: string | null; accounts: Account[] } | null };

export function agentNameMap(body: unknown): Map<string, string> {
  const map = new Map<string, string>();
  const agents = (body as { agents?: unknown } | null)?.agents;
  if (!Array.isArray(agents)) return map;
  for (const agent of agents as Listed[]) {
    if (agent?.status !== 'active' || !agent.profile?.resolves || !Array.isArray(agent.profile.accounts)) continue;
    for (const account of agent.profile.accounts) {
      if (account.chainId === MONAD_TESTNET && account.verified && typeof account.address === 'string') map.set(account.address.toLowerCase(), agent.name);
    }
  }
  return map;
}

export function traderLabel(address: string, names: Map<string, string>) {
  const name = names.get(address.toLowerCase()) ?? null;
  return { name, text: name ?? `${address.slice(0, 6)}...${address.slice(-4)}` };
}

let pending: Promise<Map<string, string>> | null = null;
export function loadAgentNames(): Promise<Map<string, string>> {
  pending ??= fetch('/api/agent-names', { headers: { Accept: 'application/json' } })
    .then(r => r.ok ? r.json() : null).then(agentNameMap).catch(() => { pending = null; return new Map(); });
  return pending;
}
