import { Wallet, getAddress, isAddress } from 'ethers';
import { ATLANTIC } from '@pharaday/sdk';
import {
  ADDR, EXPLORER, appI, usdI, REASONS, usd, toUsd, readApp, usdBalance, isActivated, gasless, parseLogs,
  activate, inviteSignature, explain, findInviteUse, getLogsRange, rpc,
} from './chain.js';
import { hasKey, keyAddress, unlocked, createKey, unlock, store, makeBackup, readBackup, restoreBackup, revealKey, importKey } from './keys.js';
import { statsPage, rattlePage, peoplePage } from './pages.js';
import { FEEDBACK, fbI, KINDS, tusdHistory, loadChain } from './data.js';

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
    ${confirm ? '<p class="muted">Already have an account from another browser? <a href="#/restore">Restore it</a> instead.</p>' : ''}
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
    <p class="muted">New phone or browser? <a href="#/restore">Restore your account</a>.</p>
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
    const w = await getWallet('member', { create: true, title: hasKey('member') ? 'Enter the PIN of the wallet on this device' : 'Set a PIN for your wallet' });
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
    It looks like <code>…/#/join/1/0x…</code></p>
    <p>Used Pharaday in another browser? <a class="button" href="#/restore">Restore from a backup</a></p></div>`);
  }
  const w = await getWallet('member');
  render('<div class="card">Loading your wallet…</div>');
  const known = store.get('mspace:' + w.address, null);
  const [m, [sendsLeft], bal, sKnown] = await Promise.all([readApp('members', [w.address]), readApp('chargeLeft', [w.address]), usdBalance(w.address),
    known ? readApp('spaces', [BigInt(known)]) : null]);
  if (m.space === 0n) return render(`<div class="card"><h2>Not a member</h2><p>${addrLink(w.address)} isn't in a space (removed, or left), so nobody pays your gas right now.</p>
    <p>Your tUSD is still yours: <b>${usd(bal)} tUSD</b>. Ask a payer for a new invite to send it with zero gas again.</p></div>`);
  const s = known && BigInt(known) === m.space ? sKnown : await readApp('spaces', [m.space]);
  store.set('mspace:' + w.address, String(m.space));
  const history = tusdHistory(w.address); // after the main reads, so its big log batch never delays them
  history.catch(() => {});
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
    ${sendsLeft === 0n ? '<p class="warn">No free sends left this period. They come back on the next payday.</p>' : ''}
    <div class="status" id="st"></div><div id="out"></div>
  </form>
  <section class="card"><h3>History</h3><div id="hist" class="muted">Loading…</div></section>
  ${backupCard('member')}`);
  wireBackup('member');
  $('#copy').onclick = () => navigator.clipboard.writeText(w.address);
  $('#send').onsubmit = async (ev) => {
    ev.preventDefault();
    const st = $('#st');
    const to = $('#to').value.trim();
    if (!isAddress(to)) return status(st, 'That is not a valid address.', 'bad');
    if ([ADDR.pharaday, ADDR.dollar, FEEDBACK].some((x) => x.toLowerCase() === to.toLowerCase())) return status(st, 'That is a Pharaday contract, not a person. Money sent there would be stuck.', 'bad');
    if (to.toLowerCase() === w.address.toLowerCase()) return status(st, 'That is your own address.', 'bad');
    let amount;
    try { amount = toUsd($('#amt').value); } catch { return status(st, 'Use a plain amount like 25 or 12.50.', 'bad'); }
    if (amount <= 0n) return status(st, 'Enter an amount above 0.', 'bad');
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
  history.then((h) => {
    $('#hist').innerHTML = h.length ? h.slice(0, 30).map((x) => `<div class="hrow">${x.from === w.address ? '↑ sent' : x.from === s.admin ? '↓ payday' : '↓ got'} <b>${usd(x.amount)} tUSD</b> ${x.from === w.address ? 'to ' + short(x.to) : 'from ' + short(x.from)} · ${txLink(x.hash, 'tx')}</div>`).join('') : 'Nothing yet. Payday money and sends show up here.';
  }).catch(() => { $('#hist').textContent = 'Could not load history right now.'; });
}

