import assert from 'node:assert/strict';
import { test } from 'node:test';
import { request as httpRequest } from 'node:http';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { privateKeyToAccount } from 'viem/accounts';
import { SessionStore } from '../server/session.mjs';
import { RedisSessionStore, redisCommand } from '../server/redis-session.mjs';
import { hostedConfig, TESTNET } from '../server/network.mjs';
import { productionServer } from '../server/production.mjs';
import { androidAssetLinks } from '../server/native-association.mjs';

const signer = privateKeyToAccount(('0x' + '11'.repeat(32)) as `0x${string}`);
const origin = 'https://flurbo.singu.online';
function memoryRedis() {
  const data = new Map<string,string>();
  const command = async (...args: Array<string | number>) => {
    const [cmd,key,value] = args as string[];
    if(cmd === 'EVAL') return 1;
    if(cmd === 'SET') { data.set(key,value); assert.ok(Number(args[4]) > 0); return 'OK'; }
    const result = data.get(key) || null;
    if(cmd === 'GETDEL' || cmd === 'DEL') data.delete(key);
    return result;
  };
  return {data,command};
}
test('durable session adapter survives service reconstruction, consumes proofs once and revokes everywhere', async () => {
  let now = Date.now(); const redis = memoryRedis();
  const first = new RedisSessionStore(redis.command,()=>now), restarted = new RedisSessionStore(redis.command,()=>now);
  const challenge = await first.challenge(signer.address,origin,'passkey');
  const signature = await signer.signMessage({message:challenge.message});
  const attempts = await Promise.allSettled([first.verify(challenge.id,signature,origin),restarted.verify(challenge.id,signature,origin)]);
  assert.equal(attempts.filter(a=>a.status==='fulfilled').length,1);
  const login = (attempts.find(a=>a.status==='fulfilled') as PromiseFulfilledResult<any>).value;
  assert.equal((await restarted.read(login.sessionId,origin)).method,'passkey');
  assert.equal(await restarted.read(login.sessionId,'https://other.example'),null);
  assert.ok(![...redis.data.keys()].some(k=>k.includes(login.sessionId)));
  await restarted.revoke(login.sessionId); assert.equal(await first.read(login.sessionId,origin),null);
  const stale = await first.challenge(signer.address,origin); now += 300001;
  await assert.rejects(restarted.verify(stale.id,await signer.signMessage({message:stale.message}),origin));
});
test('host configuration rejects local/mainnet RPC and session storage never falls back to memory', async () => {
  const env = {FLURBO_ORIGIN:origin,FLURBO_NETWORK:'public_testnet'};
  assert.equal(hostedConfig(env).rpcUrl,TESTNET.rpc + '/');
  const companyOrigin = 'https://flurbopm.singu.online';
  const company = {...env,FLURBO_ORIGIN:companyOrigin};
  // The company site needs none of the retired pilot registry, pilot switch or settlement bot variables.
  assert.equal(hostedConfig(company).origin,companyOrigin);
  for(const extra of [{FLURBO_SCHEDULER:'true'},{FLURBO_SETTLEMENT_BOT:'true'},{FLURBO_COLLECTIONS_SOURCE:'registry',FLURBO_PILOT_DISABLED:'true',FLURBO_SETTLEMENT_BOT:'true'}])
    assert.equal(hostedConfig({...company,...extra}).origin,companyOrigin);
  assert.throws(()=>hostedConfig({...env,FLURBO_ORIGIN:'https://evil.singu.online'}));
  for(const url of ['http://127.0.0.1:18545','https://rpc.monad.xyz','https://evil.example']) assert.throws(()=>hostedConfig({...env,FLURBO_ALCHEMY_TESTNET_RPC_URL:url}));
  assert.throws(()=>hostedConfig({...env,FLURBO_NETWORK:'mainnet'}));
  assert.throws(()=>redisCommand({}));
  const command = redisCommand({UPSTASH_REDIS_REST_URL:'https://fixture.upstash.io',UPSTASH_REDIS_REST_TOKEN:'fixture'}, async () => Response.json({error:'denied'}));
  await assert.rejects(command('GET','key'));
});
test('hosted HTTP serves guarded SPA routes, secure login and MetaMask-only submission policy without local funding', async () => {
  const directory = await mkdtemp(join(tmpdir(),'flurbo-server-'));
  await writeFile(join(directory,'index.html'),'<html>Flurbo</html>');
  await mkdir(join(directory,'brand'));
  await writeFile(join(directory,'brand','flurbo-social-landscape.png'),'landscape');
  await writeFile(join(directory,'brand','flurbo-social-portrait.png'),'portrait');
  await writeFile(join(directory,'brand','flurbo-social-banner.png'),'banner');
  await writeFile(join(directory,'brand','flurbo-social-banner-v2.png'),'banner-v2');
  await writeFile(join(directory,'brand','flurbo-profile-2026.png'),'profile');
  await writeFile(join(directory,'favicon-contour.svg'),'<svg/>');
  await writeFile(join(directory,'technical_litepaper.pdf'),'%PDF-fixture');
  await writeFile(join(directory,'robots.txt'),'User-agent: *\nDisallow: /markets\n');
  const store = new SessionStore();
  const learningReport = {schema:'flurbo.learning-comparison.v1',input:'synthetic',changesExecutablePrices:false};
  const config = {previewAccess:null,testingOperatorAccount:signer.address.toLowerCase(),origin,rpcUrl:TESTNET.rpc,learningReport: learningReport as typeof learningReport | null, learningStatus: 'starting', androidAssetLinks: null as object[] | null};
  const server = productionServer(config,store,directory);
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const port = (server.address() as {port:number}).port;
  function request(path:string,body?:object,cookie='',host='flurbo.singu.online',requestOrigin=origin,method=body?'POST':'GET'):Promise<any> {
    return new Promise((resolve,reject)=>{
      const req=httpRequest({hostname:'127.0.0.1',port,path,method,headers:{Host:host,Origin:requestOrigin,'Content-Type':'application/json',Cookie:cookie}},res=>{
        let text='';res.on('data',chunk=>text+=chunk);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,text,json:()=>JSON.parse(text)}));
      });req.on('error',reject);req.end(body?JSON.stringify(body):undefined);
    });
  }
  const originalFetch=globalThis.fetch;let broadcasts=0, environment='public_testnet';
  const pool='0x'+'22'.repeat(20);
  globalThis.fetch=async(input,options)=>{
    if(String(input)==='http://127.0.0.1:18765/api/state') return Response.json({environment,chain_id:10143,contracts:{pool,cash:TESTNET.cash}});
    if(String(input)===TESTNET.rpc) { const body=JSON.parse(options!.body as string); if(body.method==='eth_sendRawTransaction') broadcasts++; return Response.json({result:'0x'+'77'.repeat(32)}); }
    throw Error('Unexpected upstream');
  };
  try {
    // Indexer reads moved under /api, behind sign-in; the old open path no longer proxies.
    assert.equal((await request('/envio', {kind:'trades',pool,limit:5})).status,405);
    assert.equal((await request('/envio')).status,404);
    assert.equal((await request('/api/envio', {kind:'trades',pool,limit:5})).status,401);
    assert.equal((await request('/.well-known/assetlinks.json')).status,404);
    config.androidAssetLinks = androidAssetLinks({FLURBO_ANDROID_CERT_SHA256:Array(32).fill('AB').join(':')});
    const association = await request('/.well-known/assetlinks.json',undefined,'','flurbo.singu.online','');
    assert.equal(association.status,200); assert.deepEqual(association.json(),config.androidAssetLinks);
    assert.ok(association.json()[0].relation.includes('delegate_permission/common.handle_all_urls'));
    assert.ok(association.json()[0].relation.includes('delegate_permission/common.get_login_creds'));
    assert.equal(association.headers['content-type'],'application/json'); assert.equal(association.headers.location,undefined);
    assert.equal((await request('/.well-known/assetlinks.json',undefined,'','evil.example')).status,421);
    assert.equal((await request('/.well-known/assetlinks.json',{})).status,405);
    assert.equal((await request('/account')).status,404); // Client route waits for verified auth.
    assert.equal((await request('/portfolio')).status,200);
    assert.equal((await request('/history')).status,200);
    // Direct visits and refreshes must serve the same shell as client-side navigation.
    // Agent data remains protected by the API's passkey and invite checks.
    const agentPath='/agents/12345678-1234-4234-8234-123456789abc';
    for(const path of ['/agents',agentPath,agentPath+'?view=activity','/markets/practice-'+ '22'.repeat(20)+'/0','/markets/practice-'+ '22'.repeat(20)+'/2/thesis']) {
      for(const method of ['GET','HEAD']) {
        const page=await request(path,undefined,'','flurbo.singu.online','',method);
        assert.equal(page.status,200,method+' '+path);
        assert.equal(page.headers['content-type'],'text/html; charset=utf-8');
        assert.equal(page.headers['cache-control'],'no-store');
        assert.match(page.headers['content-security-policy'],/script-src 'self'/);
        assert.equal(page.text,method==='HEAD'?'':'<html>Flurbo</html>');
      }
    }
    for(const path of ['/agents/not-an-id',agentPath+'/extra','/agents/.env'])
      assert.equal((await request(path)).status,404,path);
    assert.equal((await request('/agents',{})).status,405);
    assert.equal((await request('/api/agents')).status,401);
    assert.equal((await request('/rehearsal')).status,404);
    assert.equal((await request('/markets')).status,200);
    const docs = await request('/docs',undefined,'','flurbo.singu.online','');
    assert.equal(docs.status,200);
    assert.match(docs.headers['content-security-policy'],/script-src 'self'/);
    assert.equal(docs.headers['cache-control'],'no-store');
    // The retired September practice alias no longer serves a page.
    assert.equal((await request('/markets/rehearsal/1')).status,404);
    assert.equal((await request('/markets/rehearsal/1/thesis')).status,404);
    assert.equal((await request('/markets/practice-'+'12'.repeat(20)+'/0')).status,200);
    assert.equal((await request('/markets/unknown/99')).status,404);
    assert.equal((await request('/rehearsal-rules')).status,404);
    // Retired pilot market links get the normal "Market not found" page; old practice links redirect in the app.
    for(const path of ['/markets/pilot/0','/markets/pilot/0/thesis','/markets/practice-'+'12'.repeat(20)+'/4','/markets/practice-'+'AB'.repeat(20)+'/0'])
      assert.equal((await request(path)).status,404,path);
    assert.equal((await request('/.env')).status,404);
    for(const path of ['/brand/flurbo-social-landscape.png','/brand/flurbo-social-portrait.png','/brand/flurbo-social-banner.png','/brand/flurbo-social-banner-v2.png','/brand/flurbo-profile-2026.png']) {
      const asset=await request(path);
      assert.equal(asset.status,200,path);
      assert.equal(asset.headers['content-type'],'image/png');
      assert.equal(asset.headers['cache-control'],'public, max-age=31536000, immutable');
    }
    const favicon=await request('/favicon-contour.svg');
    assert.equal(favicon.status,200);
    assert.equal(favicon.headers['content-type'],'image/svg+xml');
    // Unknown page-like paths keep a 404 status but show the Flurbo shell; assets stay plain.
    for(const path of ['/does-not-exist','/markets/unknown/99','/agents/not-an-id','/rehearsal']) {
      const missing=await request(path);
      assert.equal(missing.status,404,path);
      assert.equal(missing.headers['content-type'],'text/html; charset=utf-8',path);
      assert.equal(missing.headers['cache-control'],'no-store',path);
      assert.equal(missing.text,'<html>Flurbo</html>',path);
    }
    // The litepaper is withdrawn: a stale copy in the build output must not be served.
    for(const path of ['/assets/missing.js','/brand/not-public.png','/.env','/technical_litepaper.pdf','/technical_litepaper.pdf.exe']) {
      const missing=await request(path);
      assert.equal(missing.status,404,path);
      assert.equal(missing.text,'Not found',path);
    }
    const robots=await request('/robots.txt');
    assert.equal(robots.status,200);
    assert.equal(robots.headers['content-type'],'text/plain');
    assert.equal(robots.headers['cache-control'],'public, max-age=3600');
    assert.match(robots.text,/Disallow: \/markets/);
    // Crawler files are generated for the configured origin, not read from the build output.
    assert.match(robots.text,/^Disallow: \/conditionals$/m);
    assert.ok(robots.text.includes(`Sitemap: ${origin}/sitemap.xml`));
    const sitemap=await request('/sitemap.xml');
    assert.equal(sitemap.status,200);
    assert.equal(sitemap.headers['content-type'],'application/xml; charset=utf-8');
    assert.ok(sitemap.text.includes(`<loc>${origin}/docs</loc>`));
    const explainer=await request('/combinatorial-information-markets');
    assert.equal(explainer.status,200);
    assert.equal(explainer.headers['content-type'],'text/html; charset=utf-8');
    const llms=await request('/llms.txt');
    assert.equal(llms.status,200);
    assert.equal(llms.headers['content-type'],'text/plain; charset=utf-8');
    assert.match(llms.text,/^# Flurbo$/m);
    assert.equal((await request('/technical_litepaper.pdf.exe')).status,404);
    assert.equal((await request('/brand/not-public.png')).status,404);
    assert.equal((await request('/brand/../index.html')).status,404);
    assert.equal((await request('/api/network',undefined,'','evil.example')).status,421);
    assert.equal((await request('/api/auth/challenge',{address:signer.address},'','flurbo.singu.online','https://evil.example')).status,403);
    assert.equal((await request('/api/local-wallet-setup',{wallet:signer.address})).status,404);
    assert.equal((await request('/api/rpc',{method:'anvil_setBalance',params:[]})).status,400);
    assert.equal((await request('/api/learning/comparison')).status,401);
    assert.equal((await request('/healthz')).json().learning_comparison,'ready');
    const idle=(await request('/healthz')).json();
    for(const key of ['pilot_pool','pilot_address','pilot_rules_hash','practice_collections','rehearsal_pool'])assert.ok(!(key in idle),key);
    // The in-process scheduler is opt-in; hosting without FLURBO_SCHEDULER reports it disabled, under both names.
    assert.equal(idle.scheduler,'disabled');assert.equal(idle.settlement_bot,'disabled');assert.equal(idle.agent_pools,null);
    const ns='practice-'+pool.slice(2);
    (config as any).agentPools={services:new Map([[ns,{manifest:{pool},secret:'must-not-leak'}]]),pending:()=>1};
    (config as any).scheduler={status:()=>({enabled:true,cycles:3,agentPools:'added 0, pending 1'})};
    const health=(await request('/healthz')).json();
    assert.equal(health.chain_state,'not_checked');
    assert.deepEqual(health.agent_pools,{configured:1,pending:1});
    assert.deepEqual(health.scheduler,{enabled:true,cycles:3,agentPools:'added 0, pending 1'});assert.deepEqual(health.settlement_bot,health.scheduler);
    assert.ok(!JSON.stringify(health).includes('must-not-leak'));
    delete (config as any).agentPools;delete (config as any).scheduler;

    assert.equal((await request('/api/auth/challenge',{address:signer.address,method:'wallet'})).status,400);
    const challenge=await request('/api/auth/challenge',{address:signer.address,method:'passkey'});
    const verified=await request('/api/auth/verify',{signature:await signer.signMessage({message:challenge.json().message})},challenge.headers['set-cookie'][0].split(';')[0]);
    assert.equal(verified.status,200);assert.match(verified.headers['set-cookie'][0],/HttpOnly.*SameSite=Strict.*Secure/);
    const cookie=verified.headers['set-cookie'][0].split(';')[0];
    assert.deepEqual((await request('/api/learning/comparison',undefined,cookie)).json(),learningReport);
    config.learningReport = null;
    assert.equal((await request('/api/learning/comparison',undefined,cookie)).status,503);
    assert.equal((await request('/healthz')).json().learning_comparison,'starting');
    assert.equal((await request('/account')).status,404);
    config.learningReport = learningReport;
    assert.equal((await request('/api/learning/comparison?command=replay',undefined,cookie)).status,400);
    assert.equal((await request('/api/learning/comparison',{command:'replay'},cookie)).status,405);
    assert.equal((await request('/api/learning/comparison',undefined,cookie,'flurbo.singu.online','https://evil.example')).status,403);
    assert.equal((await request('/api/auth/session',undefined,cookie)).json().session.method,'passkey');
    const tx={type:'legacy' as const,chainId:10143,nonce:0,gas:100000n,gasPrice:1000000000n,to:TESTNET.cash as `0x${string}`,value:0n,data:('0x095ea7b3'+pool.slice(2).padStart(64,'0')+'1'.padStart(64,'0')) as `0x${string}`};
    const send=async(value:typeof tx)=>request('/api/rpc',{method:'eth_sendRawTransaction',params:[await signer.signTransaction(value)]},cookie);
    assert.equal((await send(tx)).status,403);
    const withdrawal={...tx,data:('0xa9059cbb'+'44'.repeat(20).padStart(64,'0')+'1'.padStart(64,'0')) as `0x${string}`};
    assert.equal((await send(withdrawal)).status,403);
    for(const recipient of ['00'.repeat(20),pool.slice(2),TESTNET.cash.slice(2),signer.address.slice(2).toLowerCase()]) {
      assert.equal((await send({...withdrawal,data:('0xa9059cbb'+recipient.padStart(64,'0')+'1'.padStart(64,'0')) as `0x${string}`})).status,403);
    }
    assert.equal((await send({...withdrawal,data:(withdrawal.data.slice(0,74)+'0'.repeat(64)) as `0x${string}`})).status,403);
    assert.equal((await send({...withdrawal,data:('0x23b872dd'+withdrawal.data.slice(10)) as `0x${string}`})).status,403);
    assert.equal((await send({...tx,chainId:143})).status,403);
    assert.equal((await send({...tx,value:1n})).status,403);
    assert.equal((await send({...tx,data:('0x095ea7b3'+'33'.repeat(20).padStart(64,'0')+'1'.padStart(64,'0')) as `0x${string}`})).status,403);
    environment='local_fork'; assert.equal((await send(tx)).status,403);
    const faucet={...tx,to:TESTNET.faucet as `0x${string}`,data:(TESTNET.faucetSelector+signer.address.slice(2).toLowerCase().padStart(64,'0')) as `0x${string}`};
    assert.equal((await send(faucet)).status,403);
    assert.equal((await send({...faucet,value:1n})).status,403);
    assert.equal((await send({...faucet,data:(TESTNET.faucetSelector+'33'.repeat(20).padStart(64,'0')) as `0x${string}`})).status,403);
    assert.equal(broadcasts,0);
    assert.equal((await request('/api/state')).status,503);
    await request('/api/auth/logout',{},cookie); assert.equal((await request('/api/auth/session',undefined,cookie)).json().session,null);
    assert.equal((await request('/api/learning/comparison',undefined,cookie)).status,401);
  } finally { globalThis.fetch=originalFetch;server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));assert.equal(dirname(directory),tmpdir());assert.ok(basename(directory).startsWith('flurbo-server-'));await rm(directory,{recursive:true,force:true}); }
});

