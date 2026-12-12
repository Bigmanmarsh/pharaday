import { Wallet, getAddress, isAddress } from 'ethers';
import {
  ADDR, EXPLORER, appI, usdI, REASONS, usd, toUsd, readApp, usdBalance, isActivated, gasless, parseLogs,
  activate, inviteSignature, history, explain, findInviteUse, getLogsRange, rpc,
} from './chain.js';
import { hasKey, keyAddress, unlocked, createKey, unlock, store } from './keys.js';
import { statsPage, rattlePage, peoplePage } from './pages.js';
import { FEEDBACK, fbI, KINDS } from './data.js';

const $ = (s, el = document) => el.querySelector(s);
const app = $('#app');
const short = (a) => a.slice(0, 6) + '…' + a.slice(-4);
const txLink = (h, t = 'see it on pharosscan') => `<a href="${EXPLORER}/tx/${h}" target="_blank" rel="noopener">${t}</a>`;
const addrLink = (a) => `<a href="${EXPLORER}/address/${a}" target="_blank" rel="noopener">${short(a)}</a>`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function render(html) {
  app.innerHTML = html;
  window.scrollTo(0, 0);
}
function status(el, text, kind = '') {
  el.className = 'status ' + kind;
  el.innerHTML = text;
}
function busy(btn, on, label) {
  btn.disabled = on;
  if (label) btn.textContent = label;
}

/** The receipt card every gasless action shows: what happened and who paid. */
function receiptCard(r, what) {
  const paid = r.who ? (r.who.senderDeltaWei === 0n ? '0 PROS' : `${Number(-r.who.senderDeltaWei) / 1e18} PROS`) : 'unknown';
  return `<div class="receipt">
    <div><b>${what}</b></div>
    <div>Gas paid by: <b>${esc(r.sponsor)}</b> · You paid: <b>${paid}</b></div>
    <div class="muted">${txLink(r.hash)}</div>
  </div>`;
}

// ------------------------------------------------------------------ PIN form
function pinForm({ title, confirm }) {
  return `<form class="card" id="pinform">
    <h2>${title}</h2>
    <p class="muted">Your PIN locks a key that lives only in this browser. No wallet, no seed phrase.
    Forget the PIN and this test account is gone.</p>
    <input id="pin" type="password" inputmode="numeric" pattern="[0-9]{4,8}" minlength="4" maxlength="8" placeholder="PIN (4–8 digits)" required autocomplete="new-password">
    ${confirm ? '<input id="pin2" type="password" inputmode="numeric" placeholder="Same PIN again" required autocomplete="new-password">' : ''}
    <button class="primary" type="submit">${confirm ? 'Set PIN' : 'Unlock'}</button>
    <div class="status" id="pinstatus"></div>
  </form>`;
}
async function getWallet(role, { create = false, title } = {}) {
  if (unlocked(role)) return unlocked(role);
  return new Promise((resolve) => {
    const creating = create && !hasKey(role);
    render(pinForm({ title: title || (creating ? 'Set a PIN' : 'Enter your PIN'), confirm: creating }));
    $('#pinform').onsubmit = async (ev) => {
      ev.preventDefault();
      const pin = $('#pin').value;
      const st = $('#pinstatus');
      if (creating && pin !== $('#pin2').value) return status(st, 'The two PINs are different.', 'bad');
      const btn = $('#pinform button');
      busy(btn, true);
      try {
        const progress = (p) => status(st, `${creating ? 'Making your key' : 'Unlocking'}… ${Math.round(p * 100)}%`);
        resolve(creating ? await createKey(role, pin, progress) : await unlock(role, pin, progress));
      } catch (e) {
        status(st, creating ? 'Could not make the key: ' + esc(e.message) : 'Wrong PIN.', 'bad');
        busy(btn, false);
      }
    };
  });
}

async function waitActivated(address, st) {
  for (let i = 0; i < 20; i++) {
    if (await isActivated(address)) return true;
    status(st, `Activating your account on Pharos… (${i * 3}s)`);
    await sleep(3000);
  }
  return false;
}

