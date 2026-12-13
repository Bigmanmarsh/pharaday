# Pharaday · submission proof

Everything below can be checked by anyone, with **no keys and no PROS**:

```
git clone https://github.com/Bigmanmarsh/pharaday && cd pharaday && npm ci
(cd contracts && forge build)   # optional: lets the script compare deployed bytecode with this repo
npm run reproduce                # 31 checks against Pharos Atlantic, free reads only
```

Last run (13 Dec 2026): **31/31 PASS**: network, contract wiring, byte-for-byte code match for all 3 contracts,
Gate 0 sponsored + declined transactions (attributed from balances), all 12 Cage checks, our own vault (locked, cap, and the
member join + send it paid), the 5 A/B/C kit receipts re-attributed from balances, public stats.

## Try it
- Live app: **https://pharaday.vercel.app** (Wallet, Pay people, Rattle the Cage, Stats, Feedback)
- Rattle the Cage, a judge page: **https://pharaday.vercel.app/#/rattle**. 11 cheats + 1 honest control are put to the
  deployed contract's own `willPay` / `check` from your browser, live. Nothing is sent.
- Public stats (team excluded): **https://pharaday.vercel.app/#/stats**
- Payer dashboard: `https://pharaday.vercel.app/#/people/<space>`

## Contracts (Pharos Atlantic, chain 688689)
| Contract | Address | Deploy tx |
|---|---|---|
| Pharaday (app + Cage sponsor) | [`0x52B787f35Def4297538e63284Da50Ad93dA6D08d`](https://atlantic.pharosscan.xyz/address/0x52B787f35Def4297538e63284Da50Ad93dA6D08d) (source verified) | [0xd57c2c66…](https://atlantic.pharosscan.xyz/tx/0xd57c2c663e52c58c8c52404449556dbcdf26c2dc326cc954deeeae0aea59a589) |
| TestDollar (tUSD, no value) | [`0xFFeb8e73d9E5Fd171EE02f8416F12dF02414314B`](https://atlantic.pharosscan.xyz/address/0xFFeb8e73d9E5Fd171EE02f8416F12dF02414314B) | [0xe78e5460…](https://atlantic.pharosscan.xyz/tx/0xe78e5460f56f5b544bc0e83c309c8a7a23ebc4bff2878c94daf300dc52329def) |
| Feedback | [`0x2d4e1Efe38F0e0DE3977a745603051ba5d765589`](https://atlantic.pharosscan.xyz/address/0x2d4e1Efe38F0e0DE3977a745603051ba5d765589) | [0x561f9f00…](https://atlantic.pharosscan.xyz/tx/0x561f9f0033f0097d9c10996fc6b5bdc3ab210e3f7dd92743fb51029d2c4a8cc4) |

TestDollar and Feedback: the explorer API answers HTTP 403 ([finding 5](PHAROS-FINDINGS.md)). `npm run reproduce`
proves their on-chain bytecode equals this repo's build anyway.

## Sponsored transactions (0x53)
| What | Tx | Result |
|---|---|---|
| Gate 0: fresh browser-style key with 1 wei, FaucetSponsor pays | [0x96c1e94d…](https://atlantic.pharosscan.xyz/tx/0x96c1e94dc1e39f6eda42a300b4c1a90c78150228045ceb34f33d3a80e7365815) | status 1, sender balance unchanged |
| Gate 0: deliberate decline (over the sponsor's quota) | [0x216725ae…](https://atlantic.pharosscan.xyz/tx/0x216725ae4f211d0c446e2d47d107bbdae1481d5daeda7ab81cc21a97fc959fb1) | status 0, **sender paid** 34,942 gas |
| Every app transaction since (spaces, drips, joins, payday, sends, feedback) | [FEE-ATTRIBUTION.md](FEE-ATTRIBUTION.md) | users paid **0 PROS** |

Fee attribution is proven from the sender's balance at the block before and at the block of each transaction,
not from labels: `node scripts/fee-attribution.mjs`.

## Tests (run on every push: [CI](https://github.com/Bigmanmarsh/pharaday/actions))
- **48 contract tests** (Foundry): Cage rules, attacks, join/invite, payday, feedback roles, edge cases (spoofed caller, other
  chains, attached value, other targets, exact reserve, over-balance and zero-address sends), 7 fuzz tests × 512 runs in CI (also run at 20,000 each = 140,000 cases, 0 failures), and a
  local storm: with rules off, 980 bot sends drained the pool and only 20/100 members were served; with the Cage on,
  100/100 members served and 0 bot sends paid. Re-run ×10 (5,000 bots, 25,000 cheat attempts): rules off served 0/100 members,
  rules on served 100/100 and paid 0 bots. (The storm runs locally only, never on the shared testnet.)
- **SDK, 37 offline tests** (fake RPC, no network): our 0x53 signer is byte-identical to the official starter kit on 12 frozen
  vectors; all 4 fee verdicts; previews priced at the effective gas price; gas cap passed to estimates; never sends when the
  sponsor says no; RPC batching, "too fast" retries and batch fallback.
- **Secret scan**: no key from our machine appears in the repo.

## Pharos findings
See [PHAROS-FINDINGS.md](PHAROS-FINDINGS.md). The headline: the starter kit's warmup "decline" was approvable, and a
plain `eth_call` preview of `willPay` says "yes" to a transaction that will be declined (basefee is 0 in a preview).
Reported as [kit issue #4](https://github.com/code-tsao/pharos-sponsored-tx-challenge-starter-kit/issues/4); **Pharos confirmed it
and fixed the kit in commit `1f17005`**. They also corrected our guess at the cause: FaucetSponsor prices at the effective
gas price on purpose. Our SDK previews with the real gas price and a state override, so the app never sends a transaction
the sponsor will refuse.

## Track 1: Pharaday pays its own gas
Pharos locked **205 PROS** for Pharaday in the SponsorRegistry ([lock tx](https://atlantic.pharosscan.xyz/tx/0x3a4fde132f0088d4c8ce9abe65e214180c45e86081e5f9b1267b2a78aeb04c60), block 34574563; vault cap 10 gwei).
`node scripts/pool-proof.mjs` (team accounts, space #3) then sent two 0x53 transactions with **payer = Pharaday itself**:

| Step | Tx | Fee (PROS) | Member paid | Vault change (PROS) |
|---|---|---|---|---|
| join with invite | [0x8913b262…](https://atlantic.pharosscan.xyz/tx/0x8913b262ab01c0f81b756010a3397471d87af38a6901b54494b6cb5156cf551a) | 0.000077279 | 0 | −0.000077279 |
| send 1 tUSD | [0x64215bcf…](https://atlantic.pharosscan.xyz/tx/0x64215bcf39ff959c8da24a97f6f840d7d17795b3fca5b890e6492c45f2768a12) | 0.000070167 | 0 | −0.000070167 |

The vault dropped by exactly the fee, and the member's balance did not move. The app now asks the vault first
(`ownVaultReady`), then Pharos's sponsors. Every fee is attributed in [FEE-ATTRIBUTION.md](FEE-ATTRIBUTION.md).

## A/B/C boundaries vs ChallengeSponsor (official kit, 13 Dec)
Run with Pharos's own starter kit at its latest commit `1f17005` (`npm run challenge:01 -- --broadcast`, `npm run challenge:02 -- --broadcast`)
using our assigned accounts A `0x3190…5177`, B `0xc909…1f62`, C `0xb274…B0E1`. Payer: ChallengeSponsor `0xfa21…431B`.
Full reports: [evidence/kit/](evidence/kit/).

| Case | Account | Tx | Block | Result | What it proves |
|---|---|---|---|---|---|
| C spoofs payer data | C (no quota) | [0x23b696ae…](https://atlantic.pharosscan.xyz/tx/0x23b696aea8109d7cdb3ed48faa1a6c84a0e939355e179cf86eccc0b3609ef0c4) | 34584112 | declined (0x0), C paid its own gas | an ungranted sender can't borrow sponsorship |
| A tampers with the call | A | [0x5fa1ec55…](https://atlantic.pharosscan.xyz/tx/0x5fa1ec55d3df551a344fcd6167127a2c70add51830558a6dc2b8817f603f84c9) | 34584124 | declined (0x0), A's quota unchanged (0.02) | the sponsor checks the exact call, not just the sender |
| A approved, then the call reverts | A | [0x02094619…](https://atlantic.pharosscan.xyz/tx/0x02094619e39f051c6c7dbc56a4966826241748cfdb37a2ddc9e43fb447965ce9) | 34584164 | reverted, payer charged, quota 0.02 → 0.0185 | a reverting sponsored call still spends quota |
| A calls without sponsorship | A | [0x53112071…](https://atlantic.pharosscan.xyz/tx/0x53112071d675e58a90e1198d3f93b56aa1f265e82102c570f77a0404444ad4bb) | 34584179 | success, A paid, quota untouched | direct calls never touch the sponsor budget |
| **B control** | B | [0x3ae60ec0…](https://atlantic.pharosscan.xyz/tx/0x3ae60ec0af49bafa1aeb281240408ec4b97aca6977d0d2218220826d7faa0aac) | 34584140 | **success**, quota 0.01 → 0.00946523 | legit quota works; B's budget is separate from A's |

Kit verdicts: challenge 01 `allPassed: true`, challenge 02 `allPassed: true`.

## Bonus C: two requests race for one slot (payer = Pharaday, 13 Dec)
`node scripts/race-proof.mjs`: team space #3 was set to have **one free seat**. Pack accounts A and B each held a valid invite.
Both 0x53 joins were signed first (both previews said yes: the seat was free), then sent at the same moment.

| Order in block 34586138 | Racer | Tx | Result | Fee | Who paid |
|---|---|---|---|---|---|
| index 0 | A | [0x8f65cf3d…](https://atlantic.pharosscan.xyz/tx/0x8f65cf3dc5e9ceccf95cb82030361c3b59bc00b3be1aa3ae940e4f285ee01909) | joined (seat 2/2) | 0.000077279 | **Pharaday's vault** (A paid 0) |
| index 1 | B | [0x1515b85a…](https://atlantic.pharosscan.xyz/tx/0x1515b85a1bc87f906c27be73d1510e561704f77fc73339e87a0ba215661b3180) | declined: `SpaceFull` | 0.000044141 | B (its own gas; vault paid 0) |

At most one approval (`approvedCount: 1`), the seat was never oversold, and the vault moved by exactly the winner's fee.
Why: `willPay` runs again for each transaction at execution time, so the second one sees the seat already taken and is
declined *before* it runs. Pharaday never pays for a loser. Full record: [evidence/race-proof.json](evidence/race-proof.json).

## Real usage
Counted from the chain every hour by [`scripts/stats.mjs`](scripts/stats.mjs) (GitHub Action), shown at `#/stats`.
Our own keys and test spaces are listed in [evidence/team.json](evidence/team.json) and **excluded**.

## Honest gaps (as of 12 Dec)
- A/B/C boundary tests against ChallengeSponsor wait for our account pack.
- Real outside users: inviting now.
