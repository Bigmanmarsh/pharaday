# Bug hunt: user stories

Started 12 Dec 2026. Same method that worked for Wanderhat: each story is a whole journey,
walked end to end, with things deliberately going wrong. Bugs hide where steps join up.

How each story is checked:

- **Live**: clicked through the app (local dev server on Atlantic, same code as pharaday.vercel.app).
- **Chain**: read or sent on Atlantic with our test accounts (team-labelled, so stats stay clean).
- **Code**: traced through the code where a browser can't easily fake it (two devices, a bot).

## The stories

| # | Story | What could go wrong |
|---|---|---|
| 1 | **Judge, no account**: lands on the homepage, has 2 minutes | dead ends, broken links, nothing to try without an invite |
| 2 | **New member**: opens an invite link, sets a PIN, joins, sends | activation stuck, first send refused, unclear next step |
| 3 | **Returning member**: comes back days later | history empty, stale data, wrong sends left |
| 4 | **New phone / browser**: payer or member restores the account | second space opened, invites lost, wrong account replaced |
| 5 | **Impatient**: double taps buttons, two tabs open, refreshes mid-transaction | two txs with one nonce, duplicate links, lost invite keys |
| 6 | **Removed member, invited again** | confusing PIN screen, stuck with an old key |
| 7 | **Fat fingers**: odd amounts, sends to a contract or to themself | crashes, money stuck in a contract, a send wasted |
| 8 | **Slow network / RPC limits** | spinners forever, pages missing data when the hourly record lags |
| 9 | **Phone**: every page at 375 px | sideways scroll, unreadable tables |
| 10 | **Cheater / bot**: farms activations, guesses the payer code, spoofs the Cage | free PROS drained, a payer account without a code, gas paid for strangers |

## Findings

| # | Story | Found | Should be | Severity | Status |
|---|---|---|---|---|---|
| F1 | 3 Returning | Wallet history only read the last 9,000 blocks (**2.7 hours** on Atlantic): a member coming back the next day saw "Nothing yet" even after a payday | Whole history | High | **Fixed**: history comes from the saved record + live tail (`tusdHistory`); re-tested live, a payday from the day before now shows |
| F2 | 8 Slow network | If the hourly record fell more than ~22,000 blocks behind (about 7 h), My people / Stats / history **skipped** the blocks in between. The hourly GitHub job has not started on schedule yet, so this would have hit soon | Read every missing block | High | **Fixed**: reads up to 225,000 missing blocks (batched); only then warns "record is behind" |
| F3 | 4 New device | A payer who moved with their **private key** (not the backup code) was asked to open a **new** space: a second space, waiting for approval again, people split across two spaces | Find their space | High | **Fixed**: when nothing is saved, the app finds the payer's space on-chain (`spaceCount` + `spaces`); re-tested by deleting the saved space, it found #1 |
| F4 | 5 Impatient | Two actions at once (double tap, two buttons) signed with the **same nonce**: one failed or replaced the other | One at a time | Medium | **Fixed**: transactions queue per account; action buttons disable while busy. Re-tested: 3 fast taps on the test-dollar button → exactly 1 top-up |
| F5 | 5 Impatient | Two tabs on Pay people: each tab saved its own invite list over the other's, **losing invite links (their keys) and nicknames** | Merge | Medium | **Fixed**: saving merges with what's stored; re-tested with a link made "in another tab" |
| F6 | 6 Re-invited | A removed member with a key on the device opened a new invite: the screen said **"Set a PIN"** but was an unlock (no confirm box); typing a new PIN just said "Wrong PIN" | Say "Enter the PIN of the wallet on this device" | Medium | **Fixed** |
| F7 | 7 Fat fingers | Send to the tUSD / Pharaday / Feedback contract was allowed (money stuck); send to yourself wasted a free send; amount 0 was sent; "1e3" threw silently (nothing on screen) | Plain refusals | Medium | **Fixed**: all four refused with a plain message; re-tested live |
| F8 | 7 Fat fingers | Payday with an odd amount ("1e3") threw before the form could answer; the running total crashed | Plain message | Low | **Fixed** |
| F9 | 2/3 | With 0 free sends left, Send was greyed out with no reason | Say why | Low | **Fixed**: "No free sends left this period. They come back on the next payday." |
| F10 | 2 New payer | If activation took over 60 s the payer screen sat on "Activating… 57s" forever | Say what to do | Low | **Fixed** |
| F11 | 10 Cheater | `/api/activate` let one IP guess the payer code without limit, and ask for unlimited member activations | Capped | Medium | **Fixed (best effort)**: per IP, 5 wrong codes and 10 activations per 10 min; one invite activates one address per instance. Memory resets when the serverless instance restarts (noted here as the honest limit) |

Stories with no new bugs:

- **1 Judge, no account**: home, Rattle, Stats and My people of space #1 all load with no console errors (live); Feedback without an account explains you need one and links GitHub (code).
- **9 Phone (375 px)**: no page scrolls sideways on /, /wallet, /pay, /stats, /rattle, /people/1, /feedback, /restore; the people table scrolls inside its box.
- **10 Cheater (Cage)**: stranger, spoofed sender, fake invite, over-limit amount, other contract, huge gas, high fee, other function, attached value, two calls, other chain: all refused by the deployed contract (Rattle page and `npm run reproduce`).
- **10 Cheater (XSS)**: feedback text, nicknames and kinds are escaped everywhere they are shown (feedback is public on-chain, so anyone can write it).

## Still open

- The hourly `stats` GitHub job had never run on schedule. Started by hand on 12 Dec (run #1 succeeded, record refreshed to block 34514376); watch that the hourly runs follow.
- Invite links and nicknames live on the payer's device (and in the backup code). Moving with only the private key keeps the space and members (on-chain) but not unused links or nicknames.

## Stress pass, 13 Dec (late)
- **F12 (real, live since the vault went on):** after a send paid by Pharaday's own vault, the screen showed
  "Cannot read properties of null (reading 'name')" although the send **succeeded** (a user could send twice by mistake).
  Cause: the receipt also holds the Cage's `Sponsored` log; ethers returns `null` for events not in the app ABI and
  `parseLogs` kept the null. Fixed in `apps/web/src/chain.js`; regression test `apps/web/test/parse-logs.test.js` (in CI).
  Found by a full local run on Atlantic: payer PIN (wrong PIN refused) → payer code → open space (2 sends) → drip →
  named invite → join (paid by Pharaday gas pool) → payday (FaucetSponsor fallback) → double-tap send (sent once) →
  sends run out ("No free sends left…", button locked).
- Contract fuzz: all 7 fuzz tests × 20,000 runs = 140,000 random cases, 0 failures.
- Storm ×10: 5,000 bots × 5 rounds (25,000 cheat attempts): rules off → members served 0/100; rules on → 100/100, bots paid 0.
- Last-seat race on-chain (bonus C): one block, one approval, the loser declined before running (vault paid 0 for it).
- Every tx/address linked in the docs is checked on-chain (`npm run check-links`, in CI).
- F13 (small): a removed member saw only "Not a member", not their tUSD, though we promise "they keep the tUSD".
  The page now shows the balance and how to get back in. Also checked live: remove (two taps) → member sees it;
  backup code → browser wiped → restore (wrong PIN refused, right PIN brings back space, balance, nicknames).
