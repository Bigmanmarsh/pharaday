# Pharaday · submission proof

Everything below can be checked by anyone, with **no keys and no PROS**:

```
git clone https://github.com/Bigmanmarsh/pharaday && cd pharaday && npm ci
(cd contracts && forge build)   # optional: lets the script compare deployed bytecode with this repo
npm run reproduce                # 23 checks against Pharos Atlantic, free reads only
```

Last run (12 Dec 2026): **23/23 PASS**: network, contract wiring, byte-for-byte code match for all 3 contracts,
Gate 0 sponsored + declined transactions (attributed from balances), all 12 Cage checks, public stats.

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
- **36 contract tests** (Foundry): Cage rules, attacks, join/invite, payday, feedback roles, 2 fuzz tests × 512 runs, and a
  local storm: with rules off, 980 bot sends drained the pool and only 20/100 members were served; with the Cage on,
  100/100 members served and 0 bot sends paid. (The storm runs locally only, never on the shared testnet.)
- **SDK**: our 0x53 signer is byte-identical to the official starter kit on 12 frozen vectors.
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

## Real usage
Counted from the chain every hour by [`scripts/stats.mjs`](scripts/stats.mjs) (GitHub Action), shown at `#/stats`.
Our own keys and test spaces are listed in [evidence/team.json](evidence/team.json) and **excluded**.

## Honest gaps (as of 12 Dec)
- A/B/C boundary tests against ChallengeSponsor wait for our account pack.
- Real outside users: inviting now.
