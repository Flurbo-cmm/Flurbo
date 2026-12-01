import {ArrowUpRight} from 'lucide-react';
import {useEffect,useRef} from 'react';
import {Link} from 'wouter';
import {useAuth} from '../auth/context';
import './home.css';
import VisitorStatus from './VisitorStatus';
import {usePreviewAccess} from '../auth/preview-access';
import {IVORY} from '../components/BrandLogo';
import {drawHalftone} from '../halftone';
import JointHero from '../landing/JointHero';
import {EXAMPLE} from '../landing/example-market';

// The loader's halftone of the logo rings, fixed behind the whole page so every section shares one ground.
function Halftone(){
  const canvas=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    let frame=0;
    const draw=()=>{const node=canvas.current;if(!node)return;const small=window.innerWidth<900;
      drawHalftone(node,small?{color:IVORY,opacity:0.075,markHeight:820,cx:0.5,cy:0.6,step:8,maxRadius:2.6,band:34}:{color:IVORY,opacity:0.075,markHeight:1500,cx:0.63,cy:0.46,step:10,maxRadius:3.4,band:52});};
    const onResize=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(draw);};
    draw();window.addEventListener('resize',onResize);
    return()=>{cancelAnimationFrame(frame);window.removeEventListener('resize',onResize);};
  },[]);
  return <canvas ref={canvas} className="home-tone" aria-hidden="true"/>;
}

const short=(hex:string)=>`${hex.slice(0,6)}…${hex.slice(-4)}`;
const Arrow=()=><ArrowUpRight size={22} strokeWidth={1.75} aria-hidden="true"/>;

export default function Home(){
  const {state}=useAuth();
  const {access,checking}=usePreviewAccess();
  const destination=access?.approved?'/markets':state.address?'/access':'/signup';
  const action=access?.approved?'Explore markets':state.address?'Your access':'Get early access';
  // Signed-in visitors wait for the access check, so the main action never changes label after it appears.
  const resolving=!!state.address&&checking&&!access;
  const primary=()=>resolving?<span className="btn btn-inverse btn-lg home-action-placeholder" aria-hidden="true">Explore markets</span>:<Link href={destination} className="btn btn-inverse btn-lg">{action}<ArrowUpRight size={18} strokeWidth={1.75}/></Link>;
  return <main id="main" tabIndex={-1} className="home">
    <Halftone/>
    <JointHero id="the-idea">
      <h1 id="hero-title">Combinatorial information markets.</h1>
      <p className="home-lede">Trade how events affect each other. One pool prices every question, every combination and every what-if.</p>
      <div className="home-actions">{primary()}<Link href="/docs#pricing" className="text-link">Fund a pool</Link></div>
    </JointHero>

    <section className="home-ways home-band" id="ways-in" aria-labelledby="ways-title">
      <h2 id="ways-title">One pool, three ways in.</h2>
      <ul>
        <li><Link href={destination}><strong>Trade outcomes</strong><span>Buy one answer, two answers together, or see how one answer moves another before you buy.</span><Arrow/></Link></li>
        <li><Link href="/docs#pricing"><strong>Fund a pool</strong><span>Put up the questions your team needs answered. One funded pool prices all of them and how they connect.</span><Arrow/></Link></li>
        <li><Link href="/docs#agents"><strong>Run an agent</strong><span>Point an agent at a pool with the SDK in TypeScript, Python, Rust or C++. It starts in paper mode.</span><Arrow/></Link></li>
      </ul>
    </section>

    <section className="home-proof home-band" id="how-it-works" aria-labelledby="proof-title">
      <div>
        <h2 id="proof-title">Every price has a public record.</h2>
        <p>Rules and sources are fixed before trading opens. Answers are posted on Reality.eth with a bond, and any challenge goes to Kleros jurors.</p>
      </div>
      <dl>
        <div><dt>A live pool on Monad testnet</dt><dd><a className="home-record" href={`https://testnet.monadscan.com/address/${EXAMPLE.proofPool}`} target="_blank" rel="noreferrer">{short(EXAMPLE.proofPool)}</a></dd></div>
        <div><dt>Its question on Reality.eth</dt><dd><a className="home-record" href={`https://sepolia.etherscan.io/tx/${EXAMPLE.proofQuestionTx}`} target="_blank" rel="noreferrer">{short(EXAMPLE.proofQuestionTx)}</a></dd></div>
        <div><dt>Collateral</dt><dd>Test AUSD</dd></div>
      </dl>
    </section>

    <section className="home-close home-band" aria-labelledby="close-title">
      <h2 id="close-title">See how your questions connect.</h2>
      {primary()}
      <VisitorStatus access={access}/>
    </section>
  </main>;
}
