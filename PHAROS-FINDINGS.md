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

## 3. FaucetSponsor prices its reserve from `tx.gasprice`, not `ctx.maxFeePerGas` — CANDIDATE NEW
**What happened:**
- The kit's warmup sizes its "over quota" decline as `gasLimit = 0.015 PROS / eth_gasPrice`
  (1,500,000 gas at 10 gwei).
- We sent exactly that. It was **approved** and the sponsor paid: `0xeb41cce7…09d3`, block 34485940.
- `allowanceOf(sender)` went 0.0100 → 0.0085 PROS, which is 1,500,000 × **1 gwei** (the price
  actually charged), not × 10 gwei (the signed `maxFeePerGas`).

**Consequences:**
1. The kit's "intentional rejection" step does not reject while basefee is below the signed cap.
2. **A `willPay` preview by `eth_call` (gasprice 0) says yes to txs the chain declines.** Ours
   did, and the real tx was declined, and the sender paid: `0x216725ae…9fb1`, block 34485987,
   9,000,000 gas at 1 gwei, status 0, sender −34,942 gas × 1 gwei.
3. The context's `maxFeePerGas` doesn't bound the sponsor's charge here. The skill says to
   reserve `gasLimit × maxFeePerGas`; this sponsor doesn't.

**Proof by read-only calls** (same ctx: 9M gas, maxFee 1 gwei, allowance left 0.0085):
| eth_call | willPay result |
|---|---|
| no gasPrice | `true` (wrong) |
| `gasPrice` 1 gwei | `false` (matches the chain) |
| `gasPrice` 10 gwei | "Generic execution failure" |

A ctx with 900k gas × **10 gwei** maxFee (0.009 > 0.0085) at call gasPrice 1 gwei → `true`, so
`ctx.maxFeePerGas` is ignored.

**Expected:** reserve `gasLimit × ctx.maxFeePerGas` (as the kit skill teaches), so an
`eth_call` preview is honest.
**Our fix (SDK):** `previewWillPay` always sends `gasPrice` = baseFee + min(tip, maxFee − baseFee).
The fixed preview gives 9M → false and 90k → true.
**Re-checked 12 Dec 2026, block 34512662** (read-only, `node scripts/recheck-finding3.mjs`): allowance 0.00952 PROS;
95.2M gas @ maxFee 1 gwei → `true` with no gasPrice, `false` at 1 gwei; 1.9M gas @ maxFee **10 gwei**, call at 1 gwei → `true`
(0.019 at maxFee > allowance). Reported to code@pharos.xyz.
**Open:** FaucetSponsor's source isn't in the kit (its code is a 268-byte proxy). Read the
implementation before reporting; check whether ChallengeSponsor / TargetedSponsor behave the same.
**Reported:** [starter kit issue #4](https://github.com/code-tsao/pharos-sponsored-tx-challenge-starter-kit/issues/4) (12 Dec 2026) and code@pharos.xyz. Not a security bug: the sponsor never overpays.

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