test('company hostname serves the app and API while rejecting the hackathon host', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'flurbo-company-host-'));
  await writeFile(join(directory, 'index.html'), '<html>Flurbo company</html>');
  const companyOrigin = 'https://flurbopm.singu.online';
  const server = productionServer({origin: companyOrigin, rpcUrl: TESTNET.rpc, previewAccess: null}, new SessionStore(), directory);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as {port:number}).port;
  const request = (host:string, path:string) => new Promise<{status:number;body:string}>((resolve, reject) => {
    const req = httpRequest({hostname:'127.0.0.1', port, path, headers:{Host:host}}, res => {
      let body='';res.on('data',chunk=>body+=chunk);res.on('end',()=>resolve({status:res.statusCode!,body}));
    });req.on('error',reject);req.end();
  });
  try {
    assert.equal((await request('flurbopm.singu.online', '/')).status, 200);
    assert.equal((await request('flurbopm.singu.online', '/api/network')).status, 200);
    assert.equal((await request('flurbo.singu.online', '/')).status, 421);
    assert.equal((await request('flurbo.singu.online', '/api/network')).status, 421);
  } finally {
    await new Promise<void>(resolve => server.close(()=>resolve()));
    await rm(directory,{recursive:true,force:true});
  }
});

test('flurbo.tech is the primary company origin; the old host redirects except for committed evidence and agent paths', async () => {
  const companyOrigin = 'https://flurbo.tech', legacyOrigin = 'https://flurbopm.singu.online';
  assert.deepEqual(hostedConfig({FLURBO_ORIGIN:companyOrigin,FLURBO_NETWORK:'public_testnet'}).legacyOrigins,[legacyOrigin]);
  assert.equal(hostedConfig({FLURBO_ORIGIN:companyOrigin,FLURBO_NETWORK:'public_testnet'}).evidenceOrigin,legacyOrigin);
  assert.equal(hostedConfig({FLURBO_ORIGIN:companyOrigin,FLURBO_NETWORK:'public_testnet',FLURBO_EVIDENCE_ORIGIN:companyOrigin}).evidenceOrigin,companyOrigin);
  assert.throws(()=>hostedConfig({FLURBO_ORIGIN:companyOrigin,FLURBO_NETWORK:'public_testnet',FLURBO_EVIDENCE_ORIGIN:'https://evil.example'}));
  const legacy = hostedConfig({FLURBO_ORIGIN:legacyOrigin,FLURBO_NETWORK:'public_testnet'});
  assert.deepEqual(legacy.legacyOrigins,[]); assert.equal(legacy.evidenceOrigin,legacyOrigin);

  const directory = await mkdtemp(join(tmpdir(), 'flurbo-tech-host-'));
  await writeFile(join(directory, 'index.html'), '<html>Flurbo company</html>');
  const server = productionServer({origin: companyOrigin, legacyOrigins: [legacyOrigin], relatedOrigins: [companyOrigin],
    rpcUrl: TESTNET.rpc, previewAccess: null}, new SessionStore(), directory);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as {port:number}).port;
  const request = (host:string, path:string, method='GET') => new Promise<{status:number;headers:Record<string,any>;body:string}>((resolve, reject) => {
    const req = httpRequest({hostname:'127.0.0.1', port, path, method, headers:{Host:host}}, res => {
      let body='';res.on('data',chunk=>body+=chunk);res.on('end',()=>resolve({status:res.statusCode!,headers:res.headers,body}));
    });req.on('error',reject);req.end();
  });
  try {
    assert.equal((await request('flurbo.tech', '/')).status, 200);
    assert.equal((await request('flurbo.tech', '/api/network')).status, 200);
    assert.equal((await request('flurbo.singu.online', '/')).status, 421);
    assert.equal((await request('evil.example', '/')).status, 421);

    for (const method of ['GET','POST']) {
      const moved = await request('flurbopm.singu.online', '/markets?tab=open', method);
      assert.equal(moved.status, 308, method);
      assert.equal(moved.headers.location, 'https://flurbo.tech/markets?tab=open');
    }
    assert.equal((await request('flurbopm.singu.online', '//evil.example/x')).headers.location, 'https://flurbo.tech//evil.example/x');
    assert.equal((await request('flurbopm.singu.online', '/api/network')).status, 308);

    const hash = '0x' + 'ab'.repeat(32);
    for (const path of [`/api/pilot/evidence/${hash}`, `/api/oracle/evidence/${hash}`, `/api/settlement/packets/${'cd'.repeat(32)}`, `/api/hybrid/rules/${hash}`, '/hybrid-meta-evidence.json']) {
      const direct = await request('flurbopm.singu.online', path);
      assert.notEqual(direct.status, 308, path); assert.notEqual(direct.status, 421, path); assert.equal(direct.headers.location, undefined, path);
    }
    const agent = await request('flurbopm.singu.online', '/api/agent-runtime/v1/status', 'POST');
    assert.notEqual(agent.status, 308); assert.notEqual(agent.status, 421);
    assert.equal((await request('flurbopm.singu.online', '/api/pilot/evidence/' + hash, 'POST')).status, 308);

    const related = await request('flurbopm.singu.online', '/.well-known/webauthn');
    assert.equal(related.status, 200); assert.deepEqual(JSON.parse(related.body), {origins: [companyOrigin]});
    assert.match(related.headers['content-type'], /^application\/json/); assert.equal(related.headers.location, undefined);

    const health = await request('flurbopm.singu.online', '/healthz');
    assert.equal(health.status, 200);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(()=>resolve()));
    await rm(directory,{recursive:true,force:true});
  }
});

