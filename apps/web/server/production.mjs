import {installRpcCapacity} from './rpc-capacity.mjs';
import {routedCommand, supabaseKv} from './supabase-kv.mjs';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { localApi } from './local-api.mjs';
import { cookieValue } from './session.mjs';
import { isTestingOperator, testingPages } from './testing-access.mjs';
import { COMPANY_ORIGINS, hostedConfig, readerProvider } from './network.mjs';
import {previewAccess} from './preview-access.mjs';
import {configureApplications} from './access-applications.mjs';
import { RedisSessionStore, redisCommand } from './redis-session.mjs';
import { runComparison } from './learning-comparison.mjs';
import { learningService, learningRpc, loadLearningModel } from './learning-pool.mjs';
import { poolRpc } from './pool-rpc.mjs';
import { evidenceArchive } from './evidence-archive.mjs';
import { androidAssetLinks } from './native-association.mjs';
import { loadSemanticConfig, semanticDiagnostics } from './semantic-validation.mjs';
import { createSettlementStores } from './settlement-persistence.mjs';
import { starterConfig, starterFunds } from './starter-funds.mjs';
import { fundingAlerts } from './funding-alerts.mjs';
import { clientAddressReader } from './client-address.mjs';
import { publicStatus } from './redact.mjs';
import { workerHealth } from './worker-health.mjs';
import { oracleCatalog, oracleClients, oracleEvidence, oracleService } from './oracle-integration.mjs';
import { oracleRelayWorker } from './oracle-relay-worker.mjs';
import { oracleAnswerWorker } from './oracle-answer-worker.mjs';
import { hybridSettlementCatalog, hybridSettlementWorker } from './hybrid-settlement-worker.mjs';
import { hybridArbitrationWorker } from './hybrid-arbitration-worker.mjs';
import { hybridCourtKeeper } from './hybrid-court-keeper.mjs';
import { hybridOperatorAlerts, readPoolForAlerts, walletBalances } from './hybrid-operator-alerts.mjs';
import { emailConfig, resendDelivery } from './settlement-email.mjs';
import { hybridNoticePools } from './hybrid-notices.mjs';
import { hybridPoolIndexes, hybridPortfolioService } from './hybrid-portfolio.mjs';
import { hybridMarketService } from './hybrid-market-service.mjs';
import { proofCaptureRules, proofCaptureService } from './proof-captures.mjs';
import { hybridAgentPools } from './hybrid-pool-service.mjs';
import { periodicTasks } from './scheduler.mjs';
import { rpcMeter } from './rpc-meter.mjs';
import { llmsTxt, renderShell, robotsTxt, sitemapXml } from './seo.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const security = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains', 'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), hid=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
};