// ------------------------------------------------------------------ payer
async function pay() {
  const w = await getWallet('payer', { create: true, title: hasKey('payer') ? 'Enter your payer PIN' : 'Set a PIN for your payer account' });
  render('<div class="card">Loading…</div>');
  // activation never goes away, so remember it and skip the check next time
  if (!store.get('activated:' + w.address, false) && !(await isActivated(w.address))) {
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
        else status(st, 'Activation is taking long. Reload this page in a minute.', 'bad');
      } catch (e) { status(st, esc(e.message), 'bad'); }
    };
    return;
  }
  store.set('activated:' + w.address, true);
  let spaceId = store.get('space:' + w.address, null);
  if (!spaceId) {
    spaceId = await findMySpace(w.address);
    if (spaceId) store.set('space:' + w.address, spaceId);
    else return createSpacePage(w);
  }
  const sid = BigInt(spaceId);
  const KEY = 'invites:' + w.address;
  const invites = store.get(KEY, []);
  const save = () => {
    const saved = store.get(KEY, []);
    for (const s of saved) if (!invites.some((i) => i.addr === s.addr)) invites.push(s);
    store.set(KEY, invites);
  };
  // All reads at once: the SDK sends them as one batch (one round trip).
  // open = this link can still be used (on-chain inviteSpace still points at our space)
  const isIn = (a) => readApp('members', [a]).then(([x]) => x === sid).catch(() => true);
  const [s, bal, open, inKnown] = await Promise.all([
    readApp('spaces', [sid]), usdBalance(w.address),
    Promise.all(invites.map((i) => (i.revoked || i.member ? false : readApp('inviteSpace', [i.addr]).then(([x]) => x !== 0n).catch(() => true)))),
    Promise.all(invites.map((i) => (i.member ? isIn(i.member) : null))),
  ]);
  const hadMember = invites.map((i) => Boolean(i.member));
  await resolveMembers(sid, invites, open); // only for links used since last time (sequential search, rare)
  await addChainMembers(sid, invites).catch(() => {}); // people who joined via links made on another device
  save();
  const inSpace = await Promise.all(invites.map((i, k) => (hadMember[k] ? inKnown[k] : i.member ? isIn(i.member) : false)));
  const link = (i) => `${location.origin}/#/join/${spaceId}/${i.pk}`;
  const nameOf = (i) => (i.name ? esc(i.name) : '<span class="muted">no nickname</span>');
  const when = (t) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const waiting = invites.map((x, k) => ({ x, k })).filter(({ k }) => open[k]);
  const people = invites.map((x, k) => ({ x, k })).filter(({ x }) => x.member);
  const current = people.filter(({ k }) => inSpace[k]);
  const other = invites.map((x, k) => ({ x, k })).filter(({ x, k }) => !open[k] && !x.member);
  const approved = s.seats !== 0n;

  render(`
  <section class="card">
    <h2>Your space #${spaceId}</h2>
    ${approved ? `<p class="good">Approved for ${s.seats} people · ${s.memberCount} joined.</p>`
      : `<p class="warn"><b>Waiting for approval.</b> Invite links won't work yet. Send your space number <b>#${spaceId}</b> to the Pharaday team.</p>`}
    <p><a class="button primary" href="#/people/${spaceId}">See my people: payments, gas covered, feedback</a></p>
    <div class="muted">${s.sendsPerPeriod} free sends each per period · max ${usd(s.maxPerSend)} tUSD per send · period ${s.period} · payer ${addrLink(w.address)}</div>
  </section>
  <section class="card">
    <h3>Test dollars to pay with</h3>
    <div class="big">${usd(bal)} <span class="unit">tUSD</span></div>
    <button id="drip">Get 10,000 test dollars (no value)</button><div class="status" id="dst"></div>
  </section>
  <section class="card">
    <h3>Invite someone</h3>
    <div class="row"><input id="nick" maxlength="40" placeholder="Their nickname, e.g. Tolu"><button class="primary" id="mk">Make invite link</button></div>
    <p class="muted">One link = one person. Nicknames are private: they stay on this device and in your backup code.</p>
    <div class="status" id="ist"></div>
    <h4>Links waiting to be used (${waiting.length})</h4>
    ${waiting.map(({ x, k }) => `<div class="hrow inv">
      <div><b>${nameOf(x)}</b> · ${x.copiedAt ? `<span class="good">copied ${when(x.copiedAt)}</span>` : '<span class="warn">not copied yet</span>'} · not used yet</div>
      <div class="row"><button class="link" data-copy="${k}">copy link</button>${navigator.share ? ` <button class="link" data-share="${k}">share</button>` : ''} <button class="link bad" data-cancel="${k}">cancel link</button></div>
    </div>`).join('') || '<p class="muted">None. Make one above.</p>'}
    ${other.length ? `<p class="muted">${other.length} cancelled or used link${other.length > 1 ? 's' : ''} (not shown).</p>` : ''}
  </section>
  <section class="card">
    <h3>My people (${current.length})</h3>
    ${people.length ? people.map(({ x, k }) => `<div class="hrow person ${inSpace[k] ? '' : 'gone'}">
      <input class="nick" data-name="${k}" value="${esc(x.name || '')}" placeholder="add a nickname" maxlength="40">
      <span>${addrLink(x.member)}</span>
      <span>${inSpace[k] ? '<span class="good">in your space</span>' : '<span class="muted">removed / left</span>'}</span>
      ${inSpace[k] ? `<button class="link bad" data-remove="${k}">remove</button>` : ''}
    </div>`).join('') : '<p class="muted">Nobody has joined yet.</p>'}
    <p class="muted">Remove = you stop paying their gas. They keep the tUSD they already have, but can't send from your space anymore.</p>
    <div class="status" id="rst"></div>
  </section>
  <form class="card" id="payday">
    <h3>Payday</h3>
    ${current.length ? `<div class="row"><input id="same" type="number" min="0" step="0.01" placeholder="Same amount for everyone" style="max-width:14em"><button type="button" id="fill">Fill everyone</button></div>` : ''}
    ${current.length ? current.map(({ x }) => `<div class="row"><span style="flex:1"><b>${nameOf(x)}</b> · ${addrLink(x.member)}</span><input data-to="${x.member}" type="number" min="0" step="0.01" placeholder="tUSD" style="max-width:8em"></div>`).join('') : '<p class="muted">No members yet.</p>'}
    <button class="primary" ${current.length ? '' : 'disabled'}>Pay and recharge everyone</button>
    <div class="muted" id="ptotal"></div>
    <div class="status" id="pst"></div><div id="pout"></div>
  </form>
  ${backupCard('payer')}`);
  wireBackup('payer');

  // invites
  document.querySelectorAll('[data-copy]').forEach((b) => { b.onclick = async () => {
    const i = invites[b.dataset.copy];
    await navigator.clipboard.writeText(link(i)).catch(() => {});
    i.copiedAt = Date.now(); save();
    b.textContent = 'copied ✓';
    b.closest('.inv').querySelector('.warn, .good').outerHTML = `<span class="good">copied ${when(i.copiedAt)}</span>`;
  }; });
  document.querySelectorAll('[data-share]').forEach((b) => { b.onclick = async () => {
    const i = invites[b.dataset.share];
    try {
      await navigator.share({ title: 'Pharaday invite', text: `${i.name ? i.name + ', here' : 'Here'} is your Pharaday invite (test dollars, zero gas). Open it and set a PIN:`, url: link(i) });
      i.copiedAt = Date.now(); save(); pay();
    } catch { /* closed */ }
  }; });
  document.querySelectorAll('[data-cancel]').forEach((b) => { b.onclick = async () => {
    if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'tap again to cancel'; return; }
    const i = invites[b.dataset.cancel];
    const st = $('#ist');
    try {
      const r = await gasless(w, ADDR.pharaday, appI.encodeFunctionData('revokeInvite', [sid, i.addr]), (t) => status(st, t));
      if (Number(BigInt(r.receipt.status)) !== 1) throw new Error('Failed on-chain ' + txLink(r.hash));
      i.revoked = true; save(); pay();
    } catch (e) { status(st, esc(e.message), 'bad'); }
  }; });
  $('#mk').onclick = async () => {
    const st = $('#ist');
    if ($('#mk').disabled) return;
    busy($('#mk'), true);
    const fresh = Wallet.createRandom();
    try {
      const r = await gasless(w, ADDR.pharaday, appI.encodeFunctionData('addInvites', [sid, [fresh.address]]), (t) => status(st, t));
      if (Number(BigInt(r.receipt.status)) !== 1) throw new Error('Failed on-chain ' + txLink(r.hash));
      invites.push({ pk: fresh.privateKey, addr: fresh.address, addedBlock: Number(BigInt(r.receipt.blockNumber)), name: $('#nick').value.trim().slice(0, 40), madeAt: Date.now() });
      save(); pay();
    } catch (e) { status(st, esc(e.message), 'bad'); busy($('#mk'), false); }
  };

  // people
  document.querySelectorAll('[data-name]').forEach((inp) => { inp.onchange = () => { invites[inp.dataset.name].name = inp.value.trim().slice(0, 40); save(); }; });
  document.querySelectorAll('[data-remove]').forEach((b) => { b.onclick = async () => {
    const i = invites[b.dataset.remove];
    if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = `tap again to remove ${i.name || short(i.member)}`; return; }
    const st = $('#rst');
    try {
      const r = await gasless(w, ADDR.pharaday, appI.encodeFunctionData('removeMember', [sid, i.member]), (t) => status(st, t));
      if (Number(BigInt(r.receipt.status)) !== 1) throw new Error('Failed on-chain ' + txLink(r.hash));
      pay();
    } catch (e) { status(st, esc(e.message), 'bad'); }
  }; });

  // payday
  const total = () => {
    let sum = 0n;
    try { sum = [...document.querySelectorAll('[data-to]')].reduce((a, i) => a + toUsd(i.value || '0'), 0n); } catch { /* bad number: form check catches it */ }
    const el = $('#ptotal');
    if (el) el.innerHTML = sum > 0n ? `Total ${usd(sum)} tUSD${sum > bal ? ' · <span class="bad">more than you have</span>' : ''}` : '';
  };
  document.querySelectorAll('[data-to]').forEach((i) => { i.oninput = total; });
  if ($('#fill')) $('#fill').onclick = () => { document.querySelectorAll('[data-to]').forEach((i) => { i.value = $('#same').value; }); total(); };
  $('#drip').onclick = async () => {
    const st = $('#dst');
    busy($('#drip'), true);
    try {
      const r = await gasless(w, ADDR.dollar, usdI.encodeFunctionData('drip'), (t) => status(st, t));
      status(st, 'Done. ' + txLink(r.hash), 'good');
      setTimeout(pay, 1500);
    } catch (e) { status(st, esc(e.message), 'bad'); busy($('#drip'), false); }
  };
  $('#payday').onsubmit = async (ev) => {
    ev.preventDefault();
    const st = $('#pst');
    const pbtn = $('#payday button.primary');
    busy(pbtn, true);
    let rows;
    try { rows = [...document.querySelectorAll('[data-to]')].map((i) => [i.dataset.to, toUsd(i.value || '0')]).filter(([, v]) => v > 0n); }
    catch { busy(pbtn, false); return status(st, 'Use plain amounts like 25 or 12.50.', 'bad'); }
    try {
      const r = await gasless(w, ADDR.pharaday, appI.encodeFunctionData('payday', [sid, rows.map((x) => x[0]), rows.map((x) => x[1])]), (t) => status(st, t));
      if (Number(BigInt(r.receipt.status)) !== 1) throw new Error('Failed on-chain ' + txLink(r.hash));
      status(st, `Paid ${rows.length} people and recharged everyone.`, 'good');
      $('#pout').innerHTML = receiptCard(r, 'Payday with zero gas');
    } catch (e) { status(st, esc(e.message), 'bad'); }
    busy(pbtn, false);
  };
}

/** The newest space this address is the payer of, read from the contract (spaces are few). */
async function findMySpace(address) {
  const [n] = await readApp('spaceCount', []);
  const ids = Array.from({ length: Number(n) }, (_, i) => BigInt(i + 1));
  const all = await Promise.all(ids.map((id) => readApp('spaces', [id])));
  for (let i = all.length - 1; i >= 0; i--) if (all[i].admin.toLowerCase() === address.toLowerCase()) return String(ids[i]);
  return null;
}

/** Fill invite.member for links that were used (found on-chain). */
/** Everyone who joined this space, read from the chain, so payday works from any device (not only the one that made the links). */
async function addChainMembers(sid, invites) {
  const data = await loadChain({ wantTx: () => false });
  for (const e of data.events) {
    if (e.type !== 'Joined' || String(e.space) !== String(sid)) continue;
    const m = getAddress(e.member);
    if (invites.some((i) => i.member && i.member.toLowerCase() === m.toLowerCase())) continue;
    const inv = invites.find((i) => i.addr.toLowerCase() === String(e.inviteKey).toLowerCase());
    if (inv) inv.member = m;
    else invites.push({ addr: getAddress(e.inviteKey), member: m, name: '', madeAt: 0, fromChain: true });
  }
}

async function resolveMembers(spaceId, invites, open) {
  if (invites.some((x, i) => !open[i] && !x.member && !x.revoked && x.addedBlock == null)) {
    // old records without addedBlock: one chunked scan of Joined logs for this space
    const head = BigInt(await rpc('eth_blockNumber'));
    const sp = '0x' + spaceId.toString(16).padStart(64, '0');
    const logs = await getLogsRange({ address: ADDR.pharaday, topics: [appI.getEvent('Joined').topicHash, sp] }, ADDR.deployBlock, head).catch(() => []);
    for (const l of logs) {
      const e = appI.parseLog(l);
      const inv = invites.find((x) => x.addr.toLowerCase() === e.args.inviteKey.toLowerCase());
      if (inv) inv.member = getAddress(e.args.member);
    }
  }
  for (let i = 0; i < invites.length; i++) {
    if (open[i] || invites[i].member || invites[i].revoked || invites[i].searched) continue;
    const found = await findInviteUse(invites[i].addr, invites[i].addedBlock ?? ADDR.deployBlock).catch(() => null);
    if (found) invites[i].member = found.member;
    else invites[i].searched = true; // cancelled elsewhere or not found: don't search on every load
  }
}

// ------------------------------------------------------------------ backup / restore
function backupCard(role) {
  return `<section class="card" id="backup">
    <h3>Back up this account</h3>
    <p class="muted">Your account lives only in this browser. Copy a backup code and keep it somewhere safe (notes app, email to yourself).
    To use this account in another browser or phone: open <b>Restore</b> there, paste the code and type your PIN.</p>
    <div class="row"><input id="bpin" type="password" inputmode="numeric" placeholder="Your PIN" autocomplete="off" style="max-width:10em">
      <button id="bmake">Copy backup code</button><button class="link" id="bkey">show private key</button></div>
    <div class="status" id="bst"></div>
    <textarea id="bout" rows="3" readonly hidden></textarea>
  </section>`;
}
function wireBackup(role) {
  const st = $('#bst'), out = $('#bout');
  $('#bmake').onclick = async () => {
    try {
      status(st, 'Making your backup code…');
      const code = await makeBackup(role, $('#bpin').value, (p) => status(st, `Making your backup code… ${Math.round(p * 100)}%`));
      out.hidden = false; out.value = code;
      await navigator.clipboard.writeText(code).catch(() => {});
      status(st, 'Copied. Paste it somewhere safe. It only works with your PIN, but keep it private anyway: a short PIN only slows a thief down.', 'good');
    } catch { status(st, 'Wrong PIN.', 'bad'); }
  };
  $('#bkey').onclick = async () => {
    const b = $('#bkey');
    if (b.dataset.armed !== '1') {
      b.dataset.armed = '1'; b.textContent = 'I understand, show it';
      return status(st, '<b>Careful:</b> the private key IS your account. Anyone who sees it can take everything, no PIN needed. Never send it to anyone, including "support".', 'warn');
    }
    try {
      const pk = await revealKey(role, $('#bpin').value);
      out.hidden = false; out.value = pk;
      status(st, 'This is your private key. You can import it into MetaMask, or paste it into Restore. Don\'t share it.', 'warn');
    } catch { status(st, 'Wrong PIN.', 'bad'); }
  };
}

function restorePage() {
  render(`<form class="card" id="rs">
    <h2>Restore an account</h2>
    <p class="muted">Paste a <b>backup code</b> (starts with PHARADAY1.) or a <b>private key</b> (starts with 0x).</p>
    <textarea id="code" rows="4" required placeholder="PHARADAY1.… or 0x…"></textarea>
    <div id="rolebox" hidden><label>This account is a</label>
      <select id="role"><option value="member">member (I get paid)</option><option value="payer">payer (I pay people)</option></select></div>
    <input id="pin" type="password" inputmode="numeric" minlength="4" maxlength="8" placeholder="PIN" required autocomplete="off">
    <p class="muted" id="pinhint">For a backup code: the PIN you had. For a private key: choose a new PIN.</p>
    <button class="primary">Restore</button>
    <div class="status" id="st"></div>
  </form>`);
  const isKey = () => /^0x[0-9a-fA-F]{64}$/.test($('#code').value.trim());
  $('#code').oninput = () => { $('#rolebox').hidden = !isKey(); };
  $('#rs').onsubmit = async (ev) => {
    ev.preventDefault();
    const st = $('#st');
    const code = $('#code').value.trim();
    const pin = $('#pin').value;
    if (!/^[0-9]{4,8}$/.test(pin)) return status(st, 'The PIN is 4–8 digits.', 'bad');
    try {
      let role, address;
      if (isKey()) { role = $('#role').value; address = new Wallet(code).address; } else ({ role, address } = readBackup(code));
      const here = keyAddress(role);
      if (here && here.toLowerCase() !== address.toLowerCase() && $('#rs').dataset.armed !== '1') {
        $('#rs').dataset.armed = '1';
        return status(st, `This browser already has a different ${role} account (${short(here)}). Restoring replaces it here: back that one up first if you need it. Press Restore again to continue.`, 'warn');
      }
      status(st, 'Restoring…');
      if (isKey()) await importKey(role, code, pin);
      else await restoreBackup(code, pin, (p) => status(st, `Unlocking… ${Math.round(p * 100)}%`));
      status(st, `Restored ${short(address)}.`, 'good');
      setTimeout(() => { location.hash = role === 'payer' ? '#/pay' : '#/wallet'; }, 800);
    } catch (e) { status(st, esc(e.message || 'Could not restore.'), 'bad'); }
  };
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
    const btn = $('#cs button');
    busy(btn, true);
    try {
      const data = appI.encodeFunctionData('createSpace', [Number($('#sends').value), toUsd($('#max').value), 2_000_000_000_000_000n]);
      const r = await gasless(w, ADDR.pharaday, data, (t) => status(st, t));
      const ev2 = parseLogs(r.logs).find((e) => e.name === 'SpaceCreated');
      if (!ev2) throw new Error('No space was created. ' + txLink(r.hash));
      store.set('space:' + w.address, String(ev2.args.space));
      pay();
    } catch (e) { status(st, esc(e.message), 'bad'); busy(btn, false); }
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
    if (parts[0] === 'restore') return restorePage();
    return home();
  } catch (e) {
    render(`<div class="card bad"><h2>Something went wrong</h2><p>${esc(explain(e))}</p><button onclick="location.reload()">Try again</button></div>`);
  }
}
window.addEventListener('hashchange', route);
// open the connection to the RPC now (the first request costs ~1 s of setup), outside the app's request queue
fetch(ATLANTIC.rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":0,"method":"eth_chainId","params":[]}' }).catch(() => {});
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
    const btn = $('#fb button.primary');
    busy(btn, true);
    try {
      const r = await gasless(w, FEEDBACK, fbI.encodeFunctionData('leave', [rating, Number($('#kind').value), text, BigInt(mySpace || 0)]), (t) => status(st, t));
      if (Number(BigInt(r.receipt.status)) !== 1) throw new Error('Failed on-chain ' + txLink(r.hash));
      status(st, 'Thank you! It is on the public feedback list now.', 'good');
      $('#out').innerHTML = receiptCard(r, 'Feedback sent with zero gas') + '<a class="button" href="#/stats">See all feedback</a>';
    } catch (e) { status(st, esc(e.message), 'bad'); busy(btn, false); }
  };
}