test('settlement workers receive hybrid and conditional pools; directory, agents and notices receive hybrid pools only', async () => {
  const { companyMarkets } = await import('../server/production.mjs');
  const { catalog: fixtureCatalog, hybridRecord } = await import('./hybrid-catalog-fixture.ts');
  const hybridPool = { ...hybridRecord({ commissionBps: 500, pool: '0x' + 'a1'.repeat(20) }), id: 'hybrid-one' };
  const realityPool = { ...fixtureCatalog(['reality', 'mechanical'], {}, { commissionBps: 500 }).pools[0], id: 'cond-one',
    pool: '0x' + 'b2'.repeat(20), conditionalVersion: 1 };
  const files: Record<string, unknown> = {
    'config/oracle-markets.json': { routes: [] },
    'config/hybrid-markets.json': { schema: 'flurbo.hybrid-catalog.v1', pools: [hybridPool] },
    'config/conditional-markets.json': { schema: 'flurbo.conditional-catalog.v1', pricer: '0x' + 'cc'.repeat(20), pools: [realityPool] },
  };
  const seen: Record<string, any> = {};
  const capture = (name: string, value: unknown = { status: () => 'running' }) => (args: any) => { seen[name] = args; return value; };
  const source = { kind: 'source' }, market = { kind: 'market' };
  const factories = {
    oracleCatalog: (value: any) => value, oracleClients: () => [source, market], oracleEvidence: () => ({ kind: 'evidence' }),
    oracleService: () => ({ kind: 'oracle' }), poolRpc: () => 'rpc',
    hybridPoolIndexes: capture('indexes', new Map()), hybridNoticePools: capture('notices', []),
    hybridAgentPools: async (args: any) => { seen.agents = args; return { services: new Map(), pending: () => 0 }; },
    hybridPortfolioService: capture('portfolio'), hybridMarketService: capture('market'),
    conditionalMarketService: capture('conditionals', { status: () => 'unchecked' }),
    proofCaptureRules: (pools: any) => { seen.proofRules = pools; return new Map([['rule', {}]]); },
    proofCaptureService: capture('proofCaptures', { size: 1 }),
    hybridSettlementWorker: capture('settlement'), hybridArbitrationWorker: capture('arbitration'),
    hybridCourtKeeper: capture('court'), hybridOperatorAlerts: capture('alerts'),
    readPoolForAlerts: () => null, walletBalances: (...args: unknown[]) => { seen.balances = args; return []; },
    emailConfig: () => ({ from: 'from@example.org', to: 'to@example.org' }), resendDelivery: () => () => {},
  };
  const config: any = { origin: 'https://flurbo.tech', evidenceOrigin: 'https://flurbopm.singu.online', rpcUrl: TESTNET.rpc };
  await companyMarkets({ config, store: { command: async () => null }, settlementStores: { captureStore: {}, packetStore: {} },
    env: { FLURBO_HYBRID_SETTLEMENT_ENABLED: 'true', FLURBO_HYBRID_ARBITRATION_ENABLED: 'true', FLURBO_HYBRID_ALERTS_ENABLED: 'true',
      FLURBO_PROOF_SUBMIT_TOKEN: 'token' }, readConfig: async (name: string) => structuredClone(files[name]), factories });
  const ids = (pools: any[]) => pools.map(p => p.id);
  assert.deepEqual(ids(seen.indexes.pools), ['hybrid-one']);
  assert.deepEqual(ids(seen.notices.pools), ['hybrid-one']);
  assert.deepEqual(ids(seen.agents.catalog.pools), ['hybrid-one']);
  assert.deepEqual(ids(seen.portfolio.catalog.pools), ['hybrid-one']);
  assert.deepEqual(ids(seen.market.catalog.pools), ['hybrid-one']);
  assert.deepEqual(ids(seen.conditionals.catalog.pools), ['cond-one']);
  assert.deepEqual(ids(seen.proofRules), ['hybrid-one', 'cond-one']);
  assert.deepEqual(ids(seen.settlement.pools), ['hybrid-one', 'cond-one']);
  assert.deepEqual(seen.arbitration.routes.map((r: any) => r.id), ['hybrid-one-0', 'hybrid-one-1', 'cond-one-1']);
  assert.deepEqual(ids(seen.court.pools), ['cond-one']);
  assert.deepEqual(ids(seen.alerts.pools), ['hybrid-one', 'cond-one']);
  seen.alerts.balances();
  assert.equal(seen.balances[0], source);
  assert.deepEqual(ids(seen.balances[1]), ['hybrid-one', 'cond-one']);
  assert.equal(config.conditionals.status(), 'unchecked');

  delete files['config/conditional-markets.json'];
  files['config/conditional-markets.json'] = { schema: 'flurbo.conditional-catalog.v1', pricer: null, pools: [] };
  const plain: any = { origin: 'https://flurbo.tech', evidenceOrigin: 'https://flurbopm.singu.online', rpcUrl: TESTNET.rpc };
  await companyMarkets({ config: plain, store: { command: async () => null }, settlementStores: { captureStore: {}, packetStore: {} },
    env: { FLURBO_HYBRID_SETTLEMENT_ENABLED: 'true' }, readConfig: async (name: string) => structuredClone(files[name]), factories });
  assert.equal(plain.conditionals, undefined);
  assert.deepEqual(ids(seen.settlement.pools), ['hybrid-one']);
});

