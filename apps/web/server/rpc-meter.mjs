import { AsyncLocalStorage } from 'node:async_hooks';

// Alchemy's published compute-unit price per method, used to estimate what each caller spends.
export const ALCHEMY_CU = Object.freeze({
  eth_chainId: 0, eth_blockNumber: 10, eth_feeHistory: 10, eth_maxPriorityFeePerGas: 10, eth_getTransactionReceipt: 15,
  eth_getBlockByNumber: 16, eth_getBlockByHash: 16, eth_getStorageAt: 17, eth_getTransactionByHash: 17, eth_getBalance: 19,
  eth_getCode: 19, eth_gasPrice: 19, eth_call: 26, eth_getTransactionCount: 26, eth_getLogs: 75, eth_estimateGas: 87,
  eth_sendRawTransaction: 250,
});
const price = method => ALCHEMY_CU[method] ?? ALCHEMY_CU.eth_call;

// Counts JSON-RPC requests per chain, caller and method. The caller is the label of the enclosing run(), which
// timers started inside it inherit. Only hosts of the configured chains are parsed; URLs are never reported.
// A chain given a pace waits before each request so its units per second stay under a provider's throughput cap:
// a bucket holds `burst` units, refills at `unitsPerSecond`, and a request that overdraws it waits off the debt.
export function rpcMeter({ chains = {}, now = Date.now, pace = {}, sleep = ms => new Promise(done => setTimeout(done, ms)) } = {}) {
  const context = new AsyncLocalStorage();
  const hosts = new Map(Object.entries(chains).filter(([, url]) => url).map(([name, url]) => [new URL(url).host, name]));
  const days = new Map(), buckets = new Map();
  function take(chain, cost) {
    const limit = pace[chain];
    if (!limit || cost <= 0) return null;
    const t = now(), bucket = buckets.get(chain) ?? { units: limit.burst, at: t };
    bucket.units = Math.min(limit.burst, bucket.units + (t - bucket.at) / 1000 * limit.unitsPerSecond) - cost;
    bucket.at = t;
    buckets.set(chain, bucket);
    return bucket.units < 0 ? -bucket.units / limit.unitsPerSecond * 1000 : null;
  }
  const dayOf = t => new Date(t).toISOString().slice(0, 10);

  function record(chain, caller, methods) {
    const day = dayOf(now());
    if (!days.has(day)) {
      days.set(day, new Map());
      for (const old of [...days.keys()].sort().slice(0, -2)) days.delete(old);
    }
    const table = days.get(day);
    for (const method of methods) {
      const key = `${chain}\u0000${caller}\u0000${method}`;
      table.set(key, (table.get(key) ?? 0) + 1);
    }
  }

  function methodsOf(body) {
    if (typeof body !== 'string') return ['unknown'];
    try {
      const value = JSON.parse(body), calls = Array.isArray(value) ? value : [value];
      const names = calls.map(call => typeof call?.method === 'string' && /^[a-z]+_[A-Za-z0-9]+$/.test(call.method) ? call.method : 'unknown');
      return names.length ? names : ['unknown'];
    } catch { return ['unknown']; }
  }

  function summary(table) {
    const out = {};
    for (const [key, calls] of table ?? []) {
      const [chain, caller, method] = key.split('\u0000');
      const entry = out[chain] ??= { calls: 0, cu: 0, top: [] };
      const cu = calls * price(method);
      entry.calls += calls; entry.cu += cu; entry.top.push({ caller, method, calls, cu });
    }
    for (const entry of Object.values(out)) entry.top = entry.top.sort((a, b) => b.cu - a.cu || b.calls - a.calls).slice(0, 10);
    return out;
  }

  return {
    run: (label, fn) => context.run(label, fn),
    wrapFetch(base) {
      return async (input, init) => {
        let wait = null;
        try {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url;
          const chain = url ? hosts.get(new URL(url).host) : undefined;
          if (chain) {
            const methods = methodsOf(init?.body);
            record(chain, context.getStore() ?? 'other', methods);
            wait = take(chain, methods.reduce((sum, method) => sum + price(method), 0));
          }
        } catch { /* Metering never blocks a request. */ }
        if (wait) await sleep(wait);
        return base(input, init);
      };
    },
    snapshot() {
      const today = dayOf(now()), yesterday = dayOf(now() - 86_400_000);
      return { day: today, unit: 'estimated Alchemy compute units', chains: summary(days.get(today)),
        yesterday: days.has(yesterday) ? summary(days.get(yesterday)) : null };
    },
    line() {
      const snap = this.snapshot();
      return Object.entries(snap.chains).map(([chain, s]) => `[rpc] ${chain} today ${s.calls} calls, ${s.cu} units; top: `
        + s.top.slice(0, 5).map(t => `${t.caller} ${t.method} ${t.calls} (${t.cu})`).join(', ')).join('\n') || '[rpc] no calls today';
    },
  };
}