// ------------------------------------------------------------------ pages
function home() {
  render(`
  <section class="hero">
    <h1>Get paid in digital dollars.<br>Use them with <span class="accent">zero gas</span>.</h1>
    <p>Got paid in stablecoins but can't move them because you need gas first? With Pharaday the person
    who pays you covers the gas. You open a link, set a PIN, and send.</p>
    <div class="row">
      <a class="button primary" href="#/wallet">${hasKey('member') ? 'Open my wallet' : 'I got an invite link'}</a>
      <a class="button" href="#/pay">I pay people</a>
    </div>
  </section>
  <section class="card">
    <h3>How it works</h3>
    <ol>
      <li><b>The payer</b> funds one gas pool, invites people with one-time links, and pays them on payday.</li>
      <li><b>You</b> open the link and set a PIN. A key is made in your browser. No wallet, no seed phrase, no gas to buy.</li>
      <li>Every month you get a <b>charge</b>: a number of free sends. Payday recharges it.</li>
      <li>Every send uses Pharos <b>sponsored transactions</b> (type 0x53): someone else pays the gas, you stay the sender.</li>
    </ol>
    <p class="muted">Pharos Atlantic testnet. The money is <b>tUSD, a test dollar with no value</b>.
    Contract ${addrLink(ADDR.pharaday)} (source verified).</p>
  </section>`);
}

async function join(spaceId, invitePk) {
  let inviteAddr;
  try { inviteAddr = new Wallet(invitePk).address; } catch { return render('<div class="card bad">This invite link is broken.</div>'); }
  render('<div class="card">Checking your invite…</div>');
  const [space] = await readApp('inviteSpace', [inviteAddr]).catch(() => [0n]);
  if (hasKey('member')) {
    const a = keyAddress('member');
    const [m] = await readApp('members', [a]);
    if (m !== 0n) return render(`<div class="card"><h2>You already have a Pharaday wallet here</h2><p>${addrLink(a)} is a member of space #${m}.</p><a class="button primary" href="#/wallet">Open my wallet</a></div>`);
  }
  if (space === 0n) return render('<div class="card bad"><h2>This invite was already used or cancelled</h2><p>Ask the person who pays you for a new link.</p></div>');
  const s = await readApp('spaces', [space]);
  render(`<div class="card">
    <h2>You're invited</h2>
    <p>Space <b>#${space}</b>, paid by ${addrLink(s.admin)}. You get <b>${s.sendsPerPeriod} free sends</b> each period, up to <b>${usd(s.maxPerSend)} tUSD</b> per send.</p>
    ${s.seats === 0n ? '<p class="warn">This space is waiting for approval by the Pharaday team. You can join once it is approved.</p>' : ''}
    <button class="primary" id="go" ${s.seats === 0n ? 'disabled' : ''}>Accept and set a PIN</button>
  </div>`);
  $('#go').onclick = async () => {
    const w = await getWallet('member', { create: true, title: 'Set a PIN for your wallet' });
    render(`<div class="card"><h2>Setting up your wallet</h2><p class="muted">${short(w.address)}</p><div class="status" id="st"></div><div id="out"></div></div>`);
    const st = $('#st');
    try {
      const sig = await inviteSignature(invitePk, w.address);
      if (!(await isActivated(w.address))) {
        status(st, 'Asking Pharaday to activate your account (one time)…');
        await activate({ address: w.address, kind: 'member', inviteSig: sig });
        if (!(await waitActivated(w.address, st))) throw new Error('Activation is taking long. Reload this page in a minute.');
      }
      const r = await gasless(w, ADDR.pharaday, appI.encodeFunctionData('join', [sig]), (t) => status(st, t));
      if (Number(BigInt(r.receipt.status)) !== 1) throw new Error('Joining failed on-chain. ' + txLink(r.hash));
      status(st, 'You are in.', 'good');
      $('#out').innerHTML = receiptCard(r, 'Joined with zero gas') + '<a class="button primary" href="#/wallet">Open my wallet</a>';
    } catch (e) {
      status(st, esc(e.message || e), 'bad');
    }
  };
}