test('healthz reports conditionals', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'flurbo-conditional-health-'));
  await writeFile(join(directory, 'index.html'), '<html>Flurbo</html>');
  const config: any = { origin: 'https://flurbo.tech', rpcUrl: TESTNET.rpc, previewAccess: null };
  const server = productionServer(config, new SessionStore(), directory);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as {port:number}).port;
  const health = () => new Promise<any>((resolve, reject) => {
    const req = httpRequest({ hostname: '127.0.0.1', port, path: '/healthz', headers: { Host: 'flurbo.tech' } }, res => {
      let body = ''; res.on('data', chunk => body += chunk); res.on('end', () => resolve(JSON.parse(body)));
    }); req.on('error', reject); req.end();
  });
  try {
    assert.equal((await health()).conditionals, 'disabled');
    config.conditionals = { status: () => 'available' };
    assert.equal((await health()).conditionals, 'available');
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

test('conditional pages serve the app shell; other conditional paths get the shell with 404', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'flurbo-conditional-pages-'));
  await writeFile(join(directory, 'index.html'), '<html>Flurbo</html>');
  const server = productionServer({ origin: 'https://flurbo.tech', rpcUrl: TESTNET.rpc, previewAccess: null }, new SessionStore(), directory);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as {port:number}).port;
  const get = (path: string) => new Promise<{ status: number; body: string; type: string }>((resolve, reject) => {
    const req = httpRequest({ hostname: '127.0.0.1', port, path, headers: { Host: 'flurbo.tech' } }, res => {
      let body = ''; res.on('data', chunk => body += chunk); res.on('end', () => resolve({ status: res.statusCode!, body, type: String(res.headers['content-type']) }));
    }); req.on('error', reject); req.end();
  });
  try {
    for (const path of ['/conditionals', `/conditionals/0x${'ab'.repeat(20)}`, `/conditionals/0x${'AB'.repeat(20)}`]) {
      const page = await get(path);
      assert.equal(page.status, 200, path); assert.equal(page.body, '<html>Flurbo</html>'); assert.match(page.type, /text\/html/);
    }
    for (const path of ['/conditionals/other', `/conditionals/0x${'ab'.repeat(19)}`, `/conditionals/0x${'ab'.repeat(20)}/1`, '/conditionals/']) {
      const page = await get(path);
      assert.equal(page.status, 404, path); assert.equal(page.body, '<html>Flurbo</html>', path);
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

test('conditionals.flurbo.tech redirects into /conditionals', async () => {
  const companyOrigin = 'https://flurbo.tech', legacyOrigin = 'https://flurbopm.singu.online';
  assert.deepEqual(hostedConfig({FLURBO_ORIGIN:companyOrigin,FLURBO_NETWORK:'public_testnet'}).aliasHosts, {'conditionals.flurbo.tech':'/conditionals'});
  assert.deepEqual(hostedConfig({FLURBO_ORIGIN:legacyOrigin,FLURBO_NETWORK:'public_testnet'}).aliasHosts, {});
  assert.deepEqual(hostedConfig({FLURBO_ORIGIN:'https://flurbo.singu.online',FLURBO_NETWORK:'public_testnet'}).aliasHosts, {});
  const directory = await mkdtemp(join(tmpdir(), 'flurbo-alias-host-'));
  await writeFile(join(directory, 'index.html'), '<html>Flurbo company</html>');
  const config = hostedConfig({FLURBO_ORIGIN:companyOrigin,FLURBO_NETWORK:'public_testnet'});
  const server = productionServer({ ...config, previewAccess: null }, new SessionStore(), directory);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as {port:number}).port;
  const request = (host: string, path: string, method = 'GET') => new Promise<{status:number;headers:Record<string,any>}>((resolve, reject) => {
    const req = httpRequest({hostname:'127.0.0.1', port, path, method, headers:{Host:host}}, res => { res.resume(); res.on('end',()=>resolve({status:res.statusCode!,headers:res.headers})); });
    req.on('error', reject); req.end();
  });
  try {
    const pool = '0x' + 'ab'.repeat(20);
    for (const [path, method, location] of [['/', 'GET', '/conditionals'], [`/${pool}`, 'GET', `/conditionals/${pool}`],
      [`/${pool.toUpperCase().replace('0X', '0x')}`, 'GET', `/conditionals/${pool.toUpperCase().replace('0X', '0x')}`],
      ['/markets?x=1', 'GET', '/conditionals'], ['/api/network', 'POST', '/conditionals'], [`/${pool}?wallet=1`, 'GET', `/conditionals/${pool}`],
      [`/${pool}/extra`, 'GET', '/conditionals'], ['//evil.example/x', 'GET', '/conditionals'], ['/0x1234', 'HEAD', '/conditionals']] as const) {
      const moved = await request('conditionals.flurbo.tech', path, method);
      assert.equal(moved.status, 308, `${method} ${path}`);
      assert.equal(moved.headers.location, `https://flurbo.tech${location}`, `${method} ${path}`);
      assert.equal(moved.headers['cache-control'], 'public, max-age=3600');
    }
    assert.equal((await request('conditionals.flurbo.tech', '/' + 'a'.repeat(5000))).status, 414);
    assert.equal((await request('conditionals.flurbo.tech', '/healthz')).status, 200);
    assert.equal((await request('flurbo.tech', '/')).status, 200);
    assert.equal((await request('flurbopm.singu.online', '/markets')).headers.location, 'https://flurbo.tech/markets');
    assert.equal((await request('other.flurbo.tech', '/')).status, 421);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(()=>resolve()));
    await rm(directory,{recursive:true,force:true});
  }
});
