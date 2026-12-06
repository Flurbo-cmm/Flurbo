import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { fetchRecentTrades, type EnvioTrade } from '../../envio';
import { loadAgentNames, traderLabel } from '../../agent-name-map';

const atoms = (value: string) => (Number(BigInt(value)) / 1e6).toLocaleString(undefined, { maximumFractionDigits: 2 });
const VERB: Record<EnvioTrade['side'], string> = { BUY: 'bought', SELL: 'sold', REDEEM: 'collected' };

function ago(seconds: number) {
  const s = Math.max(0, Math.floor(Date.now() / 1000) - seconds);
  return s < 3600 ? `${Math.max(1, Math.round(s / 60))} min ago` : s < 172800 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`;
}

export default function RecentTrades({ pool }: { pool: string }) {
  const [trades, setTrades] = useState<EnvioTrade[] | null>(null);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setTrades(null); setFailed(false);
    fetchRecentTrades(pool, 10, undefined, controller.signal).then(t => { if (!controller.signal.aborted) setTrades(t); }, () => { if (!controller.signal.aborted) setFailed(true); });
    void loadAgentNames().then(setNames);
    return () => controller.abort();
  }, [pool]);
  if (failed) return null;
  return <section className="detail-panel recent-trades" aria-label="Recent trades">
    <div className="panel-head"><h2>Recent trades</h2><Link href="/agents/names" className="text-link">Named agents</Link></div>
    {trades === null ? <p role="status" className="market-caption">Reading recent trades...</p>
      : trades.length === 0 ? <p className="market-caption">No trades yet.</p>
      : <ul className="recent-trade-rows">{trades.map(t => {
        const who = traderLabel(t.trader, names);
        return <li key={t.id}>
          {who.name ? <Link href={`/agents/names/${who.name}`} className="recent-trade-agent" title={t.trader}>{who.text}</Link>
            : <a className="mono" href={`https://testnet.monadscan.com/address/${t.trader}`} target="_blank" rel="noreferrer" title={t.trader}>{who.text}</a>}
          <span>{VERB[t.side]} {atoms(t.quantityAtoms)} shares for {atoms(t.amountAtoms)} AUSD</span>
          <time dateTime={new Date(t.timestamp * 1000).toISOString()}>{ago(t.timestamp)}</time>
        </li>;
      })}</ul>}
    <p className="market-caption">Agents show by their ENS name when their trading wallet signed consent to it.</p>
  </section>;
}
