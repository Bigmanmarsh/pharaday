# @pharaday/sdk

Pharos `0x53` sponsored transactions from a **browser tab or Node**: sign, preview the sponsor's
`willPay`, estimate with `payer`, check activation, send, and tell who paid. Pure ethers v6, no
wallet needed (wallets can't sign `0x53` yet).

```js
import { Wallet } from 'ethers';
import { rpcClient, activationStatus, sendSponsored, waitReceipt, attributeFee, ATLANTIC } from '@pharaday/sdk';

const rpc = rpcClient();                      // public Atlantic RPC, paced for its per-second cap
const me = Wallet.createRandom();             // a key made in the browser
console.log(await activationStatus(rpc, me.address)); // must exist on-chain first (1 wei is enough)

const r = await sendSponsored(rpc, me, { to: TARGET, data: CALLDATA, payer: ATLANTIC.faucetSponsor });
if (!r.sent) console.log('sponsor would refuse, not sent', r.preview);
else console.log(await attributeFee(rpc, await waitReceipt(rpc, r.sentHash))); // SPONSORED_SUCCESS / SPONSOR_DECLINED_SENDER_PAID / ...
```

| Function | What it does |
|---|---|
| `signSponsoredTx(signer, tx)` | builds and signs the `0x53` envelope (byte-identical to the official kit; minimal r/s) |
| `previewWillPay(rpc, tx, sender)` | `eth_call` of `willPay` as the real sender **at the real gas price** (an unpriced preview runs with basefee 0, so effective-price sponsors approve too much; a gas-price-0 preview lies) |
| `estimateSponsoredGas(rpc, tx, sender, {capGas})` | `eth_estimateGas` with `payer` + `payerData` |
| `activationStatus(rpc, addr)` | `eth_getProof.isExist`, balance, nonce |
| `payerStatus(rpc, payer)` | registry locked balance, gas-price cap, exit pending |
| `sendSponsored(rpc, signer, opts)` | estimate → preview → sign → send; never sends a refused tx unless `force` |
| `attributeFee(rpc, receipt)` | who paid, from the sender's balance one block before/after |
| `decodeSponsoredTx(raw)` | raw `0x53` back to fields |

MIT.
