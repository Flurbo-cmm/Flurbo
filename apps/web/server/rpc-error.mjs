// Names why a chain request failed, as a fixed code. Provider messages can contain the endpoint and its key, so
// their text is only matched here and never returned.
export function rpcReason(error) {
  let seen = '';
  const names = new Set(), statuses = new Set();
  for (let e = error, depth = 0; e && depth < 10; e = e.cause, depth++) {
    names.add(e.name);
    if (e.status !== undefined) statuses.add(Number(e.status));
    seen += ` ${e.message || ''} ${e.details || ''}`;
  }
  if (/block range|limited to a \d+|range.{0,40}(limit|large|exceed)|limit.{0,40}range|too many (results|logs)|response size/i.test(seen)) return 'RPC_LOG_RANGE';
  if (statuses.has(429) || /rate.?limit|too many requests|capacity limit|quota/i.test(seen)) return 'RPC_RATE_LIMIT';
  if ([401, 402, 403].some(status => statuses.has(status))) return 'RPC_REFUSED';
  if (names.has('TimeoutError')) return 'RPC_TIMEOUT';
  if (names.has('ContractFunctionRevertedError') || names.has('ExecutionRevertedError')) return 'CONTRACT_REVERTED';
  if (names.has('HttpRequestError')) return 'RPC_UNREACHABLE';
  return null;
}

export function withReason(message, error) {
  const reason = rpcReason(error);
  return reason ? `${message} (${reason})` : message;
}
