// Public pages: Stats (real usage, team excluded) and Rattle the Cage (live willPay verdicts).
import { Interface, Wallet, AbiCoder, keccak256, getBytes } from 'ethers';
import { ADDR, EXPLORER, appI, REASONS, rpc } from './chain.js';

const STATS_URL = 'https://raw.githubusercontent.com/Bigmanmarsh/pharaday/main/evidence/stats.json';
const short = (a) => a.slice(0, 6) + '…' + a.slice(-4);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export async function statsPage(render) {
  render('<div class="card">Loading stats from the chain record…</div>');
  let db;
  try { db = await (await fetch(`${STATS_URL}?t=${Date.now()}`)).json(); } catch { return render('<div class="card bad">Could not load stats right now.</div>'); }
  const s = db.summary;
  const recent = Object.entries(db.txs).sort((a, b) => b[1].block - a[1].block);
  const tile = (n, label) => `<div class="tile"><div class="big">${n}</div><div class="muted">${label}</div></div>`;
  render(`
  <section class="card">
    <h2>Real use, counted in public</h2>
    <p class="muted">Rebuilt from the chain every hour by a script anyone can re-run (<code>node scripts/stats.mjs</code>).
    Our own keys and our test space are <b>left out</b> (<a href="https://github.com/Bigmanmarsh/pharaday/blob/main/evidence/team.json" target="_blank" rel="noopener">list</a>).
    Up to block ${s.upToBlock} · ${new Date(s.updatedAt).toLocaleString()}</p>
    <div class="tiles">
      ${tile(s.realPeopleWhoSentGasless, 'real people sent with zero gas')}
      ${tile(s.realSponsoredTxsSucceeded, 'sponsored transactions that worked')}
      ${tile(s.realSends, 'tUSD sends')}
      ${tile(s.realSpaces, 'payer spaces')}
      ${tile(s.realUserGasPaidPros, 'PROS of gas paid by users')}
      ${tile(s.realGasSponsoredPros.toFixed(6), 'PROS of gas paid by sponsors')}
    </div>
    <p class="muted">Paid by: ${Object.entries(s.realSponsoredBy).map(([k, v]) => `${esc(k)} ${v}`).join(' · ') || 'nothing yet'} · team transactions excluded: ${s.teamTxsExcluded}</p>
  </section>
  <section class="card">
    <h3>Every transaction (newest first)</h3>
    ${recent.slice(0, 60).map(([h, t]) => `<div class="hrow">${t.payer ? '⚡' : '·'} ${short(t.from)} · ${esc(t.sponsor)} · ${t.status ? 'ok' : '<span class="bad">failed</span>'} · <a href="${EXPLORER}/tx/${h}" target="_blank" rel="noopener">tx</a></div>`).join('') || '<span class="muted">None yet.</span>'}
  </section>`);
}

// ---------------------------------------------------------------- Rattle the Cage
const CTX = 'tuple(uint256 chainId, address sender, uint64 nonce, uint64 gasLimit, uint256 maxFeePerGas, uint256 effectivePriorityFeePerGas, tuple(address to, uint256 value, bytes data)[] calls, bytes payerData)';
const cage = new Interface([`function check(${CTX} ctx) view returns (uint8 reason, uint256 reserveWei)`, `function willPay(${CTX} ctx) returns (bool)`]);
const usd = new Interface(['function transfer(address,uint256) returns (bool)']);
const DEMO_MEMBER = '0xE26828E15a6537c74d9FfFB75C29Ca1386206300'; // our test member in space #1 (public)

