import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifyTypedData } from 'viem';
import { namehash } from 'viem/ens';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { main } from '../src/node/cli.ts';

const NS = 'practice-' + '22'.repeat(20);

test('sign-ens-consent signs the ENSIP-28 consent for the agent wallet and nothing else', async () => {
  const key = generatePrivateKey(), address = privateKeyToAccount(key).address, dir = mkdtempSync(join(tmpdir(), 'flurbo-ens-'));
  const out: string[] = [], err: string[] = [], io = { out: (s: string) => out.push(s), err: (s: string) => err.push(s) }, config = join(dir, 'flurbo-agent.json');
  try {
    assert.equal(await main(['init', '--config', config, '--markets', NS], io), 0);
    process.env.FLURBO_AGENT_PRIVATE_KEY = key;
    out.length = 0;
    const expires = Math.floor(Date.now() / 1000) + 86400 * 30;
    assert.equal(await main(['sign-ens-consent', '--name', 'alpha.flurbo-agents.eth', '--expires', String(expires), '--config', config], io), 0);
    const signature = out.at(-1) as `0x${string}`;
    assert.ok(await verifyTypedData({ address, signature, domain: { name: 'ENS Name Owned Accounts', version: '1', chainId: 11155111 },
      types: { Consent: [{ name: 'node', type: 'bytes32' }, { name: 'accountChainId', type: 'uint256' }, { name: 'account', type: 'address' }, { name: 'expiresAt', type: 'uint256' }] },
      primaryType: 'Consent', message: { node: namehash('alpha.flurbo-agents.eth'), accountChainId: 10143n, account: address, expiresAt: BigInt(expires) } }));
    for (const bad of [['--name', 'Alpha.eth', '--expires', String(expires)], ['--name', 'alpha.flurbo-agents.eth', '--expires', '5'], ['--name', 'alpha.flurbo-agents.eth']])
      assert.equal(await main(['sign-ens-consent', ...bad, '--config', config], io), 1, bad.join(' '));
    assert.ok(!err.join('\n').includes(key.slice(2)));
  } finally { delete process.env.FLURBO_AGENT_PRIVATE_KEY; rmSync(dir, { recursive: true, force: true }); }
});
