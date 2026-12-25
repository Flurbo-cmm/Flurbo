const STALE_SECONDS = 900, LASTING_SECONDS = 1800;
const seconds = iso => iso ? Math.floor(Date.parse(iso) / 1000) : null;

// What an outside monitor should be told. The operator emails run inside the same process as the workers, so they
// cannot report a stopped host; /healthz/workers turns this result into an HTTP status that a monitor can watch.
export function workerHealth(workers, { now = Math.floor(Date.now() / 1000), startedAt = now } = {}) {
  const problems = [];
  for (const [name, status] of Object.entries(workers)) {
    if (!status || typeof status !== 'object' || !status.enabled) continue;
    if (now - (seconds(status.lastFinishedAt) ?? startedAt) > STALE_SECONDS) problems.push(`${name} has not finished a cycle in 15 minutes`);
    for (const [pool, failures] of Object.entries(status.events ?? {}))
      for (const [slot, { stage, code, since }] of Object.entries(failures))
        if (now - seconds(since) > LASTING_SECONDS)
          problems.push(`${pool}${slot === 'pool' ? '' : ` event ${slot}`} ${stage} ${code} since ${since}`);
    for (const [event, { state, opensAt }] of Object.entries(status.captures ?? {}))
      if (state !== 'captured' && now - opensAt > LASTING_SECONDS)
        problems.push(`${event} has no stored source reading (${state})`);
  }
  return { ok: problems.length === 0, problems };
}
