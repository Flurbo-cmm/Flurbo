import { Link } from 'wouter';
import BrandLogo from './BrandLogo';
import { PROFILES } from '../../shared/site-content.mjs';

export default function SiteFooter({ compact = false, inverse = false }: { compact?: boolean; inverse?: boolean }) {
  return (
    <footer className={`site-footer${compact ? ' compact' : ''}`}>
      <div className="site-footer-inner">
        <div className="footer-brand">
          <Link href="/" aria-label="Flurbo home" className="brand-link"><BrandLogo title="Flurbo" inverse={inverse} /></Link>
        </div>
        <nav className="footer-links" aria-label="Footer">
          <Link href="/docs">Docs</Link>
          <a href="/#how-it-works">How it works</a>
          <Link href="/combinatorial-information-markets">Combinatorial information markets</Link>
          <Link href="/agents/names">Agent directory</Link>
          <a href={PROFILES.x} rel="me noopener noreferrer" target="_blank">@flurbo_pm on X</a>
        </nav>
        <p className="footer-note">Monad testnet preview. Test assets only.</p>
      </div>
    </footer>
  );
}