export function productionServer(config, store, staticRoot = dist) {
  const clientAddress = clientAddressReader(config.clientAddressHeader || 'x-forwarded-for');
  // The previous company host redirects to the primary origin. It keeps answering what other parties already hold
  // links to or send credentials to: content addressed evidence and rules recorded on chain, the WebAuthn related
  // origins file that keeps existing passkeys valid, and agent and prover requests that cannot follow a redirect.
  const legacyHosts = new Set((config.legacyOrigins ?? []).map(origin => new URL(origin).host));
  const committedPath = /^(?:\/\.well-known\/webauthn|\/hybrid-meta-evidence\.json|\/api\/(?:pilot\/evidence|oracle\/evidence|settlement\/packets|hybrid\/rules)\/.*)$/;
  const agentPath = /^\/api\/(?:agent-runtime|settlement\/proof-captures)(?:\/.*)?$/;
  // The first requests after a start log how the hosting proxy forwards addresses (counts only, never addresses),
  // which shows whether FLURBO_CLIENT_IP_HEADER needs to change.
  let forwardingLogs = 0;
  const startedAt = Math.floor(Date.now() / 1000);
  const api = localApi({ publicOrigin: config.origin, rpcUrl: config.rpcUrl, store, sharedLimits: config.sharedLimits !== false, getLearningReport: () => config.learningReport,
    envioUrl: config.envioGraphqlUrl || null, clientAddress,
    applications:config.applications, previewAccess:config.previewAccess===undefined?previewAccess():config.previewAccess, testingOperatorAccount:config.testingOperatorAccount, testFaucet:config.testFaucet, learningPool: config.learningPool, learningOperatorAccount: config.learningOperatorAccount,
    learningDashboardUrl: config.learningDashboardUrl, agentPools: config.agentPools, evidence: config.evidenceArchive, settlementPackets:config.settlementPackets, starter:config.starter, funding:config.fundingAlerts, oracle:config.oracle, oracleEvidenceStore:config.oracleEvidence, hybridNotices:config.hybridNotices, hybrid:config.hybrid, hybridPortfolio:config.hybridPortfolio, proofCaptures:config.proofCaptures });
  config.metrics = api.metrics;
  config.notices = api.notices;
  const handle = async (req, res) => {
    for (const [key, value] of Object.entries(security)) res.setHeader(key, value);
    // Liveness only. This deliberately does not claim contracts or RPC are ready.
    if (req.url === '/healthz' && req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(publicStatus({ service: 'flurbo', chain_state: 'not_checked', learning_comparison: config.learningReport ? 'ready' : config.learningStatus || 'unavailable', learning_pool: config.learningPool ? 'configured' : 'unavailable', learning_model: config.learningModelStatus || 'unavailable', scheduler: config.scheduler ? config.scheduler.status() : 'disabled', settlement_bot: config.scheduler ? config.scheduler.status() : 'disabled', agent_pools: config.agentPools ? { configured: config.agentPools.services.size, pending: config.agentPools.pending() } : null, oracle_answerer: config.oracleAnswerer ? config.oracleAnswerer.status() : 'disabled', oracle_relay: config.oracleRelay ? config.oracleRelay.status() : 'disabled', hybrid_settlement: config.hybridSettlement ? config.hybridSettlement.status() : 'disabled', hybrid_arbitration: config.hybridArbitration ? config.hybridArbitration.status() : 'disabled', hybrid_court: config.hybridCourt ? config.hybridCourt.status() : 'disabled', hybrid_alerts: config.hybridAlerts ? config.hybridAlerts.status() : 'disabled', proof_captures: config.proofCaptures ? `enabled (${config.proofCaptures.size} rules)` : 'disabled',
      ...(config.rpcMeter ? { rpc_usage: config.rpcMeter.snapshot() } : {}) }))); return; }
    if (req.url === '/healthz/workers' && ['GET', 'HEAD'].includes(req.method)) {
      const health = workerHealth({ hybrid_settlement: config.hybridSettlement?.status(), hybrid_court: config.hybridCourt?.status(),
        hybrid_alerts: config.hybridAlerts?.status() }, { startedAt });
      res.writeHead(health.ok ? 200 : 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify(health)); return;
    }
    if (legacyHosts.has(req.headers.host)) {
      if (!req.url || req.url.length > 4096) { res.writeHead(414); res.end(); return; }
      const path = req.url.split('?')[0], read = ['GET', 'HEAD'].includes(req.method);
      if (!(read && committedPath.test(path)) && !agentPath.test(path)) {
        res.writeHead(308, { Location: config.origin + req.url, 'Cache-Control': 'public, max-age=3600' }); res.end(); return;
      }
      req.headers.host = new URL(config.origin).host;
    }
    if (req.headers.host !== new URL(config.origin).host) { res.writeHead(421); res.end(`Use ${config.origin}`); return; }
    if (forwardingLogs < 20 && req.url?.startsWith('/api/')) {
      forwardingLogs++;
      const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',').filter(x => x.trim()).length;
      console.log(JSON.stringify({ status: 'client_address_headers', forwarded_entries: forwarded,
        cf_connecting_ip: Boolean(req.headers['cf-connecting-ip']), true_client_ip: Boolean(req.headers['true-client-ip']) }));
    }
    if (req.url === '/.well-known/webauthn' && ['GET', 'HEAD'].includes(req.method)) {
      const origins = config.relatedOrigins ?? [];
      res.writeHead(origins.length ? 200 : 404, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' });
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify(origins.length ? { origins } : { error: 'No related origins' })); return;
    }
    if (req.url === '/.well-known/assetlinks.json' && ['GET', 'HEAD'].includes(req.method)) {
      const body = config.androidAssetLinks;
      res.writeHead(body ? 200 : 404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify(body || { error: 'Android association is not configured' })); return;
    }
    if (!req.url || req.url.length > 4096) { res.writeHead(414); res.end(); return; }
    await api(req, res, async () => {
      if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405); res.end(); return; }
      // Page-like paths that are not allowed get the public app shell with a 404
      // status, so visitors see Flurbo navigation. Assets keep a plain 404.
      const notFound = async (pathname) => {
        if (/\.[a-zA-Z0-9]+$/.test(pathname.split('/').pop() || '')) { res.writeHead(404); res.end('Not found'); return; }
        try {
          const shell = renderShell(await readFile(resolve(staticRoot, 'index.html'), 'utf8'), pathname, config.origin, { notFound: true });
          res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(req.method === 'HEAD' ? undefined : shell);
        } catch { if (!res.headersSent) res.writeHead(404); res.end('Not found'); }
      };
      try {
        const pathname = new URL(req.url, config.origin).pathname;
        // Crawler files are generated for the configured origin, so every link in them is absolute and current.
        const crawl = pathname === '/robots.txt' ? ['text/plain', () => robotsTxt(config.origin)]
          : pathname === '/sitemap.xml' ? ['application/xml; charset=utf-8', async () =>
            sitemapXml(config.origin, (await stat(resolve(staticRoot, 'index.html'))).mtime.toISOString().slice(0, 10))]
          : pathname === '/llms.txt' ? ['text/plain; charset=utf-8', () => llmsTxt(config.origin)] : null;
        if (crawl) {
          const body = await crawl[1]();
          res.writeHead(200, { 'Content-Type': crawl[0], 'Cache-Control': 'public, max-age=3600' });
          res.end(req.method === 'HEAD' ? undefined : body); return;
        }
        const operatorPage = testingPages.has(pathname);
        if (operatorPage) {
          const session = await store.read(cookieValue(req.headers.cookie, '__Host-flurbo_tools') ?? cookieValue(req.headers.cookie, 'flurbo_tools'), config.origin);
          res.setHeader('Cache-Control','no-store');
          if (!isTestingOperator(session, config.testingOperatorAccount)) { await notFound(pathname); return; }
        }
        // Serve agent deep links on direct visits too; API session and invite gates still protect data.
        const agentPage = /^\/agents(?:\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$/.test(pathname);
        const page = agentPage || /^\/oracle(?:\/[a-z0-9-]{1,64})?$/.test(pathname) || /^\/markets\/oracle\/[a-z0-9-]{1,64}$/.test(pathname) || /^\/markets\/hybrid\/0x[0-9a-f]{40}\/(?:[0-9]|[12][0-9]|3[01])(?:\/thesis)?$/i.test(pathname) || /^\/markets\/practice-[0-9a-f]{40}\/[0-3](?:\/thesis)?$/.test(pathname) || ['/', '/docs', '/combinatorial-information-markets', '/markets', '/fund', '/access', '/login', '/signup', '/account', '/portfolio', '/history', '/events', '/metrics'].includes(pathname);
        const brandAsset=/^\/brand\/(?:flurbo-icon-512\.png|flurbo-profile-2026\.png|flurbo-logo\.svg|flurbo-social-(?:landscape|portrait|banner|banner-v2)\.png)$/.test(pathname);
        const publicationAsset=pathname==='/hybrid-meta-evidence.json';
        if (!page && !brandAsset && !publicationAsset && !/^\/(?:assets\/[a-zA-Z0-9_.-]+|favicon(?:-contour)?\.svg|robots\.txt)$/.test(pathname)) { await notFound(pathname); return; }
        const file = resolve(staticRoot, page ? 'index.html' : pathname.slice(1));
        if (!(await stat(file)).isFile()) throw new Error('Not a file');
        const type = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json':'application/json', '.svg': 'image/svg+xml', '.png':'image/png', '.pdf':'application/pdf', '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain', '.wasm':'application/wasm', '.zkey':'application/octet-stream' }[extname(file)] || 'application/octet-stream';
        const cache=publicationAsset||pathname==='/robots.txt'?'public, max-age=3600':operatorPage || page ? 'no-store' : 'public, max-age=31536000, immutable';
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': cache });
        // Pages get their own head and, when public, a crawlable copy of their content.
        res.end(req.method === 'HEAD' ? undefined : page ? renderShell(await readFile(file, 'utf8'), pathname, config.origin) : await readFile(file));
      } catch { if (!res.headersSent) res.writeHead(404); res.end('Not found'); }
    });
  };
  // Each request runs under a short route label so the RPC meter can say which pages and APIs spend the quota.
  return createServer({ requestTimeout: 30_000, headersTimeout: 10_000, maxHeaderSize: 16_384 },
    (req, res) => config.rpcMeter ? config.rpcMeter.run(routeLabel(req.url), () => handle(req, res)) : handle(req, res));
}

