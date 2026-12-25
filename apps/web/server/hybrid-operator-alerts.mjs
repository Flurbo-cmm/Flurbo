import { createHash } from 'node:crypto';
import { castVoteCommand, hybridRealitySnapshot } from './hybrid-reality.mjs';
import { readHybridSnapshot } from './hybrid-settlement-worker.mjs';

const PREFIX = 'flurbo:hybrid-alert:v1:';
const TTL = 90 * 86_400, ERROR_WINDOW = 6 * 3600, CAPTURE_GRACE = 1800, DAY = 86_400;
const LOW = { answerer: 2n * 10n ** 15n, keeper: 3n * 10n ** 16n, relay: 3n * 10n ** 17n, proposer: 10n ** 17n };
const CHAIN = { answerer: 'Sepolia', keeper: 'Sepolia', relay: 'Monad', proposer: 'Monad' };
const UNIT = { Sepolia: 'Sepolia ETH', Monad: 'MON' };
const DELIVERY_WEI = 13n * 10n ** 15n;
const label = ['Waiting', 'No', 'Yes', 'Void'];
const utc = seconds => new Date(seconds * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
const eth = wei => (Number(wei) / 1e18).toFixed(4);

export async function readPoolForAlerts(record, market, source, juror = null) {
  const snapshot = await readHybridSnapshot(record, market);
  const events = await Promise.all(record.prepared.draft.events.map(async (item, index) => ({
    phase: Number(snapshot.states[index].phase), result: Number(snapshot.states[index].result),
    reality: item.route === 'reality' ? await hybridRealitySnapshot(source, item, null, { juror }) : null })));
  return { delivered: snapshot.delivered, resolved: snapshot.resolved, events };
}

function voteInstruction(r) {
  const seats = r.court.jurorPendingVoteIds;
  if (Array.isArray(seats) && seats.length)
    return `Cast it now with choice 2 (Yes), 1 (No) or 0 (Void):\n${castVoteCommand(r.court.court, r.disputeId, seats)}`;
  if (Array.isArray(seats))
    return `The configured juror holds no unvoted seat in this round. Check the draw with node apps/web/scripts/inspect-kleros-dispute.mjs ${r.questionId} <juror address> before the keeper passes the vote period.`;
  return `Find your vote IDs: node apps/web/scripts/inspect-kleros-dispute.mjs ${r.questionId} <juror address>\nThen run the printed castVoteCommand with choice 2 (Yes), 1 (No) or 0 (Void).`;
}

const humanWaiting = (item, r) => !item.rule && BigInt(r.bondWei || 0) === 0n && !r.finalized && !r.pendingArbitration
  && r.sourceNow >= r.opensAt;

export function humanQuestionsWaiting(record, state) {
  const events = record.prepared.draft.events;
  return state.events.flatMap((event, index) => event.reality && humanWaiting(events[index], event.reality) ? [index] : []);
}

export function hybridAlertsFor(record, state, origin) {
  const pool = record.pool.toLowerCase(), draft = record.prepared.draft, alerts = [];
  const add = (id, subject, text, action = false) => alerts.push({ id, subject, text, action });
  state.events.forEach((event, index) => {
    const item = draft.events[index], url = `${origin}/markets/hybrid/${record.pool}/${index}`;
    const head = `Question ${index + 1} of ${draft.title}:\n"${item.question}"\n`;
    const r = event.reality;
    if (r) {
      if (humanWaiting(item, r))
        add(`human:${pool}:${index}`, `Answer needed: question ${index + 1} of ${draft.title}`,
          `${head}This question has no automatic reader. Its answer window opened at ${utc(r.opensAt)}. Post the first answer from the Timeline tab with a bond of at least ${eth(item.source.minBond)} Sepolia ETH. If nobody answers by ${utc(item.observationEndsAt + draft.reportPeriod)}, it settles Void, and payouts for the whole pool wait until then.
${url}`, true);
      if (BigInt(r.bondWei || 0) > 0n)
        add(`answered:${pool}:${index}`, `Reality answer posted: ${r.answerLabel || 'unknown'}`,
          `${head}Answer posted on Reality.eth: ${r.answerLabel || 'unknown'}. It can be challenged until ${utc(r.finalizesAt)}.\n${url}`);
      if (r.disputeStatus >= 1)
        add(`arbitration:${pool}:${index}:${r.disputeId}`, `Kleros arbitration requested (case #${r.disputeId})`,
          `${head}Kleros arbitration was requested. Case #${r.disputeId}.\n${url}`);
      if (r.court && r.court.period === 2 && !r.court.ruled)
        add(`vote:${pool}:${index}:${r.disputeId}:${r.court.rounds}`, `Cast the juror vote for case #${r.disputeId}`,
          `${head}The Kleros case #${r.disputeId} is in the vote period (${r.court.votesCast} of ${r.court.votesNeeded} votes cast). The juror vote is the one manual step.\n${voteInstruction(r)}\n${url}`, true);
      if (r.disputeStatus >= 2)
        add(`ruled:${pool}:${index}:${r.disputeId}`, `Kleros ruled on case #${r.disputeId}`,
          `${head}The court has ruled. The keeper reports it to Reality.eth next.\n${url}`);
      if (r.finalized)
        add(`realityFinal:${pool}:${index}`, `Reality finalized: ${r.answerLabel || 'unknown'}`,
          `${head}Reality.eth finalized the answer: ${r.answerLabel || 'unknown'}. The relay reports it to Monad next.\n${url}`);
      if (event.phase === 3)
        add(`reported:${pool}:${index}`, `Reported to Monad: ${label[event.result] || 'unknown'}`,
          `${head}The result was reported to the Monad resolver: ${label[event.result] || 'unknown'}.\n${url}`);
    } else {
      if (event.phase >= 1)
        add(`proposed:${pool}:${index}`, 'Answer proposed', `${head}A bonded answer was proposed.\n${url}`);
      if (event.phase === 2)
        add(`challenged:${pool}:${index}`, 'Answer challenged', `${head}The proposed answer was challenged and a Kleros case was requested.\n${url}`);
      if (event.phase === 3)
        add(`finalized:${pool}:${index}`, `Result final: ${label[event.result] || 'unknown'}`,
          `${head}The result is final: ${label[event.result] || 'unknown'}.\n${url}`);
    }
  });
  if (state.delivered)
    add(`delivered:${pool}`, 'Pool delivered', `${draft.title} was delivered to the pool. Holders can redeem on the market page.\n${origin}/markets/hybrid/${record.pool}/0`);
  return alerts;
}

export async function walletBalances(source, pools, market = null) {
  const record = pools.find(pool => pool.keeper || pool.answerer) || {}, prepared = pools[0]?.prepared || {};
  const read = async (client, address) => client && address
    ? { address, wei: BigInt(await client.getBalance({ address })) } : null;
  return { keeper: await read(source, record.keeper), answerer: await read(source, record.answerer),
    relay: await read(market, prepared.relay), proposer: await read(market, prepared.proposer) };
}

function balanceText(name, address, wei) {
  if (name === 'relay')
    return `The relay wallet ${address} holds ${eth(wei)} MON on Monad testnet, below ${eth(LOW.relay)}. Monad charges the full gas limit, so one reportReality costs about 0.013 MON and this balance covers about ${wei / DELIVERY_WEI} deliveries. Fund it so final answers keep reaching the pools.`;
  if (name === 'proposer')
    return `The proposer wallet ${address} holds ${eth(wei)} MON on Monad testnet, below ${eth(LOW.proposer)}. Fund it so mechanical answers can be proposed.`;
  return `The ${name} wallet ${address} holds ${eth(wei)} ${UNIT[CHAIN[name]]}, below ${eth(LOW[name])}. Fund it so answers and court steps keep running.`;
}

export function hybridOperatorAlerts({ pools, readPool, command, deliver, from, to, origin, workers = () => ({}),
  balances = async () => ({}), now = () => Math.floor(Date.now() / 1000), intervalMs = 300_000 }) {
  if (!Array.isArray(pools) || !pools.length || typeof readPool !== 'function' || typeof command !== 'function'
    || typeof deliver !== 'function' || !Array.isArray(to) || !to.length || !from || !origin?.startsWith('https://'))
    throw Error('Hybrid alert configuration incomplete');
  let timer = null, running = false, cycles = 0, lastResult = null, lastError = null, lastFinishedAt = null, sentTotal = 0;
  const waiting = new Map();
  const sentKey = id => `${PREFIX}sent:${id}`;
  // Remembers this process's emails, so an outage of the shared store neither silences nor repeats an alert.
  const sentHere = new Set();
  let storageDown = false;
  async function isUnsent(alert) {
    if (sentHere.has(alert.id)) return false;
    try { return await command('GET', sentKey(alert.id)) === null; }
    catch { storageDown = true; return alert.operational; }
  }
  // A delivered pool cannot raise a new alert once its own are recorded, and none can fire before a question opens.
  const finished = new Set();
  const opensAt = record => Math.min(...record.prepared.draft.events.map(event => event.observationEndsAt)) - 300;

  async function operational(t) {
    const alerts = [];
    for (const [name, status] of Object.entries(workers() || {})) {
      const message = status && typeof status === 'object' ? status.lastError : null;
      if (typeof message !== 'string' || !message) continue;
      const digest = createHash('sha256').update(message).digest('hex').slice(0, 10);
      alerts.push({ id: `error:${name}:${digest}:${Math.floor(t / ERROR_WINDOW)}`, subject: `Worker error: ${name}`,
        text: `${name} reported an error:\n${message}\nCheck ${origin}/healthz.`, action: true });
    }
    for (const [id, { state, opensAt, closesAt }] of Object.entries(workers()?.hybrid_settlement?.captures ?? {})) {
      if (state === 'captured' || t < opensAt + CAPTURE_GRACE || t > closesAt) continue;
      alerts.push({ id: `capture:${id}:${opensAt}`, subject: `No source reading for ${id}`,
        text: `${id} has no stored source reading (${state}). Its window opened at ${utc(opensAt)} and closes at ${utc(closesAt)}. Without a stored reading by then the question settles Void.`, action: true });
    }
    const wallets = await balances().catch(() => ({}));
    for (const [name, wallet] of Object.entries(wallets || {})) {
      if (!wallet || typeof wallet.wei !== 'bigint' || !LOW[name] || wallet.wei >= LOW[name]) continue;
      alerts.push({ id: `lowbalance:${name}:${Math.floor(t / DAY)}`, subject: `Low ${CHAIN[name]} balance: ${name}`,
        text: balanceText(name, wallet.address, wallet.wei), action: true });
    }
    return alerts.map(alert => ({ ...alert, operational: true }));
  }

  async function tick() {
    if (running) return 'running';
    running = true; cycles++; storageDown = false;
    try {
      const t = now(), fresh = [], delivered = [];
      let baselined = 0, readFailed = false;
      const readAlerts = async record => {
        const state = await readPool(record);
        waiting.set(record.id, humanQuestionsWaiting(record, state));
        const alerts = hybridAlertsFor(record, state, origin);
        const baseline = `${PREFIX}baseline:${record.pool.toLowerCase()}`;
        if (await command('GET', baseline) === null) {
          for (const alert of alerts) await command('SET', sentKey(alert.id), String(t), 'NX', 'EX', TTL);
          await command('SET', baseline, String(t), 'NX');
          baselined++;
          if (state.delivered) finished.add(record.id);
          return;
        }
        fresh.push(...alerts);
        if (state.delivered) delivered.push(record.id);
      };
      for (const record of pools) {
        if (finished.has(record.id) || t < opensAt(record)) continue;
        try { await readAlerts(record); } catch { readFailed = true; }
      }
      const readError = readFailed ? 'Hybrid alert read failed' : null;
      fresh.push(...await operational(t));
      const unsent = [];
      for (const alert of fresh) if (await isUnsent(alert)) unsent.push(alert);
      if (storageDown) delivered.length = 0;
      if (!unsent.length) {
        for (const id of delivered) finished.add(id);
        lastError = readError;
        return lastResult = baselined ? `baseline ${baselined} pool${baselined === 1 ? '' : 's'}` : 'idle';
      }
      const action = unsent.some(alert => alert.action);
      const subject = `${action ? 'ACTION: ' : ''}Flurbo hybrid: ${unsent.length === 1 ? unsent[0].subject : `${unsent.length} updates`}`;
      const text = [...unsent.map(alert => alert.text), `Health: ${origin}/healthz`].join('\n\n');
      const key = 'flurbo-hybrid-alert-' + createHash('sha256').update(unsent.map(a => a.id).sort().join('|')).digest('hex').slice(0, 40);
      try { await deliver({ key, body: { from, to, subject, text } }); }
      catch { lastError = 'Hybrid alert email not acknowledged; retained'; return lastResult = 'send failed; retained'; }
      for (const alert of unsent) {
        sentHere.add(alert.id);
        await command('SET', sentKey(alert.id), String(t), 'NX', 'EX', TTL).catch(() => {});
      }
      for (const id of delivered) finished.add(id);
      sentTotal++; lastError = readError;
      return lastResult = 'sent 1';
    } catch {
      lastError = 'Hybrid alert read failed';
      return lastResult = 'failed';
    } finally { running = false; lastFinishedAt = new Date().toISOString(); }
  }

  return { tick,
    start() { if (!timer) { timer = setInterval(() => { void tick(); }, intervalMs); timer.unref(); void tick(); } },
    stop() { if (timer) clearInterval(timer); timer = null; },
    status() { return { enabled: Boolean(timer), running, cycles, pools: pools.length, emails: sentTotal,
      lastResult, lastError, lastFinishedAt,
      waitingForHumanAnswer: Object.fromEntries([...waiting].filter(([, list]) => list.length)) }; },
  };
}
