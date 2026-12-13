# PHAROS-FINDINGS — surprises from Pharos while building Pharaday

Format: what happened · expected · evidence · repro. Rivals' known findings (Lanes 1–8,
gasless-guard 80004, Gasket) are cited in IDEA-LOCKED.md and never claimed here.
"Candidate new" = not in the rivals we've read; re-check all rival repos before claiming.

## 1. Unactivated sender refused at the RPC — KNOWN (gasless-guard)
A never-funded key's 0x53 via FaucetSponsor → `errcode: 80004, errmsg: INVALID_ACCOUNT_ADDRESS`,
no nonce used, no cost. `eth_getProof` gives `isExist:false`. Repro: `node scripts/gate0.mjs unactivated`.

## 2. 1 wei is enough to activate — confirmation, useful for apps
Sending **1 wei** made the account exist (`isExist:true`), and its next 0x53 succeeded.
So an app's "activation done for you" costs one plain 21,000-gas tx plus 1 wei.
Evidence: activation `0xbab65e84…19cb` (block 34485890), then sponsored `0x96c1e94d…5815`
(block 34485902): sender balance 1 wei before and after.

## 3. The kit's warmup "decline" step got approved; previews by `eth_call` say yes to txs the chain declines — CONFIRMED, FIXED BY PHAROS
**What happened:**
- The kit's warmup sizes its "over quota" decline as `gasLimit = 0.015 PROS / eth_gasPrice`
  (1,500,000 gas at 10 gwei).
- We sent exactly that. It was **approved** and the sponsor paid: `0xeb41cce7…09d3`, block 34485940.
  `allowanceOf(sender)` went 0.0100 → 0.0085 PROS = 1,500,000 × **1 gwei**.
- A `willPay` preview by plain `eth_call` said yes to a 9M-gas tx; the real tx was declined and the
  sender paid: `0x216725ae…9fb1`, block 34485987, status 0, sender −34,942 gas × 1 gwei.

**Why (Pharos's answer, 13 Dec 2026, after reading FaucetSponsor's implementation `0x26851C8d…f585`):**
- FaucetSponsor prices its reserve **on purpose** at the EIP-1559 effective price,
  `min(ctx.maxFeePerGas, block.basefee + ctx.effectivePriorityFeePerGas)`, so daily users aren't charged
  10× their allowance when `eth_gasPrice` is 10 gwei and basefee is 1 gwei. It does not read `tx.gasprice`.
  Our first write-up said it used `tx.gasprice` and ignored `maxFeePerGas`: **that was our wrong guess at
  the cause**; the measurements were right, the reading of them wasn't.
- An unpriced `eth_call` runs with **NoBaseFee (`BASEFEE = 0`)** on standard EVM nodes, so the effective
  price becomes 0 and the preview approves anything. Passing a non-zero `gasPrice` (plus a balance state
  override for 1-wei senders, see #6) restores the basefee check. ChallengeSponsor avoids `block.*` and
  reserves `gasLimit × maxFeePerGas`.
- **The real bug was the kit's CLI sizing**: `./lab warmup` Step 2 divided 0.015 PROS by `eth_gasPrice`
  (10 gwei) instead of the effective price (1 gwei), so its "decline" was approvable. **Pharos patched
  `scripts/lab.mjs` and added the BASEFEE + state-override preview note to `SKILL.md` in commit `1f17005`.**

**Read-only proof** (re-run 12 Dec 2026, block 34512662, `node scripts/recheck-finding3.mjs`): allowance 0.00952 PROS;
95.2M gas @ maxFee 1 gwei → `true` with no gasPrice, `false` at 1 gwei; 1.9M gas @ maxFee 10 gwei, call at 1 gwei → `true`
(consistent with effective-price reserving: 1.9M × 1 gwei < allowance).

**Lesson for apps (kept in our SDK):** never trust a plain `eth_call` preview of `willPay`. `previewWillPay` always
sends `gasPrice` = baseFee + min(tip, maxFee − baseFee) and a balance override, so Pharaday never sends a tx a sponsor
will decline.
**Reported:** [starter kit issue #4](https://github.com/code-tsao/pharos-sponsored-tx-challenge-starter-kit/issues/4)
and code@pharos.xyz (12 Dec). **Pharos confirmed the kit bug and fixed it in `1f17005`** (13 Dec).

## 4. The public RPC has a per-second cap too — small, app-relevant
Besides 500 req / 5 min, a burst of ~4 parallel calls got `-32011 "cu limit exceeded; Request too
fast per second"` (ZAN). Our script crashed *after* `eth_sendRawTransaction` succeeded, so the hash
was nearly lost (found by scanning blocks). Lesson for any app: **save the tx hash before
waiting**, and pace calls. The SDK now queues calls 120 ms apart and backs off on -32011. The RPC accepts JSON-RPC **batch** requests, so the SDK now batches reads (Pay page 8.7 s → 2.6 s).

## 5. Explorer verification: undocumented API, and one contract gets HTTP 403 — tooling, small
The Step 2 guide says "verify on pharosscan" but not how. The explorer is run by SocialScan and accepts
the Etherscan-style `verifysourcecode` at `api.socialscan.io/pharos-atlantic-testnet/v1/explorer/command_api/contract`
(endpoint credit: hackid02/pharos-lanes). Pharaday verified first try (`Pass - Verified`). TestDollar's
request got **HTTP 403 Forbidden (HTML page, not JSON)** three times, with and without the empty
constructor-args field, while a re-send for Pharaday from the same machine was answered normally.
Same compiler, same settings; Pharaday's upload even contains TestDollar.sol. Cause unknown (a WAF rule?).
Repro: `node scripts/verify.mjs TestDollar`. Workaround: the explorer's web form.

## 6. A priced `eth_call` from a 1-wei user fails with "Generic execution failure" — app-relevant
Follow-up to #3: to preview honestly you must pass `gasPrice`. But then the node requires the caller
to afford `gas × gasPrice`; a freshly activated user (1 wei) gets only `Generic execution failure`,
with no reason. Fixes that work on Atlantic: a state override giving the sender a balance for the
call (3rd `eth_call` param), or adding `payer` + `payerData` to the call object. The SDK uses the
override. Same session: FaucetSponsor's `willPay` approves calls whose target is any contract (our
Pharaday), so apps can run on it before an allowlist lands; TargetedSponsor declines Pharaday (not
allowlisted yet), as expected.