function routeLabel(url = '/') {
  const path = url.split('?')[0];
  if (path === '/healthz') return 'web:/healthz';
  const api = path.match(/^\/api\/([a-z]+)/);
  return api ? `web:/api/${api[1]}` : 'web:page';
}

const companyFactories = { oracleCatalog, oracleClients, oracleEvidence, oracleService, oracleAnswerWorker, oracleRelayWorker,
  hybridSettlementCatalog, hybridSettlementWorker, hybridArbitrationWorker, hybridCourtKeeper, hybridOperatorAlerts,
  readPoolForAlerts, walletBalances, emailConfig, resendDelivery, hybridNoticePools, hybridPoolIndexes, hybridPortfolioService,
  hybridMarketService, proofCaptureRules, proofCaptureService, hybridAgentPools, poolRpc };

// Company-site markets and workers. Every service and worker sees the hybrid pools in config/hybrid-markets.json.
export async function companyMarkets({ config, store, settlementStores, readConfig, env = process.env, factories = {} }) {
  const f = { ...companyFactories, ...factories };
  const catalog = f.oracleCatalog(await readConfig('config/oracle-markets.json'));
  const hybrid = f.hybridSettlementCatalog(await readConfig('config/hybrid-markets.json'));
  let hybridRelayTail = Promise.resolve();
  const hybridRelaySend = task => {
    const next = hybridRelayTail.then(task, task);
    hybridRelayTail = next.catch(() => {});
    return next;
  };
  const sepoliaRpc = env.FLURBO_SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com';
  const [source, market] = f.oracleClients(sepoliaRpc, config.rpcUrl);
  config.oracleEvidence = f.oracleEvidence(store.command, config.evidenceOrigin);
  const juror = /^0x[0-9a-fA-F]{40}$/.test(env.FLURBO_HYBRID_JUROR_ADDRESS || '') ? env.FLURBO_HYBRID_JUROR_ADDRESS : null;
  const hybridIndexes = f.hybridPoolIndexes({ pools: hybrid.pools, market, command: store.command,
    fallbackRpc: new URL(config.rpcUrl).hostname === 'testnet-rpc.monad.xyz' ? null : f.poolRpc('https://testnet-rpc.monad.xyz') });
  config.hybridNotices = f.hybridNoticePools({ pools: hybrid.pools, market, source, command: store.command, indexes: hybridIndexes });
  // The same index Map as notices and Portfolio, so each persisted index keeps a single writer.
  config.agentPools = await f.hybridAgentPools({ catalog: hybrid, rpc: f.poolRpc(config.rpcUrl), indexes: hybridIndexes });
  if (hybrid.pools.length) config.hybridPortfolio = f.hybridPortfolioService({ catalog: hybrid, market, indexes: hybridIndexes });
  if (hybrid.pools.length) config.hybrid = f.hybridMarketService({ catalog: hybrid,
    market, source, evidence: config.oracleEvidence, origin: config.evidenceOrigin, command: store.command });
  const proofRules = f.proofCaptureRules(hybrid.pools);
  if (proofRules.size && env.FLURBO_PROOF_SUBMIT_TOKEN) config.proofCaptures = f.proofCaptureService({ rules: proofRules,
    captureStore: settlementStores.captureStore, token: env.FLURBO_PROOF_SUBMIT_TOKEN });
  if (catalog.routes.some(route => route.evidenceOrigin !== config.evidenceOrigin)) throw Error('Oracle evidence origin must match the evidence origin');
  config.oracle = f.oracleService({ catalog, source, market, evidence: config.oracleEvidence });
  if (env.FLURBO_ORACLE_ANSWER_ENABLED === 'true' && catalog.routes.length) {
    config.oracleAnswerer = f.oracleAnswerWorker({ routes: catalog.routes, source,
      command: store.command, rpcUrl: sepoliaRpc,
      privateKey: env.FLURBO_ORACLE_ANSWER_PRIVATE_KEY,
      beaconUrl: env.FLURBO_SEPOLIA_BEACON_URL || null });
  }
  if (env.FLURBO_ORACLE_RELAY_ENABLED === 'true' && catalog.routes.length) {
    config.oracleRelay = f.oracleRelayWorker({ routes: catalog.routes, source, market,
      command: store.command, evidence: config.oracleEvidence, rpcUrl: config.rpcUrl,
      privateKey: env.FLURBO_ORACLE_RELAY_PRIVATE_KEY });
  }
  if (env.FLURBO_HYBRID_SETTLEMENT_ENABLED === 'true' && hybrid.pools.length) {
    config.hybridSettlement = f.hybridSettlementWorker({ pools: hybrid.pools, source, market,
      command: store.command, archive: config.evidenceArchive,
      captureStore: settlementStores.captureStore, packetStore: settlementStores.packetStore,
      oracleEvidence: config.oracleEvidence, origin: config.evidenceOrigin, marketRpcUrl: config.rpcUrl,
      proposerPrivateKey: env.FLURBO_HYBRID_PROPOSER_PRIVATE_KEY,
      relayPrivateKey: env.FLURBO_HYBRID_RELAY_PRIVATE_KEY, relaySend: hybridRelaySend,
      answererPrivateKey: env.FLURBO_HYBRID_ANSWER_PRIVATE_KEY || null,
      sourceRpcUrl: sepoliaRpc });
  }
  if (env.FLURBO_HYBRID_ARBITRATION_ENABLED === 'true' && hybrid.pools.length) {
    const routes = hybrid.pools.flatMap(pool => pool.prepared.draft.events.map((event, eventIndex) =>
      event.route === 'mechanical' ? { id: `${pool.id}-${eventIndex}`, pool: pool.pool,
        resolver: pool.resolver, adapter: pool.adapter, manager: pool.manager,
        relay: pool.prepared.relay, rulesHash: pool.rulesHash,
        eventHash: pool.prepared.eventHashes[eventIndex], eventIndex,
        deploymentBlock: pool.deploymentBlock, question: event.question } : null).filter(Boolean));
    if (routes.length) config.hybridArbitration = f.hybridArbitrationWorker({ routes, source, market,
      command: store.command, evidence: config.oracleEvidence, marketRpcUrl: config.rpcUrl,
      sourceRpcUrl: sepoliaRpc,
      managerPrivateKey: env.FLURBO_HYBRID_CASE_MANAGER_PRIVATE_KEY,
      relayPrivateKey: env.FLURBO_HYBRID_RELAY_PRIVATE_KEY, relaySend: hybridRelaySend });
    const courtPools = hybrid.pools.filter(pool => pool.prepared.draft.events.some(event => event.route === 'reality'));
    if (courtPools.length) config.hybridCourt = f.hybridCourtKeeper({ pools: courtPools, source, command: store.command,
      evidence: config.oracleEvidence, rpcUrl: sepoliaRpc,
      privateKey: env.FLURBO_HYBRID_CASE_MANAGER_PRIVATE_KEY,
      maxDisputeFeeWei: BigInt(env.FLURBO_HYBRID_MAX_DISPUTE_FEE_WEI || '20000000000000000'), juror });
  }
  if (env.FLURBO_HYBRID_ALERTS_ENABLED === 'true' && hybrid.pools.length) {
    try {
      const mail = f.emailConfig(env);
      config.hybridAlerts = f.hybridOperatorAlerts({ pools: hybrid.pools, command: store.command,
        readPool: record => f.readPoolForAlerts(record, market, source, juror), deliver: f.resendDelivery(mail),
        from: mail.from, to: mail.to, origin: config.origin,
        workers: () => ({ hybrid_settlement: config.hybridSettlement?.status(),
          hybrid_arbitration: config.hybridArbitration?.status(), hybrid_court: config.hybridCourt?.status() }),
        balances: () => f.walletBalances(source, hybrid.pools, market) });
    } catch { console.error('Hybrid alerts disabled: set FLURBO_MONITOR_EMAIL_TO, FLURBO_MONITOR_EMAIL_FROM and FLURBO_MONITOR_RESEND_KEY'); }
  }
}