async function wallet() {
  if (!hasKey('member')) {
    return render(`<div class="card"><h2>No wallet on this device yet</h2><p>Open the invite link the person who pays you sent you.
    It looks like <code>…/#/join/1/0x…</code></p></div>`);
  }
  const w = await getWallet('member');
  render('<div class="card">Loading your wallet…</div>');
  const [m, [sendsLeft], bal] = await Promise.all([readApp('members', [w.address]), readApp('chargeLeft', [w.address]), usdBalance(w.address)]);
  if (m.space === 0n) return render(`<div class="card"><h2>Not a member</h2><p>${addrLink(w.address)} isn't in a space (removed, or left). Ask for a new invite.</p></div>`);
  const s = await readApp('spaces', [m.space]);
  const pct = Math.round((Number(sendsLeft) / Number(s.sendsPerPeriod)) * 100);
  render(`
  <section class="card">
    <div class="muted">Your balance</div>
    <div class="big">${usd(bal)} <span class="unit">tUSD</span></div>
    <div class="meter"><div style="width:${pct}%"></div></div>
    <div class="muted"><b>${sendsLeft} of ${s.sendsPerPeriod}</b> free sends left this period · space #${m.space} · ${addrLink(w.address)}
      <button class="link" id="copy">copy my address</button></div>
  </section>
  <form class="card" id="send">
    <h3>Send tUSD</h3>
    <input id="to" placeholder="To (0x… address)" required autocomplete="off">
    <input id="amt" type="number" min="0.01" step="0.01" placeholder="Amount (max ${usd(s.maxPerSend)})" required>
    <button class="primary" type="submit" ${sendsLeft === 0n ? 'disabled' : ''}>Send with zero gas</button>
    <div class="status" id="st"></div><div id="out"></div>
  </form>
  <section class="card"><h3>History</h3><div id="hist" class="muted">Loading…</div></section>`);
  $('#copy').onclick = () => navigator.clipboard.writeText(w.address);
  $('#send').onsubmit = async (ev) => {
    ev.preventDefault();
    const st = $('#st');
    const to = $('#to').value.trim();
    if (!isAddress(to)) return status(st, 'That is not a valid address.', 'bad');
    const amount = toUsd($('#amt').value);
    if (amount > bal) return status(st, 'You don\'t have that much tUSD.', 'bad');
    if (amount > s.maxPerSend) return status(st, `The limit per send is ${usd(s.maxPerSend)} tUSD.`, 'bad');
    const btn = $('#send button');
    busy(btn, true);
    try {
      const r = await gasless(w, ADDR.pharaday, appI.encodeFunctionData('send', [getAddress(to), amount]), (t) => status(st, t));
      const ev2 = parseLogs(r.logs);
      const refused = ev2.find((e) => e.name === 'SendRefused');
      if (refused) status(st, 'Refused: ' + REASONS[Number(refused.args.reason)], 'bad');
      else status(st, `Sent ${usd(amount)} tUSD to ${short(to)}.`, 'good');
      $('#out').innerHTML = receiptCard(r, refused ? 'Refused by Pharaday rules (one send used)' : 'Sent with zero gas') + '<button class="link" id="again">Refresh</button>';
      $('#again').onclick = wallet;
      setTimeout(() => { if (location.hash.startsWith('#/wallet')) wallet(); }, 4000);
    } catch (e) {
      status(st, esc(e.message || e), 'bad');
    }
    busy(btn, false);
  };
  history(w.address).then((h) => {
    $('#hist').innerHTML = h.length ? h.slice(0, 30).map((x) => `<div class="hrow">${x.from === w.address ? '↑ sent' : x.from === s.admin ? '↓ payday' : '↓ got'} <b>${usd(x.amount)} tUSD</b> ${x.from === w.address ? 'to ' + short(x.to) : 'from ' + short(x.from)} · ${txLink(x.hash, 'tx')}</div>`).join('') : 'Nothing yet. Payday money and sends show up here.';
  }).catch(() => { $('#hist').textContent = 'Could not load history right now.'; });
}

