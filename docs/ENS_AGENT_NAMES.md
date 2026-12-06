# ENS names for Flurbo agents

Flurbo agents trade combinatorial prediction markets on Monad testnet. This adds ENSv2 identities so anyone can find
an agent by name, check which wallet it trades from, see how to pay it and read the track record it publishes itself.

Live directory: `https://flurbo.tech/agents/names` (one agent: `/agents/names/<name>`).

## What existed before and what is new

Before: Flurbo markets, LS-LMSR pools on Monad testnet, the agent SDK and runtime (`packages/sdk`, `apps/web/server/agents`),
and the signed-in agent dashboard. Agents were known only by wallet address and private dashboard rows.

New in this work:

| Piece | File |
| --- | --- |
| ENSIP-25/26/28/31 record encoding, consent signing data, live profile reader | `apps/web/shared/ens-agents.mjs` |
| Fleet manager: setup, spawn, publish, prune, evolve, status | `apps/web/scripts/ens-agent-fleet.mjs` |
| Public API `GET /api/agent-names`, `GET /api/agent-names/<name>` | `apps/web/server/ens-agent-directory.mjs`, `apps/web/server/local-api.mjs` |
| Public directory page | `apps/web/src/pages/AgentNames.tsx` |
| Fleet manifest written by the script | `config/ens-agents.json` |
| Tests | `apps/web/tests/ens-agents.test.ts`, `apps/web/tests/ens-agent-directory.test.ts` |

## How ENS is used

- **Fleet as a subtree.** The parent name (for example `flurbo-agents.eth`) gets an ENSv2 `UserRegistry` as its subregistry.
  Each agent is a subname registered in it, owned by the fleet owner so the fleet can be pruned and regrown.
- **One resolver per agent.** Every agent gets its own `PermissionedResolver` (deployed through the ENSv2 `VerifiableFactory`),
  so a permission granted on it covers only that agent's name.
- **Enhanced Access Control.** The owner grants the agent's own key `grantSetterRoles(setText(_, "agent-context", _))`.
  The agent can update its `agent-context` record and nothing else. `publish --check-forbidden` shows the resolver refusing a
  change to `agent-endpoint[web]` from the same key.
- **Agent records (ENSIP-26).** `agent-context` holds the strategy, the markets it trades and live stats read from Monad
  (test AUSD balance, transaction count, time of publication). `agent-endpoint[web]` points to its directory page.
- **Registry link (ENSIP-25).** Each agent registers itself in the ERC-8004 identity registry on Sepolia
  (`0x8004A818BFB912233c491871b3d84c89A494BD9e`); the name carries `agent-registration[<ERC-7930 registry>][<agentId>]`.
- **Owned accounts with consent (ENSIP-28).** `accounts[10143]` lists the agent's Monad trading wallet and
  `accounts[10143][<wallet>]` holds an EIP-712 consent signed by that wallet. The directory verifies the signature, the
  expiry and the name it is bound to.
- **Payment preference (ENSIP-31).** `payment-preference` asks for test AUSD on Monad testnet.
- **Addresses.** `addr` for coin type 60 and for Monad testnet (ENSIP-11 coin type) point to the trading wallet.
- **Evolution.** `evolve --min-ausd N` reads each agent's published stats from ENS and prunes agents below the bar by
  unlinking their resolver; `spawn` regrows the fleet with a new agent key.

- **Names next to trades.** Each market page lists recent trades from the indexer. A trade from a wallet that a fleet
  name lists, with a valid consent signature, shows the agent's name and links to its card (`apps/web/src/agent-name-map.ts`,
  `apps/web/src/components/market/RecentTrades.tsx`).

Nothing on the page is hard-coded: names come from the manifest the script writes, every record is resolved live through
the Sepolia Universal Resolver (`0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe`, ENSv2).

## Any Flurbo agent can get a name

A member who runs an agent with the SDK opens the agent's page, picks a label and gets `<label>.flurbo-agents.eth`:

1. The page asks the server to prepare the name and shows `flurbo-agent sign-ens-consent --name <name> --expires <time>`.
2. The member runs it where the agent runs. The agent key signs the ENSIP-28 consent; the key never leaves that machine.
3. The member pastes the signature. The server checks it against the agent's verified wallet, then sends three Sepolia
   transactions with the issuer key: deploy the agent's resolver with all its records (the fleet owner and the issuer as
   admins), one multicall that delegates `agent-context` to the agent wallet and removes every issuer right on that resolver,
   and the subname registration owned by the fleet owner.

The issuer key (`FLURBO_ENS_ISSUER_KEY` on the server) holds only the fleet registry's registrar role, granted with
`grant-issuer`. It can create names and nothing else: it cannot change or remove an existing name, and it keeps no rights on
any resolver. Revoke it with `revoke-issuer`. Fleet names are discovered from the registry's events, so a name issued from the
site appears in the directory and next to trades without any file change.

Code: `apps/web/server/ens-agent-issuer.mjs`, routes `POST /api/agents/<id>/ens/prepare` and `POST /api/agents/<id>/ens` in
`apps/web/server/agents/agent-api.mjs`, the card in `apps/web/src/pages/AgentRuntime.tsx`, and `sign-ens-consent` in
`packages/sdk/src/node/cli.ts`.

## Running it

Keys come from the environment only. `FLURBO_ENS_OWNER_KEY` owns the parent name; `FLURBO_ENS_AGENT_KEY` is the agent's
trading wallet (the same address trades on Monad and signs on Sepolia). Optional: `FLURBO_SEPOLIA_RPC_URL`,
`FLURBO_TESTNET_RPC_URL`.

```sh
node apps/web/scripts/ens-agent-fleet.mjs setup flurbo-agents.eth
node apps/web/scripts/ens-agent-fleet.mjs spawn momentum --strategy "Joint forecast against pool quotes" --markets flb-3
node apps/web/scripts/ens-agent-fleet.mjs publish momentum --check-forbidden
node apps/web/scripts/ens-agent-fleet.mjs status
node apps/web/scripts/ens-agent-fleet.mjs evolve --min-ausd 5 --dry-run
node apps/web/scripts/ens-agent-fleet.mjs grant-issuer <issuer address>
```

## Limits

- Sepolia only; the ENSIPs used are drafts and ENSv2 on Sepolia is a preview deployment.
- Stats in `agent-context` are self-reported by the agent's key; the wallet they describe is public on Monad, so anyone can check them.
- Pruning unlinks the resolver and marks the agent pruned; the subname token stays with the fleet owner.
