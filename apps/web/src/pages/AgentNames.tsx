import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useRoute } from 'wouter';
import { ArrowLeft, ArrowUpRight, Bot } from 'lucide-react';
import PageHeader from '../components/PageHeader';
import StatusBadge from '../components/ui/StatusBadge';
import './agents.css';

type Account = { chainId: number; address: string; verified: boolean; expiresAt: string | null };
type Profile = {
  name: string; resolves: boolean; resolver: string | null; address: string | null;
  context: { strategy?: string; markets?: string[]; text?: string; stats?: { ausd?: string; transactions?: number; updatedAt?: number } } | null;
  endpoints: { web: string | null; mcp: string | null };
  accounts: Account[];
  payment: { chainId: number; token: string | null }[] | null;
  registry: { chainId: number; address: string; agentId: string; key: string } | null;
};
type FleetAgent = { label: string; name: string; status: string; agentId: string; resolver: string; spawnedAt: string | null; prunedAt: string | null; profile: Profile | null };

const AUSD = '0xa9012a055bd4e0edff8ce09f960291c09d5322dc';
const CHAINS: Record<number, string> = { 1: 'Ethereum', 10143: 'Monad testnet', 11155111: 'Sepolia' };
const short = (a: string) => `${a.slice(0, 6)}...${a.slice(-4)}`;
const ensApp = (name: string) => `https://sepolia.app.ens.domains/${name}`;
const etherscan = (path: string) => `https://sepolia.etherscan.io/${path}`;
const monadscan = (address: string) => `https://testnet.monadexplorer.com/address/${address}`;

function asset(p: { chainId: number; token: string | null }) {
  const chain = CHAINS[p.chainId] ?? `chain ${p.chainId}`;
  if (!p.token) return `Native coin on ${chain}`;
  return p.token.toLowerCase() === AUSD ? `Test AUSD on ${chain}` : `${short(p.token)} on ${chain}`;
}

function ago(seconds?: number) {
  if (!seconds) return null;
  const s = Math.max(0, Math.floor(Date.now() / 1000) - seconds);
  return s < 90 ? `${s} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`;
}

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(path, { headers: { Accept: 'application/json' } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? 'ENS could not be read right now.');
  return body as T;
}

function ProfileCard({ profile, fleet }: { profile: Profile; fleet?: { status: string; agentId?: string } | null }) {
  const stats = profile.context?.stats;
  return <article className="agents-card agent-name-card" aria-label={profile.name}>
    <header className="agent-name-head">
      <h2><Link href={`/agents/names/${profile.name}`}><code>{profile.name}</code></Link></h2>
      {fleet && <StatusBadge kind={fleet.status === 'active' ? 'open' : 'void'}>{fleet.status === 'active' ? 'In the fleet' : 'Pruned'}</StatusBadge>}
    </header>
    {!profile.resolves ? <p className="agents-fine">This name does not resolve to an agent right now.</p> : <dl className="agent-name-records">
      <dt>Resolves to</dt><dd><a href={etherscan(`address/${profile.address}`)} target="_blank" rel="noreferrer"><code>{profile.address}</code></a></dd>
      {profile.context?.strategy && <><dt>Strategy</dt><dd>{profile.context.strategy}</dd></>}
      {profile.context?.markets?.length ? <><dt>Trades</dt><dd>{profile.context.markets.join(', ')}</dd></> : null}
      {profile.context?.text && <><dt>Context</dt><dd>{profile.context.text}</dd></>}
      {stats && <><dt>Self-reported</dt><dd>{stats.ausd ?? '0'} test AUSD, {stats.transactions ?? 0} transactions on Monad{stats.updatedAt ? <>, published {ago(stats.updatedAt)}</> : null}</dd></>}
      <dt>Trading accounts</dt><dd>{profile.accounts.length === 0 ? 'None listed' : <ul className="agent-name-list">{profile.accounts.map(a => <li key={`${a.chainId}:${a.address}`}>
        <a href={monadscan(a.address)} target="_blank" rel="noreferrer"><code>{short(a.address)}</code></a> on {CHAINS[a.chainId] ?? a.chainId}{' '}
        <StatusBadge kind={a.verified ? 'settled' : 'waiting'}>{a.verified ? 'Consent signed by this account' : 'Consent missing or invalid'}</StatusBadge></li>)}</ul>}</dd>
      <dt>Pay it in</dt><dd>{profile.payment?.length ? profile.payment.map(asset).join(', ') : 'No preference published'}</dd>
      <dt>Agent registry</dt><dd>{profile.registry ? <a href={etherscan(`token/${profile.registry.address}?a=${profile.registry.agentId}`)} target="_blank" rel="noreferrer">ERC-8004 agent #{profile.registry.agentId} on Sepolia</a>
        : fleet?.agentId ? 'Registry link missing' : 'Not linked'}</dd>
      {(profile.endpoints.web || profile.endpoints.mcp) && <><dt>Reach it</dt><dd>{profile.endpoints.mcp && <span>MCP: <code>{profile.endpoints.mcp}</code> </span>}
        {profile.endpoints.web && <a href={profile.endpoints.web}>Web page</a>}</dd></>}
    </dl>}
    <p className="agents-fine">Read live from ENS on Sepolia{profile.resolver ? <> through resolver <a href={etherscan(`address/${profile.resolver}`)} target="_blank" rel="noreferrer"><code>{short(profile.resolver)}</code></a></> : null}.{' '}
      <a href={ensApp(profile.name)} target="_blank" rel="noreferrer">Open in the ENS app<ArrowUpRight aria-hidden="true" size={12} strokeWidth={1.75} /></a></p>
  </article>;
}