async function main() {
  const config = hostedConfig();
  // Estimated RPC spend per caller (rpc-meter.mjs), on /healthz and in an hourly log line. Installed before any
  // client is built, so every chain request made through fetch is counted under its worker or route label.
  // Monad requests are also paced under the provider's throughput cap (Alchemy free tier: 300 units a second).
  // FLURBO_MONAD_RPC_UNITS_PER_SECOND changes the pace; 0 turns it off.
  const monadPace = Number(process.env.FLURBO_MONAD_RPC_UNITS_PER_SECOND ?? 250);
  const meter = config.rpcMeter = rpcMeter({ chains: { 'monad-public': 'https://testnet-rpc.monad.xyz', monad: config.rpcUrl,
    'sepolia-public': 'https://ethereum-sepolia-rpc.publicnode.com', sepolia: process.env.FLURBO_SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com' },
    pace: monadPace > 0 ? { monad: { unitsPerSecond: monadPace, burst: monadPace } } : {} });
  globalThis.fetch = meter.wrapFetch(globalThis.fetch.bind(globalThis));
  setInterval(() => console.log(meter.line()), 3_600_000).unref();
  const companySite = COMPANY_ORIGINS.has(config.origin);
  config.envioGraphqlUrl = process.env.FLURBO_ENVIO_GRAPHQL_URL || null;
  // Which forwarded header carries the visitor address for per-client rate limits (client-address.mjs).
  config.clientAddressHeader = process.env.FLURBO_CLIENT_IP_HEADER || 'x-forwarded-for';
  config.applications = configureApplications();
  config.androidAssetLinks = config.origin === 'https://flurbo.singu.online' ? androidAssetLinks() : null;
  // With FLURBO_SUPABASE_KV=true, price history, the trade history and payout indexes and operator metrics live
  // in Supabase (migration 004) instead of Redis; every other key stays in Redis. Copy them first with
  // scripts/move-kv-to-supabase.mjs.
  const redis = redisCommand();
  const store = new RedisSessionStore(process.env.FLURBO_SUPABASE_KV === 'true' ? routedCommand(redis, supabaseKv()) : redis);
  await store.command('PING');
  // Rate windows (chain requests, page requests, agent runtime requests) count in this process by default:
  // Render runs one instance, and a shared Redis counter cost one command per request. Set
  // FLURBO_SHARED_LIMITS=true when running more than one instance so they share the budgets again.
  const sharedLimits = config.sharedLimits = process.env.FLURBO_SHARED_LIMITS === 'true';
  installRpcCapacity({command:sharedLimits?store.command:null});
    config.evidenceArchive = evidenceArchive(store.command, config.evidenceOrigin);
    const settlementStores = createSettlementStores({command:store.command,origin:config.evidenceOrigin});
    config.settlementPackets = settlementStores.packetStore;
  config.starter = starterFunds({ config: starterConfig(), command: store.command, rpcUrl: config.rpcUrl });
  if (companySite && config.starter && config.starter.address.toLowerCase() !== process.env.FLURBO_COMPANY_STARTER_ADDRESS?.toLowerCase())
    throw Error('Company starter wallet needs an explicit matching public address');
  // Low-balance email for the AUSD dispenser and the starter MON wallet, checked by the scheduler.
  config.fundingAlerts = fundingAlerts({ rpcUrl: config.rpcUrl, command: store.command, dispenser: config.testFaucet,
    starter: config.starter ? { address: config.starter.address, amount: config.starter.amountWei } : null });
  if (companySite) await companyMarkets({ config, store, settlementStores,
    readConfig: name => readFile(resolve(root, name), 'utf8').then(JSON.parse) });
  // Invalid semantic configuration fails the deploy here instead of failing purchases later.
  const semantics = loadSemanticConfig();
  const semanticStatus = semanticDiagnostics(semantics, [...(config.agentPools?.services ?? [])]
    .map(([namespace, service]) => ({ namespace, manifest: service.manifest })));
  console.log(`Semantic validation ${semantics.mode} (revision ${semantics.revision.slice(0, 12)}): `
    + semanticStatus.markets.map(m => `${m.namespace}=${m.status}`).join(', '));
  for (const m of semanticStatus.markets) if (m.error) console.error(`Semantic rules for ${m.namespace} are misconfigured; new purchases there stop until fixed: ${m.error}`);
  if (semanticStatus.unusedRules.length) console.warn(`Semantic rules configured for unknown pools: ${semanticStatus.unusedRules.join(', ')}`);
  const comparison = new AbortController();
  config.learningStatus = 'starting';
  // Do not hold up account/trading access while a sleeping free-tier server warms.
  void runComparison({ signal: comparison.signal }).then(report => {
    config.learningReport = report;
    config.learningStatus = 'ready';
    console.log('Rust comparison ready: fixed synthetic suite; executable pool prices unchanged');
  }).catch(() => {
    config.learningStatus = 'unavailable';
    console.error('Rust comparison unavailable; comparison API disabled, existing trading service continues');
  });
  // Optional operator access is a Mera login identity, separate from the immutable
  // MetaMask updater. Never infer administrator access from a client-supplied wallet.
  const operatorAccount = process.env.FLURBO_LEARNING_OPERATOR_ACCOUNT?.toLowerCase();
  config.learningOperatorAccount = /^0x[0-9a-f]{40}$/.test(operatorAccount || '') && !/^0x0{40}$/.test(operatorAccount) ? operatorAccount : null;
  let learningModel = null;
  try {
    if (companySite) throw Error('Company site does not load the legacy learning pool');
    const manifest = JSON.parse(await readFile(resolve(root, 'config/learning-testnet.json'), 'utf8'));
    config.learningPool = learningService({ manifest, rpc: learningRpc(config.rpcUrl), modelReport: () => learningModel });
    config.learningModelStatus = 'starting';
    void loadLearningModel().then(report => { learningModel = report; config.learningModelStatus = 'ready'; }).catch(() => {
      config.learningModelStatus = 'unavailable';
      console.error('Learning fixture unavailable; proposal preparation disabled');
    });
  } catch { if (!companySite) console.error('Learning pool configuration unavailable; existing trading continues'); }
  let reader, learningReader;
  if (config.learningPool) {
    config.learningDashboardUrl = 'http://127.0.0.1:18768';
    learningReader = spawn(process.env.PYTHON || 'python3', ['scripts/serve_dashboard.py', '--manifest',
      'config/learning-testnet.json', '--learning-market', '--port', '18768',
      '--provider', readerProvider(process.env.FLURBO_ALCHEMY_TESTNET_RPC_URL)], { cwd: root, stdio: 'inherit', windowsHide: true });
    learningReader.on('error', () => console.error('Learning market reader could not start; requests will remain unavailable'));
    learningReader.on('exit', () => console.error('Learning market reader stopped; requests will remain unavailable'));
  }
  if (!companySite && process.env.FLURBO_MANIFEST_JSON) {
    const manifest = JSON.parse(process.env.FLURBO_MANIFEST_JSON);
    if (manifest.environment !== 'public_testnet' || manifest.status !== 'verified_snapshot' || manifest.chain_id !== 10143) throw new Error('Verified public Monad testnet manifest required');
    // The non-secret manifest is supplied through hosting configuration, never
    // copied from a developer's local fork or accepted from an HTTP request.
    const { writeFile } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const manifestPath = resolve(tmpdir(), 'flurbo-public-manifest.json');
    await writeFile(manifestPath, JSON.stringify(manifest), { mode: 0o600 });
    reader = spawn(process.env.PYTHON || 'python3', ['scripts/serve_dashboard.py', '--manifest', manifestPath,
      '--provider', readerProvider(process.env.FLURBO_ALCHEMY_TESTNET_RPC_URL)], { cwd: root, stdio: 'inherit', windowsHide: true });
    reader.on('error', () => { console.error('Public chain reader could not start'); process.exit(1); });
    reader.on('exit', () => { console.error('Public chain reader stopped'); process.exit(1); });
  }
  const server = productionServer(config, store);
  server.listen(config.port, '0.0.0.0', () => console.log('Flurbo server ready; public trading requires a verified deployment manifest'));
  // Timers started inside a labelled run keep the label, so every tick of each worker is metered under its name.
  meter.run('oracle-answerer', () => config.oracleAnswerer?.start());
  meter.run('oracle-relay', () => config.oracleRelay?.start());
  meter.run('hybrid-settlement', () => config.hybridSettlement?.start());
  meter.run('hybrid-arbitration', () => config.hybridArbitration?.start());
  meter.run('hybrid-court', () => config.hybridCourt?.start());
  meter.run('hybrid-alerts', () => config.hybridAlerts?.start());
  // Optional periodic tasks for hosts without a reliable free cron: retry agent pools still pending, advance the
  // operator metrics scan, check funding balances and send member notices. FLURBO_SETTLEMENT_BOT is the legacy name.
  const schedulerOn = process.env.FLURBO_SCHEDULER === 'true' || process.env.FLURBO_SETTLEMENT_BOT === 'true';
  if (process.env.FLURBO_SETTLEMENT_BOT === 'true' && process.env.FLURBO_SCHEDULER !== 'true') console.warn('FLURBO_SETTLEMENT_BOT is a legacy name; set FLURBO_SCHEDULER=true');
  if (schedulerOn) {
    let lastNoticeLine = null;
    config.scheduler = periodicTasks({ log: console.log, tasks: {
      agentPools: config.agentPools ? () => meter.run('agent-pools', () => config.agentPools.refresh()) : null,
      metrics: config.metrics ? () => meter.run('metrics', () => config.metrics.tick()) : null,
      funds: config.fundingAlerts ? () => meter.run('funding-alerts', () => config.fundingAlerts.tick()) : null,
      // Member counts go to the log only; the public health check says no notices were sent.
      notices: config.notices ? async () => {
        const result = await meter.run('notices', () => config.notices.tick()), d = config.notices.diagnostics?.();
        if (!(d && d.stages && !d.emailed)) return result;
        const line = `[notices] stages ${d.stages}, wallets ${d.wallets}, unlinked ${d.unlinked}, no verified email ${d.withoutEmail}`;
        if (line !== lastNoticeLine) console.log(lastNoticeLine = line);
        return `${result} (none sent; see logs)`;
      } : null } });
    config.scheduler.start();
    console.log('Scheduler enabled: agent pools, metrics, funding alerts and notices every 2 minutes');
  }
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => {
    comparison.abort(); config.scheduler?.stop(); config.oracleAnswerer?.stop(); config.oracleRelay?.stop();
    config.hybridSettlement?.stop(); config.hybridArbitration?.stop(); config.hybridCourt?.stop(); config.hybridAlerts?.stop();
    server.close(() => process.exit(0)); reader?.kill(); learningReader?.kill();
    setTimeout(() => process.exit(0), 5000).unref();
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch(() => { console.error('Hosting startup failed. Check origin, network, Redis and public deployment configuration.'); process.exitCode = 1; });