// ------------------------------------------------------------------ payer
async function pay() {
  const w = await getWallet('payer', { create: true, title: hasKey('payer') ? 'Enter your payer PIN' : 'Set a PIN for your payer account' });
  render('<div class="card">Loading…</div>');
  if (!(await isActivated(w.address))) {
    render(`<form class="card" id="act"><h2>Activate your payer account</h2>
      <p>Payer accounts are opened by the Pharaday team. Enter the payer code you were given.</p>
      <input id="code" placeholder="Payer code" autocomplete="off"><button class="primary">Activate</button><div class="status" id="st"></div></form>`);
    $('#act').onsubmit = async (ev) => {
      ev.preventDefault();
      const st = $('#st');
      try {
        status(st, 'Activating your account on Pharos (about 20 seconds)…');
        await activate({ address: w.address, kind: 'payer', code: $('#code').value.trim() });
        if (await waitActivated(w.address, st)) pay();
      } catch (e) { status(st, esc(e.message), 'bad'); }
    };
    return;
  }
  const spaceId = store.get('space:' + w.address, null);
  if (!spaceId) return createSpacePage(w);
  const [s, bal] = await Promise.all([readApp('spaces', [BigInt(spaceId)]), usdBalance(w.address)]);
  const invites = store.get('invites:' + w.address, []);
  const inviteState = await Promise.all(invites.map((i) => readApp('inviteSpace', [i.addr]).then(([x]) => x !== 0n).catch(() => true)));
  const members = await spaceMembers(BigInt(spaceId), w.address, invites, inviteState);
  render(`
  <section class="card">
    <h2>Your space #${spaceId}</h2>
    ${s.seats === 0n ? `<p class="warn">Waiting for approval. Send your space number <b>#${spaceId}</b> to the Pharaday team.</p>` : `<p class="good">Approved for ${s.seats} people.</p>`}
    <p><a class="button primary" href="#/people/${spaceId}">See my people: payments, gas covered, feedback</a></p>
    <div class="muted">${s.memberCount} members · ${s.sendsPerPeriod} free sends each per period · max ${usd(s.maxPerSend)} tUSD per send · period ${s.period} · payer ${addrLink(w.address)}</div>
  </section>
  <section class="card">
    <h3>Test dollars to pay with</h3>
    <div class="big">${usd(bal)} <span class="unit">tUSD</span></div>
    <button id="drip">Get 10,000 test dollars (no value)</button><div class="status" id="dst"></div>
  </section>
  <section class="card">
    <h3>Invite people</h3>
    <div class="row"><input id="n" type="number" min="1" max="20" value="3" style="max-width:6em"><button class="primary" id="mk">Make invite links</button></div>
    <div class="status" id="ist"></div>
    <div id="links">${invites.map((i, k) => `<div class="hrow">${inviteState[k] ? '' : '<s>'}<code>${location.origin}/#/join/${spaceId}/${i.pk}</code>${inviteState[k] ? ` <button class="link" data-copy="${location.origin}/#/join/${spaceId}/${i.pk}">copy</button>` : '</s> used'}</div>`).join('') || '<span class="muted">No invites yet.</span>'}</div>
    <p class="muted">Each link works once. Send it privately (WhatsApp, DM). Whoever opens it first gets the seat.</p>
  </section>
  <form class="card" id="payday">
    <h3>Payday</h3>
    ${members.length ? members.map((a) => `<div class="row"><span style="flex:1">${addrLink(a)}</span><input data-to="${a}" type="number" min="0" step="0.01" placeholder="tUSD" style="max-width:8em"></div>`).join('') : '<p class="muted">No members yet.</p>'}
    <button class="primary" ${members.length ? '' : 'disabled'}>Pay and recharge everyone</button>
    <div class="status" id="pst"></div><div id="pout"></div>
  </form>`);
  document.querySelectorAll('[data-copy]').forEach((b) => { b.onclick = () => navigator.clipboard.writeText(b.dataset.copy); });
  $('#drip').onclick = async () => {
    const st = $('#dst');
    try {
      const r = await gasless(w, ADDR.dollar, usdI.encodeFunctionData('drip'), (t) => status(st, t));
      status(st, 'Done. ' + txLink(r.hash), 'good');
      setTimeout(pay, 1500);
    } catch (e) { status(st, esc(e.message), 'bad'); }
  };
  $('#mk').onclick = async () => {
    const st = $('#ist');
    const n = Math.max(1, Math.min(20, Number($('#n').value) || 1));
    const fresh = Array.from({ length: n }, () => Wallet.createRandom()).map((x) => ({ pk: x.privateKey, addr: x.address }));
    try {
      const r = await gasless(w, ADDR.pharaday, appI.encodeFunctionData('addInvites', [BigInt(spaceId), fresh.map((x) => x.addr)]), (t) => status(st, t));
      if (Number(BigInt(r.receipt.status)) !== 1) throw new Error('Failed on-chain ' + txLink(r.hash));
      const added = Number(BigInt(r.receipt.blockNumber));
      store.set('invites:' + w.address, [...invites, ...fresh.map((x) => ({ ...x, addedBlock: added }))]);
      pay();
    } catch (e) { status(st, esc(e.message), 'bad'); }
  };
  $('#payday').onsubmit = async (ev) => {
    ev.preventDefault();
    const st = $('#pst');
    const rows = [...document.querySelectorAll('[data-to]')].map((i) => [i.dataset.to, toUsd(i.value || '0')]).filter(([, v]) => v > 0n);
    try {
      const r = await gasless(w, ADDR.pharaday, appI.encodeFunctionData('payday', [BigInt(spaceId), rows.map((x) => x[0]), rows.map((x) => x[1])]), (t) => status(st, t));
      if (Number(BigInt(r.receipt.status)) !== 1) throw new Error('Failed on-chain ' + txLink(r.hash));
      status(st, `Paid ${rows.length} people and recharged everyone.`, 'good');
      $('#pout').innerHTML = receiptCard(r, 'Payday with zero gas');
    } catch (e) { status(st, esc(e.message), 'bad'); }
  };
}

async function spaceMembers(spaceId, payer, invites, inviteState) {
  // Members = whoever used this payer's invite links (found on-chain), still in this space.
  let changed = false;
  if (invites.some((x, i) => !inviteState[i] && !x.member && x.addedBlock == null)) {
    // old records without addedBlock: one chunked scan of Joined logs for this space
    const head = BigInt(await rpc('eth_blockNumber'));
    const sp = '0x' + spaceId.toString(16).padStart(64, '0');
    const logs = await getLogsRange({ address: ADDR.pharaday, topics: [appI.getEvent('Joined').topicHash, sp] }, ADDR.deployBlock, head).catch(() => []);
    for (const l of logs) {
      const e = appI.parseLog(l);
      const inv = invites.find((x) => x.addr.toLowerCase() === e.args.inviteKey.toLowerCase());
      if (inv) { inv.member = getAddress(e.args.member); changed = true; }
    }
  }
  for (let i = 0; i < invites.length; i++) {
    if (inviteState[i] || invites[i].member) continue;
    const found = await findInviteUse(invites[i].addr, invites[i].addedBlock ?? ADDR.deployBlock).catch(() => null);
    if (found) { invites[i].member = found.member; changed = true; }
  }
  if (changed) store.set('invites:' + payer, invites);
  const all = [...new Set(invites.map((x) => x.member).filter(Boolean))];
  const still = await Promise.all(all.map((a) => readApp('members', [a]).then(([x]) => x === spaceId)));
  return all.filter((_, i) => still[i]);
}

function createSpacePage(w) {
  render(`<form class="card" id="cs">
    <h2>Open your payer space</h2>
    <p class="muted">The people you invite get these limits. Pharaday's own caps apply on top.</p>
    <label>Free sends per person per period <input id="sends" type="number" min="1" max="100" value="20"></label>
    <label>Most tUSD per send <input id="max" type="number" min="1" value="500"></label>
    <button class="primary">Open space</button><div class="status" id="st"></div>
  </form>`);
  $('#cs').onsubmit = async (ev) => {
    ev.preventDefault();
    const st = $('#st');
    try {
      const data = appI.encodeFunctionData('createSpace', [Number($('#sends').value), toUsd($('#max').value), 2_000_000_000_000_000n]);
      const r = await gasless(w, ADDR.pharaday, data, (t) => status(st, t));
      const ev2 = parseLogs(r.logs).find((e) => e.name === 'SpaceCreated');
      if (!ev2) throw new Error('No space was created. ' + txLink(r.hash));
      store.set('space:' + w.address, String(ev2.args.space));
      pay();
    } catch (e) { status(st, esc(e.message), 'bad'); }
  };
}

// ------------------------------------------------------------------ router
async function route() {
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  try {
    if (parts[0] === 'join' && parts[1] && parts[2]) return await join(BigInt(parts[1]), parts[2]);
    if (parts[0] === 'wallet') return await wallet();
    if (parts[0] === 'pay') return await pay();
    if (parts[0] === 'stats') return await statsPage(render);
    if (parts[0] === 'rattle') return await rattlePage(render);
    if (parts[0] === 'people' && parts[1]) return await peoplePage(render, BigInt(parts[1]));
    if (parts[0] === 'feedback') return await feedback();
    return home();
  } catch (e) {
    render(`<div class="card bad"><h2>Something went wrong</h2><p>${esc(explain(e))}</p><button onclick="location.reload()">Try again</button></div>`);
  }
}
window.addEventListener('hashchange', route);
route();

// ------------------------------------------------------------------ feedback (sent gasless, public on-chain)
async function feedback() {
  const roles = ['member', 'payer'].filter(hasKey);
  if (!roles.length) {
    return render(`<section class="card"><h2>Feedback</h2>
      <p>Feedback is signed by your Pharaday account and sent with zero gas, so it can't be faked.
      You need an invite link (or a payer account) first.</p>
      <p>No account? Tell us on <a href="https://github.com/Bigmanmarsh/pharaday/issues/new" target="_blank" rel="noopener">GitHub</a>.</p>
      <a class="button" href="#/stats">Read what others said</a></section>`);
  }
  const role = roles.length === 2 && location.hash.includes('payer') ? 'payer' : roles[0];
  const w = await getWallet(role, { title: `Enter your ${role} PIN to sign your feedback` });
  const mySpace = role === 'payer' ? store.get('space:' + w.address, null) : null;
  render(`<form class="card" id="fb">
    <h2>Tell us how it went</h2>
    <p class="muted">As <b>${role}</b> ${short(w.address)}${roles.length === 2 ? ` · <a href="#/feedback${role === 'payer' ? '' : '/payer'}">switch to ${role === 'payer' ? 'member' : 'payer'}</a>` : ''}.
    Sent with zero gas. <b>It is public forever on the chain</b>: don't write your name, phone or bank details.</p>
    <label>How was it?</label>
    <div class="row" id="rate">${[1, 2, 3, 4, 5].map((n) => `<label class="star"><input type="radio" name="r" value="${n}" ${n === 5 ? 'checked' : ''}> ${n}★</label>`).join('')}</div>
    <label>What kind of note?</label>
    <select id="kind">${KINDS.map((k, i) => `<option value="${i}">${k}</option>`).join('')}</select>
    <p class="muted" id="hint"></p>
    <textarea id="text" maxlength="500" rows="5" required placeholder="Write here…"></textarea>
    <div class="muted"><span id="count">0</span>/500</div>
    <button class="primary">Send feedback with zero gas</button>
    <div class="status" id="st"></div><div id="out"></div>
  </form>`);
  const hints = ['What went wrong? Which step, what did you see?', 'What should we add or change?', 'What did you like?',
    'What would you need before using this with real money? (e.g. cash-out to bank, more free sends, phone app, a payer you trust)'];
  const setHint = () => { $('#hint').textContent = hints[Number($('#kind').value)]; };
  $('#kind').onchange = setHint; setHint();
  $('#text').oninput = () => { $('#count').textContent = new TextEncoder().encode($('#text').value).length; };
  $('#fb').onsubmit = async (ev) => {
    ev.preventDefault();
    const st = $('#st');
    const text = $('#text').value.trim();
    if (!text || new TextEncoder().encode(text).length > 500) return status(st, 'Write 1–500 characters.', 'bad');
    const rating = Number(document.querySelector('input[name=r]:checked').value);
    try {
      const r = await gasless(w, FEEDBACK, fbI.encodeFunctionData('leave', [rating, Number($('#kind').value), text, BigInt(mySpace || 0)]), (t) => status(st, t));
      if (Number(BigInt(r.receipt.status)) !== 1) throw new Error('Failed on-chain ' + txLink(r.hash));
      status(st, 'Thank you! It is on the public feedback list now.', 'good');
      $('#out').innerHTML = receiptCard(r, 'Feedback sent with zero gas') + '<a class="button" href="#/stats">See all feedback</a>';
    } catch (e) { status(st, esc(e.message), 'bad'); }
  };
}
