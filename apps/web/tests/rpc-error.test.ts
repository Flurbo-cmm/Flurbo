import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rpcReason, withReason } from '../server/rpc-error.mjs';

const wrapped = (inner: object) => Object.assign(Error('request to https://secret.example/key failed'), { cause: Object.assign(Error('inner'), inner) });

test('RPC failures map to fixed codes and never carry the endpoint', () => {
  assert.equal(rpcReason(wrapped({ name: 'HttpRequestError', status: 429 })), 'RPC_RATE_LIMIT');
  assert.equal(rpcReason(wrapped({ name: 'HttpRequestError', status: 403 })), 'RPC_REFUSED');
  assert.equal(rpcReason(wrapped({ name: 'TimeoutError' })), 'RPC_TIMEOUT');
  assert.equal(rpcReason(wrapped({ details: 'eth_getLogs is limited to a 5 range' })), 'RPC_LOG_RANGE');
  assert.equal(rpcReason(wrapped({ details: 'You can make eth_getLogs requests with up to a 10 block range' })), 'RPC_LOG_RANGE');
  assert.equal(rpcReason(wrapped({ details: 'Monthly capacity limit exceeded' })), 'RPC_RATE_LIMIT');
  assert.equal(rpcReason(wrapped({ name: 'HttpRequestError' })), 'RPC_UNREACHABLE');
  assert.equal(rpcReason(wrapped({ name: 'ContractFunctionRevertedError' })), 'CONTRACT_REVERTED');
  assert.equal(rpcReason(Error('anything')), null);
  assert.equal(withReason('Failed', wrapped({ name: 'TimeoutError' })), 'Failed (RPC_TIMEOUT)');
  assert.equal(withReason('Failed', Error('x')), 'Failed');
});
