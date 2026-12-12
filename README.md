# Pharaday

**Get paid in digital dollars and use them without ever buying gas.** · **Try it: https://pharaday.vercel.app**

People paid in stablecoins (gig work, clients, bounties, prizes) often get stuck: "I have $50 but I
can't send it, I need gas first." In Pharaday, the payer funds one gas pool. A recipient opens an
invite link, gets a key made in their browser (no wallet, no seed phrase), and sends money with
**zero gas**, using Pharos's native sponsored transactions (type `0x53`).

Entry for **Build Gasless on Pharos** (Track 3, gasless app), on Pharos Atlantic testnet (chain 688689).
The money is **tUSD, a test dollar with no value** (testnet only).

## Status (honest, updated as we go)
| Part | State |
|---|---|
| Gate 0: a browser-style key with 1 wei sends a real `0x53` tx, sponsor pays | ✅ [tx](https://atlantic.pharosscan.xyz/tx/0x96c1e94dc1e39f6eda42a300b4c1a90c78150228045ceb34f33d3a80e7365815) · declined case, sender paid: [tx](https://atlantic.pharosscan.xyz/tx/0x216725ae4f211d0c446e2d47d107bbdae1481d5daeda7ab81cc21a97fc959fb1) |
| `Pharaday` contract (app + Cage sponsor) | ✅ deployed, **source verified**: [`0x52B7…D08d`](https://atlantic.pharosscan.xyz/address/0x52B787f35Def4297538e63284Da50Ad93dA6D08d) |
| `TestDollar` (tUSD) | ✅ deployed [`0xFFeb…314B`](https://atlantic.pharosscan.xyz/address/0xFFeb8e73d9E5Fd171EE02f8416F12dF02414314B) · explorer API returns 403 (finding 5), but `npm run reproduce` proves the bytecode matches this repo |
| `@pharaday/sdk` | ✅ in repo, tests green · not on npm yet |
| Contract tests | ✅ 36 pass (incl. fuzz, 512 runs each, and a local 500-bot storm), on every push via CI |
| Check it yourself, no keys | ✅ `npm run reproduce`: 23/23 checks against Atlantic, incl. byte-for-byte code match · [SUBMISSION_PROOF.md](SUBMISSION_PROOF.md) · [FEE-ATTRIBUTION.md](FEE-ATTRIBUTION.md) (users paid 0 PROS) |
| Sponsorship of our app on-chain | ✅ passed Pharos code review (12 Dec) · Track 1 chosen: vault max gas price set to 10 gwei ([tx](https://atlantic.pharosscan.xyz/tx/0x646e41fbc0179bfbb3660c261665aa60eda33f0c9c5ca2d53c4627719607e5e6)) · ⏳ 205 PROS lock by Pharos pending. Once funded, the app uses Pharaday's own vault first (`ownVaultReady`), then Pharos sponsors |
| Hosted web app | ✅ **https://pharaday.vercel.app**: open a space, invite links, PIN wallet, gasless join / payday / send (tested end to end on Atlantic) |
| Payer dashboard + feedback | ✅ `#/people/<space>`: each person, what you paid them, their sends, free sends left, gas covered for them. `#/feedback`: notes signed by the account and sent gasless to [Feedback](https://atlantic.pharosscan.xyz/address/0x2d4e1Efe38F0e0DE3977a745603051ba5d765589), which stamps member/payer/visitor so roles can't be faked |
| Accounts without a wallet app | ✅ key made in the browser, locked by a PIN · **backup code** (copy/paste, opens only with the PIN) and Restore on any device · optional "show private key" (e.g. for MetaMask) |
| Payer controls | ✅ one named invite link per person with copied / used status, cancel a link, nicknames (private, kept in the backup), **remove a member** to stop paying their gas, payday "same amount for everyone" |
| Real outside users | ⏳ inviting now (counted publicly, team excluded) |
| A/B/C boundaries vs ChallengeSponsor, B control tx | ⏳ waiting for our account pack |

## How it works
**Payer (space admin):** opens a space, sends one-time invite links, pays people on payday.
**Recipient:** opens the link, sets a PIN (the browser makes and stores a key), joins, sees a charge
meter ("18 of 20 free sends left") and sends tUSD. Payday recharges everyone's free sends.

**One contract, two roles** ([`contracts/src/Pharaday.sol`](contracts/src/Pharaday.sol)):
1. **The app:** `join(inviteSig)`, `send(to, amount)`, `payday(...)`, spaces, seats, invites.
2. **The Cage:** its own `willPay`, so the same contract can be the `0x53` payer for calls to itself
   once it has a funded vault. It refuses **before** the pool pays:

| Rule | Refusal reason |
|---|---|
| `ctx.sender == msg.sender` (nobody can describe someone else) | declined |
| right chain, exactly one call, to this contract, value 0 | `WrongChain`, `NotSingleCall`, `WrongTarget`, `NonZeroValue` |
| only `join` and `send` | `UnknownFunction`, `BadCalldata` |
| gas limit ≤ 200,000, max fee ≤ 10 gwei | `GasLimitTooHigh`, `FeeTooHigh` |
| join: one-time invite, signed **for this exact address**, approved space with a free seat | `InviteInvalid`, `AlreadyMember`, `SpaceNotApproved`, `SpaceFull` |
| send: member, space not paused, sends left, amount cap, own gas budget for the period | `NotMember`, `SpacePaused`, `NoSendsLeft`, `AmountTooHigh`, `GasBudgetUsed` |

`check(ctx)` is a read-only twin that returns the reason, so an app can show *why* before sending.

**Pharos's parallel-execution rules, kept:** `willPay` writes only the member's own slot, never a
shared counter, never reads block time or number, and makes no external calls (only the `ecrecover`
precompile for invites). Worst case per space per period = seats × per-member gas budget, both capped by the owner.

**Two sponsorship paths, both supported:**
- *TargetedSponsor allowlist:* Pharos pays for any caller of our contract. Our limits live in
  `join`/`send`. A refusal there still costs the sponsor a small call, so refused sends **don't
  revert**: they use up one of the member's sends, and failing calls can't be spammed.
- *Our own vault:* `willPay` refuses first; under Pharos's rules a refusal is paid by the sender, not the pool.

## Cage Test (local only; Pharos rules say don't flood the network)
Same pool, same traffic, 500 bot wallets + 20 real members, bots first every round:

| | Member sends served (of 100) | Bot sends paid by the pool |
|---|---|---|
| Rules off (sponsor that approves everything) | **20** | 980 |
| Rules on (Pharaday's `willPay`) | **100** | **0** |

`cd contracts && forge test --match-contract Storm -vv`

## Found on Pharos while building ([PHAROS-FINDINGS.md](PHAROS-FINDINGS.md))
- **FaucetSponsor prices its reserve from `tx.gasprice`, not `ctx.maxFeePerGas`.** So an
  `eth_call` preview (gas price 0) says yes to transactions the chain then declines, with the sender
  paying. Shown with two mined txs and read-only calls. Our SDK previews at the real price. *(candidate new)*
- 1 wei is enough to activate an account for `0x53`.
- The public RPC also has a per-second cap (`-32011`); save the tx hash before waiting.
- Explorer verification API: undocumented, and one contract gets HTTP 403.
- Known before us and cited, not claimed: activation errcode 80004 (gasless-guard); Lanes' findings.

## Run it
```bash
npm ci
npm run test:sdk                          # SDK: signing is byte-identical to the official kit (frozen vectors)
cd contracts && forge test                # 32 contract tests, incl. fuzz and the storm
node scripts/gate0.mjs status             # read-only: Gate 0 accounts on Atlantic
```
Keys are never in this repo. Scripts read them from a folder outside it; `npm run secret-scan`
checks every file before a push.

## Credits
- Pharos starter kit (code-tsao/pharos-sponsored-tx-challenge-starter-kit): the `0x53` encoding
  our SDK matches byte for byte.
- hackid02/pharos-lanes: the explorer verification endpoint.
- Planned helpers/auto-pay build on TriplePlayLabs' session-key pattern.

MIT licence.