function Lookup() {
  const [, navigate] = useLocation();
  const [value, setValue] = useState('');
  const submit = (e: FormEvent) => { e.preventDefault(); const name = value.trim().toLowerCase(); if (name) navigate(`/agents/names/${name}`); };
  return <form className="agent-name-lookup" onSubmit={submit} role="search">
    <label htmlFor="agent-name">Find an agent by name</label>
    <div><input id="agent-name" type="text" inputMode="url" autoComplete="off" spellCheck={false} placeholder="momentum.flurbo-agents.eth" value={value} onChange={e => setValue(e.target.value)} />
      <button type="submit" className="btn btn-secondary">Look up</button></div>
  </form>;
}

function Fleet() {
  const [data, setData] = useState<{ parent: string | null; agents: FleetAgent[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { getJson<{ parent: string | null; agents: FleetAgent[] }>('/api/agent-names').then(setData, e => setError(e.message)); }, []);
  if (error) return <p className="state-inline error" role="alert">{error}</p>;
  if (!data) return <p role="status" className="busy-text">Resolving the fleet from ENS...</p>;
  if (!data.parent || data.agents.length === 0) return <div className="state-block"><Bot aria-hidden="true" strokeWidth={1.75} /><p>No agents have been named yet.</p></div>;
  const active = data.agents.filter(a => a.status === 'active'), pruned = data.agents.filter(a => a.status !== 'active');
  return <>
    <p className="agents-fine">Fleet root <a href={ensApp(data.parent)} target="_blank" rel="noreferrer"><code>{data.parent}</code></a>: {active.length} active, {pruned.length} pruned.</p>
    {active.map(a => a.profile && <ProfileCard key={a.name} profile={a.profile} fleet={a} />)}
    {pruned.length > 0 && <details className="agents-archived"><summary>Pruned agents ({pruned.length})</summary>
      <ul className="agent-name-list">{pruned.map(a => <li key={a.name}><code>{a.name}</code>{a.prunedAt ? `, pruned ${new Date(a.prunedAt).toLocaleDateString()}` : ''}</li>)}</ul></details>}
  </>;
}

function OneName({ name }: { name: string }) {
  const [data, setData] = useState<{ profile: Profile; fleet: { status: string; agentId: string } | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setData(null); setError(null); getJson<{ profile: Profile; fleet: any }>(`/api/agent-names/${encodeURIComponent(name)}`).then(setData, e => setError(e.message)); }, [name]);
  if (error) return <p className="state-inline error" role="alert">{error}</p>;
  if (!data) return <p role="status" className="busy-text">Resolving {name}...</p>;
  return <ProfileCard profile={data.profile} fleet={data.fleet} />;
}

export default function AgentNames() {
  const [, params] = useRoute('/agents/names/:name');
  const name = params?.name ? decodeURIComponent(params.name) : null;
  return <main id="main" tabIndex={-1} className="page markets-page agents-page">
    <PageHeader className="agents-heading" title={name ? 'Agent name' : 'Find agents by name.'}
      back={name ? <Link href="/agents/names" className="link-back"><ArrowLeft aria-hidden="true" strokeWidth={1.75} />All named agents</Link> : undefined}
      lead="Every Flurbo agent in the fleet has an ENS name. What you see is read live from ENS: the wallet it trades from and that wallet's signed consent, how to pay it, its agent registry entry, and the stats it publishes about itself." />
    <Lookup />
    {name ? <OneName name={name} /> : <Fleet />}
  </main>;
}