export async function rattlePage(render) {
  const me = Wallet.createRandom(); // a throwaway identity for you; nothing is sent, nothing is stored
  const fakeInvite = Wallet.createRandom();
  const digest = keccak256(AbiCoder.defaultAbiCoder().encode(['string', 'uint256', 'address', 'address'], ['Pharaday join', 688689n, ADDR.pharaday, me.address]));
  const fakeSig = await fakeInvite.signMessage(getBytes(digest));
  const send = (to, amt) => appI.encodeFunctionData('send', [to, amt]);
  const base = (sender, data, o = {}) => ({
    chainId: 688689n, sender, nonce: 0n, gasLimit: 120000n, maxFeePerGas: 2_000_000_000n, effectivePriorityFeePerGas: 0n,
    calls: [{ to: ADDR.pharaday, value: 0n, data }], payerData: '0x', ...o,
  });
  const cases = [
    ['Control: a real member sends 1 tUSD', base(DEMO_MEMBER, send(me.address, 1_000_000n)), 'check'],
    ['A stranger (you) tries to send money', base(me.address, send(DEMO_MEMBER, 1_000_000n)), 'check'],
    ['You pretend to be that member (context says member, you are the caller)', base(DEMO_MEMBER, send(me.address, 1_000_000n)), 'spoof'],
    ['You join with a fake invite', base(me.address, appI.encodeFunctionData('join', [fakeSig])), 'check'],
    ['The member sends more than the per-send limit', base(DEMO_MEMBER, send(me.address, 1_000_000_000_000n)), 'check'],
    ['Use our sponsor to call another contract', base(DEMO_MEMBER, usd.encodeFunctionData('transfer', [me.address, 1n]), { calls: [{ to: ADDR.dollar, value: 0n, data: usd.encodeFunctionData('transfer', [me.address, 1n]) }] }), 'check'],
    ['Ask for a huge gas limit (5,000,000)', base(DEMO_MEMBER, send(me.address, 1n), { gasLimit: 5_000_000n }), 'check'],
    ['Bid a high fee (50 gwei)', base(DEMO_MEMBER, send(me.address, 1n), { maxFeePerGas: 50_000_000_000n }), 'check'],
    ['Call a function that is not sponsored (open a space)', base(DEMO_MEMBER, appI.encodeFunctionData('createSpace', [20, 1n, 1n])), 'check'],
    ['Attach PROS to the call', base(DEMO_MEMBER, send(me.address, 1n), { calls: [{ to: ADDR.pharaday, value: 1n, data: send(me.address, 1n) }] }), 'check'],
    ['Pack two calls into one transaction', base(DEMO_MEMBER, send(me.address, 1n), { calls: [{ to: ADDR.pharaday, value: 0n, data: send(me.address, 1n) }, { to: ADDR.pharaday, value: 0n, data: send(me.address, 1n) }] }), 'check'],
    ['Replay it on another chain', base(DEMO_MEMBER, send(me.address, 1n), { chainId: 1n }), 'check'],
  ];
  render(`<section class="card">
    <h2>Rattle the Cage</h2>
    <p>Pharaday's contract has its own <code>willPay</code>: the rules Pharos asks before a sponsor pays gas.
    Below, each cheat is put to the <b>deployed contract</b> (<a href="${EXPLORER}/address/${ADDR.pharaday}" target="_blank" rel="noopener">${short(ADDR.pharaday)}</a>) right now, from your browser, as a free read.
    Nothing is sent. Your throwaway identity: <code>${short(me.address)}</code>.</p>
    <p class="muted">Under Pharos's rules, a refused sponsored transaction that is sent anyway is paid by the <b>sender</b>, not the pool.</p>
    <div id="rows">${cases.map((c, i) => `<div class="hrow" id="r${i}">${esc(c[0])} … <span class="muted">asking</span></div>`).join('')}</div>
  </section>`);
  for (let i = 0; i < cases.length; i++) {
    const [label, ctx, mode] = cases[i];
    let verdict;
    try {
      if (mode === 'spoof') {
        const ret = await rpc('eth_call', [{ from: me.address, to: ADDR.pharaday, data: cage.encodeFunctionData('willPay', [ctx]) }, 'latest']);
        verdict = BigInt(ret) === 1n ? ['ok', 'Approved'] : ['bad', 'Refused: the caller is not the sender in the context'];
      } else {
        const ret = await rpc('eth_call', [{ to: ADDR.pharaday, data: cage.encodeFunctionData('check', [ctx]) }, 'latest']);
        const [r] = cage.decodeFunctionResult('check', ret);
        verdict = Number(r) === 0 ? ['good', 'Approved'] : ['bad', 'Refused: ' + REASONS[Number(r)]];
      }
    } catch (e) {
      verdict = ['bad', 'Error: ' + esc(e.message).slice(0, 80)];
    }
    document.getElementById('r' + i).innerHTML = `${esc(label)} → <b class="${verdict[0]}">${verdict[1]}</b>`;
  }
}
