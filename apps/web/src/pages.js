// Public pages: Stats (real usage, team excluded) and Rattle the Cage (live willPay verdicts).
import { Interface, Wallet, AbiCoder, keccak256, getBytes, formatUnits } from 'ethers';
import { ADDR, EXPLORER, appI, REASONS, rpc, usd, readApp } from './chain.js';
import { loadChain, spaceReport, allNotes, KINDS, ROLES } from './data.js';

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
      ${tile(s.realFeedback ?? 0, 'feedback notes')}
    </div>
    <p class="muted">Paid by: ${Object.entries(s.realSponsoredBy).map(([k, v]) => `${esc(k)} ${v}`).join(' · ') || 'nothing yet'} · team transactions excluded: ${s.teamTxsExcluded}</p>
  </section>
  <section class="card">
    <h3>Every transaction (newest first)</h3>
    ${recent.slice(0, 60).map(([h, t]) => `<div class="hrow">${t.payer ? '⚡' : '·'} ${short(t.from)} · ${esc(t.sponsor)} · ${t.status ? 'ok' : '<span class="bad">failed</span>'} · <a href="${EXPLORER}/tx/${h}" target="_blank" rel="noopener">tx</a></div>`).join('') || '<span class="muted">None yet.</span>'}
  </section>
  <section class="card"><h3>Feedback, in public</h3><div id="notes" class="muted">Loading…</div><a class="button" href="#/feedback">Leave feedback</a></section>`);
  publicNotes().then((n) => { const el = document.getElementById('notes'); if (el) { el.className = ''; el.innerHTML = notesHtml(n); } }).catch(() => {});
}

// ---------------------------------------------------------------- Rattle the Cage
const CTX = 'tuple(uint256 chainId, address sender, uint64 nonce, uint64 gasLimit, uint256 maxFeePerGas, uint256 effectivePriorityFeePerGas, tuple(address to, uint256 value, bytes data)[] calls, bytes payerData)';
const cage = new Interface([`function check(${CTX} ctx) view returns (uint8 reason, uint256 reserveWei)`, `function willPay(${CTX} ctx) returns (bool)`]);
const usdT = new Interface(['function transfer(address,uint256) returns (bool)']);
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
    ['Use our sponsor to call another contract', base(DEMO_MEMBER, usdT.encodeFunctionData('transfer', [me.address, 1n]), { calls: [{ to: ADDR.dollar, value: 0n, data: usdT.encodeFunctionData('transfer', [me.address, 1n]) }] }), 'check'],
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

// ---------------------------------------------------------------- My people (payer dashboard)

const pros = (wei) => Number(formatUnits(wei, 18)).toLocaleString(undefined, { maximumFractionDigits: 6 });
const when = (t) => (t ? new Date(t * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const stars = (n) => '★'.repeat(n) + '<span class="muted">' + '★'.repeat(5 - n) + '</span>';

export function notesHtml(notes, { showSpace = true } = {}) {
  if (!notes.length) return '<p class="muted">No feedback yet. <a href="#/feedback">Be the first.</a></p>';
  return notes.map((n) => `<div class="note">
    <div>${stars(Number(n.rating))} <b>${esc(KINDS[Number(n.kind)] || 'Note')}</b>
    <span class="muted">· ${ROLES[Number(n.role)] || 'visitor'}${showSpace && Number(n.space) ? ' of space #' + n.space : ''} · <a href="${EXPLORER}/tx/${n.tx}" target="_blank" rel="noopener">${short(n.from)}</a></span></div>
    <div class="notetext">${esc(n.text)}</div></div>`).join('');
}

export async function peoplePage(render, spaceId) {
  const st = (t) => render(`<div class="card">${esc(t)}</div>`);
  st('Loading…');
  let data;
  try {
    data = await loadChain({ onStep: st });
  } catch (e) { return render(`<div class="card bad">Could not read the chain: ${esc(e.message)}</div>`); }
  const r = spaceReport(data, spaceId);
  if (!r.admin) return render(`<div class="card bad">Space #${esc(spaceId)} does not exist.</div>`);
  st('Reading charges…');
  const live = await Promise.all(r.people.map(async (p) => {
    const [[m], [left]] = await Promise.all([readApp('members', [p.address]), readApp('chargeLeft', [p.address])]);
    return { inSpace: String(m) === String(spaceId), sendsLeft: Number(left) };
  }).map((x) => x.catch(() => ({ inSpace: true, sendsLeft: null }))));
  const [s] = [await readApp('spaces', [BigInt(spaceId)])];
  const T = r.totals;
  const tile = (n, label) => `<div class="tile"><div class="big">${n}</div><div class="muted">${label}</div></div>`;
  const rows = r.people.map((p, i) => `<tr class="${live[i].inSpace ? '' : 'gone'}">
    <td><a href="${EXPLORER}/address/${p.address}" target="_blank" rel="noopener">${short(p.address)}</a>${live[i].inSpace ? '' : ' <span class="muted">(left)</span>'}</td>
    <td>${when(p.joinedTime)}</td>
    <td class="num">${usd(p.received)}</td>
    <td class="num">${p.sentCount} · ${usd(p.sentTotal)}</td>
    <td class="num">${live[i].sendsLeft ?? '?'} / ${s.sendsPerPeriod}</td>
    <td class="num">${p.gaslessTxs}${p.selfPaidTxs ? ` <span class="bad">+${p.selfPaidTxs} self-paid</span>` : ''}</td>
    <td class="num">${pros(p.gasWei)}</td>
    <td>${when(p.lastTime)}</td></tr>`).join('');
  render(`
  <section class="card">
    <h2>My people · space #${esc(spaceId)}</h2>
    <p class="muted">Everyone you invited, what you paid them and the gas Pharos sponsors covered for them. Read from the chain, so anyone can check it.
    Payer ${short(r.admin)} · up to block ${data.upTo}${data.stale ? ' · <span class="warn">hourly record is behind, older blocks may be missing</span>' : ''}</p>
    <div class="tiles">
      ${tile(T.people, 'people joined')}
      ${tile(T.active, 'have sent money on')}
      ${tile(usd(T.paidOut), 'tUSD you paid them')}
      ${tile(T.sends, 'sends they made')}
      ${tile(T.gaslessTxs, 'gasless transactions')}
      ${tile(pros(T.gasWei), 'PROS of gas covered for them')}
      ${tile(T.selfPaidTxs === 0 ? '0' : T.selfPaidTxs, 'times they had to pay gas')}
      ${tile(r.paydays.length, 'paydays')}
    </div>
  </section>
  <section class="card">
    <h3>Each person</h3>
    ${r.people.length ? `<div class="scroll"><table>
      <tr><th>Person</th><th>Joined</th><th>Paid by you (tUSD)</th><th>Sends (count · tUSD)</th><th>Free sends left</th><th>Gasless txs</th><th>Gas covered (PROS)</th><th>Last active</th></tr>
      ${rows}</table></div>` : '<p class="muted">Nobody has joined yet. Make invite links on <a href="#/pay">Pay people</a>.</p>'}
  </section>
  <section class="card">
    <h3>Paydays</h3>
    ${r.paydays.map((p) => `<div class="hrow">${when(p.time)} · ${p.people} people · ${usd(p.total)} tUSD · <a href="${EXPLORER}/tx/${p.tx}" target="_blank" rel="noopener">tx</a></div>`).join('') || '<p class="muted">No paydays yet.</p>'}
  </section>
  <section class="card">
    <h3>What your people say</h3>
    ${notesHtml(r.notes, { showSpace: false })}
    <a class="button" href="#/feedback">Leave feedback</a>
  </section>`);
}

export async function publicNotes() {
  const data = await loadChain({ wantTx: () => false });
  return allNotes(data);
}
