// A pool's event history stops changing in ways its readers use once trading has closed: trades end at close,
// and later redemptions are tracked by the payout index with cheap reads. So once the stored index holds the
// settlement event (the resolver's Delivered or the pool's Resolved), or has been scanned past the close time,
// it is read from storage once and never scanned again. Before close the pool is scanned as usual.
export const settledHistory = index => Array.isArray(index?.logs)
  && index.logs.some(log => log?.name === 'Delivered' || log?.name === 'Resolved');
const parseIndex = raw => { try { return raw ? JSON.parse(raw) : null; } catch { return null; } };

export function freezableHistory({ pool, closesAt, command, now = () => Math.floor(Date.now() / 1000), blockTime, open }) {
  const key = `flurbo:pilot:index:v1:${String(pool).toLowerCase()}`;
  let frozen = null;
  const freeze = index => frozen = { ...index, target: index.through, complete: true };
  const finished = async index => {
    if (!index) return false;
    if (settledHistory(index)) return true;
    return Number.isSafeInteger(index.through) && Number(await blockTime(index.through)) >= closesAt;
  };
  return {
    async refresh() {
      if (frozen) return frozen;
      if (now() < closesAt) return (await open()).refresh();
      const stored = parseIndex(await command('GET', key));
      if (await finished(stored)) return freeze(stored);
      const result = await (await open()).refresh();
      if (await finished(result)) freeze(result);
      return result;
    },
  };
}
