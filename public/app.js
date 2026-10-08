(() => {
  'use strict';

  /* ------------------------------------------------------------------ helpers */
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const SUIT = { S: '♠', H: '♥', D: '♦', C: '♣' };
  const SUIT_NAME = { S: 'spades', H: 'hearts', D: 'diamonds', C: 'clubs' };
  const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
  const HAND_SUIT_ORDER = ['S', 'H', 'C', 'D'];
  const REACTIONS = ['😂', '👏', '🔥', '😮', '😭', '🤔', '😎', '👀', '💀', '🎉', '❤️', '🙏'];
  const EMOJI_GRID = ['😀', '😂', '🤣', '😊', '😍', '😎', '🤩', '🥳', '😅', '😉', '🙃', '🤔', '🤨', '😏', '😬', '😮', '😱', '😭', '😤', '😡', '🥲', '😴', '🤯', '🫡',
    '👍', '👎', '👏', '🙌', '🙏', '💪', '🤝', '👀', '🔥', '💯', '✨', '🎉', '❤️', '💔', '💀', '☠️', '🃏', '♠️', '♥️', '♦️', '♣️', '👑', '🏆', '🍀'];
  const isRed = (s) => s === 'H' || s === 'D';
  const rankOf = (c) => c.slice(0, -1);
  const suitOf = (c) => c.slice(-1);
  const rankVal = (c) => RANKS.indexOf(rankOf(c));
  const avatarColor = (seat) => `hsl(${(seat * 47 + 158) % 360} 46% 36%)`;
  const initial = (name) => (name.trim()[0] || '?').toUpperCase();
  const isDesktop = () => window.matchMedia('(min-width: 1024px)').matches;
  const isMobile = () => window.matchMedia('(max-width: 760px)').matches;
  const MAX_SEATS = 8, MIN_SEATS = 2;

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
  };
  const loadSession = () => { try { return JSON.parse(store.get('kachuful.session') || 'null'); } catch { return null; } };
  const saveSession = (s) => store.set('kachuful.session', JSON.stringify(s));
  const clearSession = () => store.del('kachuful.session');

  function roundPlan(n, style) {
    const max = Math.min(13, Math.floor(52 / n));
    const down = []; for (let c = max; c >= 1; c--) down.push(c);
    const up = down.slice().reverse();
    return style === 'up' ? up : style === 'updown' ? up.concat(down.slice(1)) : down;
  }

  /* -------------------------------------------------------------------- state */
  const S = {
    session: null, view: null, lastV: '', lastPs: '', timer: null, failures: 0,
    hold: null, seenTrick: 0, seenReact: 0, seenChat: 0, unread: 0, chatOpen: false,
    sel: null, drawn: new Set(), busy: false, size: 6, peekTimer: null, chatRenderedId: -1,
    xferTimer: null, game: 'kachuful', handSort: store.get('kachuful.sort') || 'suit', lastChange: Date.now(), hiddenSince: 0, trackOpen: true, titleBase: document.title,
  };

  /* ---------------------------------------------------------------- api layer */
  async function api(path, { method = 'GET', body } = {}) {
    let res;
    try {
      res = await fetch(path, {
        method, cache: 'no-store',
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      const e = new Error('Can’t reach the server. Check your connection.');
      e.network = true; throw e;
    }
    let data = {};
    try { data = await res.json(); } catch { /* non-JSON */ }
    if (!res.ok) { const e = new Error(data.error || 'Request failed.'); e.status = res.status; throw e; }
    return data;
  }

  /* -------------------------------------------------------------------- toast */
  let toastTimer;
  function toast(msg, isErr = false) {
    const t = $('#toast');
    t.textContent = msg; t.className = 'toast' + (isErr ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), isErr ? 4200 : 2200);
  }

  async function copyText(text, okMsg = 'Copied') {
    try { await navigator.clipboard.writeText(text); toast(okMsg); }
    catch {
      const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast(okMsg); } catch { toast('Copy failed. Select the text manually.', true); }
      ta.remove();
    }
  }

  /* ---------------------------------------------------------------- landing */
  function showLanding() {
    clearTimeout(S.timer); S.timer = null;
    $('#room').classList.add('hidden'); $('#landing').classList.remove('hidden');
    closeModal(); hideOverlay(); closeChat();
    document.title = S.titleBase;
    if (location.pathname !== '/') history.replaceState({}, '', '/');
    renderResume();
  }

  function renderResume() {
    const box = $('#resume'); const s = loadSession();
    if (!s) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    box.innerHTML = `<div>You’re still seated at table <strong>${esc(s.code)}</strong>${s.name ? ` as ${esc(s.name)}` : ''}. Rejoin to carry on playing.</div>
      <div style="display:flex;gap:8px"><button class="btn primary small" id="resumeBtn" type="button">Rejoin game</button>
      <button class="btn ghost small" id="forgetBtn" type="button">Forget seat</button></div>`;
    $('#resumeBtn').onclick = () => enterRoom(s);
    $('#forgetBtn').onclick = () => { clearSession(); renderResume(); };
  }

  function needName() {
    const name = $('#name').value.replace(/\s+/g, ' ').trim();
    if (!name) { $('#name').focus(); toast('Enter a player name first.', true); return null; }
    store.set('kachuful.name', name);
    return name;
  }

  function setBusy(form, busy) { $$('button', form).forEach((b) => { b.disabled = busy; }); }

  function initLanding() {
    $('#name').value = store.get('kachuful.name') || '';
    const m = location.pathname.match(/^\/room\/([A-Za-z0-9]+)/);
    if (m) $('#code').value = m[1].toUpperCase();
    $('#sizeOut').textContent = S.size;
    const sync = () => { $('#sizeOut').textContent = S.size; $('#sizeDown').disabled = S.size <= MIN_SEATS; $('#sizeUp').disabled = S.size >= MAX_SEATS; };
    $('#sizeDown').onclick = () => { S.size = Math.max(MIN_SEATS, S.size - 1); sync(); };
    $('#sizeUp').onclick = () => { S.size = Math.min(MAX_SEATS, S.size + 1); sync(); };
    sync();
    $('#openRules').onclick = () => openRules('kachuful');
    $('#openPokerRules').onclick = () => openRules('poker');
    $$('[data-pickgame]').forEach((b) => {
      b.onclick = () => { S.game = b.dataset.pickgame; $$('[data-pickgame]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); };
    });
    $$('.code-input').forEach((i) => i.addEventListener('input', () => { i.value = i.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); }));

    $('#joinForm').onsubmit = async (e) => {
      e.preventDefault();
      const name = needName(); if (!name) return;
      const code = $('#code').value.trim();
      if (code.length < 4) { $('#code').focus(); toast('Enter the room code your host shared.', true); return; }
      setBusy(e.target, true);
      try {
        const r = await api('/api/join', { method: 'POST', body: { code, name } });
        enterRoom({ ...r, name });
      } catch (err) { toast(err.message, true); } finally { setBusy(e.target, false); }
    };

    $('#createForm').onsubmit = async (e) => {
      e.preventDefault();
      const name = needName(); if (!name) return;
      setBusy(e.target, true);
      try {
        const r = await api('/api/create', { method: 'POST', body: { name, game: S.game, settings: { maxPlayers: S.size } } });
        enterRoom({ ...r, name });
      } catch (err) { toast(err.message, true); } finally { setBusy(e.target, false); }
    };

    $('#transferForm').onsubmit = async (e) => {
      e.preventDefault();
      const transferCode = $('#xfer').value.trim();
      if (transferCode.length < 4) { $('#xfer').focus(); toast('Enter the transfer code from your other device.', true); return; }
      setBusy(e.target, true);
      try {
        const r = await api('/api/transfer', { method: 'POST', body: { action: 'redeem', transferCode } });
        if (r.name) store.set('kachuful.name', r.name);
        enterRoom(r);
      } catch (err) { toast(err.message, true); } finally { setBusy(e.target, false); }
    };
  }

  /* --------------------------------------------------------------- entering */
  function enterRoom(session) {
    S.session = { code: session.code, pid: session.pid, token: session.token, name: session.name };
    saveSession(S.session);
    Object.assign(S, { view: null, lastV: '', lastPs: '', failures: 0, hold: null, seenTrick: 0, seenReact: 0, seenChat: 0, unread: 0, sel: null, chatRenderedId: -1, drawn: new Set() });
    $('#landing').classList.add('hidden'); $('#room').classList.remove('hidden');
    $('#roomCode').textContent = S.session.code;
    $('#lobbyView').classList.add('hidden'); $('#gameView').classList.add('hidden');
    $('#chatList').innerHTML = ''; updateBadge();
    if (location.pathname !== `/room/${S.session.code}`) history.pushState({}, '', `/room/${S.session.code}`);
    window.scrollTo(0, 0);
    poll();
  }

  function fatal(msg) {
    toast(msg, true);
    clearSession(); S.session = null; S.view = null;
    showLanding();
  }

  /* ----------------------------------------------------------------- polling */
  function schedule(ms) { clearTimeout(S.timer); S.timer = setTimeout(poll, ms); }

  async function poll() {
    if (!S.session) return;
    try {
      const q = new URLSearchParams({ code: S.session.code, pid: S.session.pid, token: S.session.token, v: S.lastV, ps: S.lastPs });
      const d = await api('/api/state?' + q);
      S.failures = 0; setBanner(null);
      applyView(d);
    } catch (e) {
      if (e.status === 401 || e.status === 404) return fatal(e.status === 404 ? 'That table was closed, has expired, or doesn’t exist.' : e.message);
      S.failures++;
      if (S.failures >= 2) setBanner('Reconnecting to the table…');
    }
    schedule(pollDelay());
  }

  // Fast while the table is live; backs off when nothing changes or the tab is hidden.
  // Any change, action or return to the tab snaps it back to fast.
  function pollDelay() {
    if (S.failures) return Math.min(1200 * (S.failures + 1), 7000);
    if (document.hidden) return Date.now() - S.hiddenSince > 300000 ? 30000 : 10000;
    const idle = Date.now() - S.lastChange;
    return idle > 90000 ? 5000 : idle > 20000 ? 2500 : 1300;
  }

  function setBanner(msg) {
    const b = $('#banner');
    if (!msg) { b.classList.add('hidden'); return; }
    b.textContent = msg; b.classList.remove('hidden');
  }

  async function act(body, { quiet = false } = {}) {
    if (!S.session) return null;
    try {
      const d = await api('/api/action', { method: 'POST', body: { code: S.session.code, pid: S.session.pid, token: S.session.token, ...body } });
      if (d.closed) { toast('Table closed.'); clearSession(); S.session = null; S.view = null; showLanding(); return d; }
      S.lastChange = Date.now();
      applyView(d); schedule(1300);
      return d;
    } catch (e) {
      if (e.status === 401) { fatal(e.message); return null; }
      if (!quiet || e.status !== 429) toast(e.message, true);
      schedule(300);
      return null;
    }
  }

  /* --------------------------------------------------------------- applyView */
  function applyView(d) {
    if (d.unchanged) return;
    d._recv = Date.now();
    S.lastChange = Date.now();
    const first = S.view === null;
    const prev = S.view;
    S.view = d; S.lastV = d.v; S.lastPs = d.ps;

    // trick that just completed: hold it on the table briefly so everyone sees who won
    if (d.lastTrick) {
      if (!first && d.lastTrick.id > S.seenTrick) {
        S.hold = { until: Date.now() + 1700, trick: d.lastTrick };
        setTimeout(render, 1750);
      }
      S.seenTrick = Math.max(S.seenTrick, d.lastTrick.id);
    }
    // floating emoji reactions
    for (const r of d.reactions) {
      if (r.id <= S.seenReact) continue;
      if (!first && d.serverTime - r.t < 7000) {
        const p = d.players.find((x) => x.id === r.pid);
        floater(r.emoji, p ? p.name : '');
      }
    }
    S.seenReact = Math.max(S.seenReact, ...d.reactions.map((r) => r.id), 0);
    // chat unread + peek
    const fresh = d.chat.filter((m) => m.id > S.seenChat);
    if (!first) {
      for (const m of fresh) {
        if (m.sys || m.pid === d.me?.id) continue;
        if (!isDesktop() && !S.chatOpen) { S.unread++; peek(m); }
      }
    }
    S.seenChat = Math.max(S.seenChat, ...d.chat.map((m) => m.id), 0);
    updateBadge();
    // turn alert
    const myTurn = isMyTurn(d);
    const wasMyTurn = prev ? isMyTurn(prev) : false;
    if (myTurn && !wasMyTurn && !first) {
      if (navigator.vibrate) try { navigator.vibrate(90); } catch { /* ignore */ }
      if (document.hidden) document.title = '● Your turn · Kachuful';
    }
    if (!myTurn) S.sel = null;
    render();
  }

  const isMyTurn = (v) => !!v && !!v.me && v.turnSeat !== null && v.turnSeat === v.me.seat && (v.phase === 'bidding' || v.phase === 'playing' || v.phase === 'betting');
  const holding = () => !!S.hold && Date.now() < S.hold.until;

  /* ------------------------------------------------------------------ render */
  function render() {
    const v = S.view; if (!v) return;
    $('#roomCode').textContent = v.code;
    const lobby = v.phase === 'lobby';
    $('#lobbyView').classList.toggle('hidden', !lobby);
    $('#gameView').classList.toggle('hidden', lobby);
    $('#homeBtn').innerHTML = '<span>♠</span> ' + (v.game === 'poker' ? 'Poker' : 'Kachuful');
    $('#table').classList.toggle('pk', v.game === 'poker');
    $('#btnRanks').classList.toggle('hidden', v.game !== 'poker');
    $('#gameView').classList.toggle('pkgame', v.game === 'poker');
    renderRoundInfo(v);
    if (lobby) renderLobby(v); else if (v.game === 'poker') window.KF.poker.renderGame(v); else renderGame(v);
    renderChat(v);
    renderOverlay(v);
    if (!$('#reactBar').childElementCount) buildReactBar();
  }

  function renderRoundInfo(v) {
    const el = $('#roundInfo');
    if (v.game === 'poker' && v.phase !== 'lobby') { window.KF.poker.renderRoundInfo(v, el); return; }
    if (!v.round) { el.innerHTML = `<span>${v.players.length} of ${v.settings.maxPlayers} seated</span>`; return; }
    const t = v.round.trump;
    el.innerHTML = `<span>Round ${v.round.index + 1}<span class="dsk"> of ${v.round.total}</span><span class="mob">/${v.round.total}</span></span><span>${v.round.cards}<span class="dsk"> card${v.round.cards > 1 ? 's' : ''} each</span><span class="mob"> cards</span></span>
      <span class="trump ${isRed(t) ? 'red' : ''}" title="Trump suit"><b>${SUIT[t]}</b> ${SUIT_NAME[t]}<span class="dsk"> trump</span></span>`;
  }

  /* -------- lobby */
  function renderLobby(v) {
    const me = v.me, isHost = me && v.hostId === me.id;
    const hostName = (v.players.find((p) => p.id === v.hostId) || {}).name || 'the host';
    const n = v.players.length;
    const seats = [];
    for (let i = 0; i < v.settings.maxPlayers; i++) {
      const p = v.players[i];
      if (!p) { seats.push(`<li class="seat open"><div class="avatar" style="background:transparent;box-shadow:inset 0 0 0 2px rgba(255,255,255,.2)">+</div><div class="grow"><div class="nm">Open seat</div><div class="sub">Waiting for a friend</div></div></li>`); continue; }
      const you = me && p.id === me.id;
      seats.push(`<li class="seat" data-pid="${esc(p.id)}">
        <div class="avatar" style="background:${avatarColor(p.seat)}">${esc(initial(p.name))}</div>
        <div class="grow"><div class="nm">${esc(p.name)}${you ? ' (you)' : ''}</div><div class="sub">${p.id === v.hostId ? '👑 Host' : p.away ? 'Away' : 'Ready'}</div></div>
        ${isHost && !you ? `<button class="btn ghost small" data-kick="${esc(p.id)}" aria-label="Remove ${esc(p.name)}">Remove</button>` : ''}
      </li>`);
    }
    const poker = v.game === 'poker';
    const plan = roundPlan(Math.max(n, 2), v.settings.roundStyle);
    const maxCards = Math.min(13, Math.floor(52 / Math.max(n, 2)));
    const styleBtn = (key, label) => `<button type="button" data-style="${key}" aria-pressed="${v.settings.roundStyle === key}" ${isHost ? '' : 'disabled'}>${label}</button>`;
    const scoreBtn = (key, label) => `<button type="button" data-scoring="${key}" aria-pressed="${v.settings.scoring === key}" ${isHost ? '' : 'disabled'}>${label}</button>`;
    const bb0 = 2 * Math.max(1, Math.round((v.settings.startingChips || 1000) / 100));
    const chipBtn = (c) => `<button type="button" data-chips="${c}" aria-pressed="${v.settings.startingChips === c}" ${isHost ? '' : 'disabled'}>${c.toLocaleString('en-US')}</button>`;
    const blindBtn = (k, label) => `<button type="button" data-blinds="${k}" aria-pressed="${v.settings.handsPerLevel === k}" ${isHost ? '' : 'disabled'}>${label}</button>`;
    const pokerRows = poker ? `
        <div class="setrow"><span>Starting chips</span>
          <div class="seg">${[500, 1000, 2000, 5000].map(chipBtn).join('')}</div>
          <span class="note">Everyone starts with the same stack. Blinds start at ${bb0 / 2}/${bb0}, so that is ${Math.round((v.settings.startingChips || 1000) / bb0)} big blinds each.</span>
        </div>
        <div class="setrow"><span>Blinds go up</span>
          <div class="seg">${blindBtn(5, 'Every 5 hands')}${blindBtn(10, 'Every 10 hands')}${blindBtn(15, 'Every 15 hands')}${blindBtn(0, 'Never')}</div>
          <span class="note">Texas Hold’em, no-limit, played as a tournament: bust out and you’re eliminated, last player with chips wins.</span>
        </div>` : '';
    const html = `
      <div class="lobby-head">
        <p class="gametag">${poker ? '♥ Texas Hold’em · No-limit tournament' : '♠ Kachuful'}</p>
        <h2>${n < MIN_SEATS ? 'Waiting for players' : 'Table is ready'}</h2>
        <p>Share the code or invite link. The host starts once everyone is seated.</p>
        <div class="codeplate">
          <div class="big" aria-label="Room code ${esc(v.code)}">${esc(v.code)}</div>
          <button class="btn ghost" data-copycode type="button">Copy code</button>
          <button class="btn ghost" data-share type="button">Share invite link</button>
        </div>
      </div>
      <ul class="seats">${seats.join('')}</ul>
      <section class="settings" aria-label="Game settings">
        <h3>${isHost ? 'Game settings' : `Game settings (set by ${esc(hostName)})`}</h3>
        <div class="setrow"><span id="lblSeats">Seats at the table</span>
          <div class="stepper" style="max-width:190px" role="group" aria-labelledby="lblSeats">
            <button type="button" data-seats="-1" ${isHost && v.settings.maxPlayers > Math.max(MIN_SEATS, n) ? '' : 'disabled'} aria-label="Fewer seats">−</button>
            <output>${v.settings.maxPlayers}</output>
            <button type="button" data-seats="1" ${isHost && v.settings.maxPlayers < MAX_SEATS ? '' : 'disabled'} aria-label="More seats">+</button>
          </div>
          <span class="note">Between ${MIN_SEATS} and ${MAX_SEATS} players. You can open more seats any time before the game starts.</span>
        </div>
        ${poker ? pokerRows : `<div class="setrow"><span>Rounds</span>
          <div class="seg">${styleBtn('down', 'Fewer cards each round')}${styleBtn('up', 'More cards each round')}${styleBtn('updown', 'Up, then back down')}</div>
          <span class="note">With ${Math.max(n, 2)} players the biggest hand is ${maxCards} cards. This game would run ${plan.length} rounds: ${plan.join(', ')}.</span>
        </div>
        <div class="setrow"><span>Scoring</span>
          <div class="seg">${scoreBtn('classic', 'Classic')}${scoreBtn('penalty', 'Penalty')}</div>
          <span class="note">${v.settings.scoring === 'classic' ? 'Hit your bid exactly to score 10 plus your bid. Miss and you score nothing.' : 'Hit your bid for 10 plus your bid. Miss and you lose points equal to how far off you were.'}</span>
        </div>`}
      </section>
      <div class="startbar">
        ${isHost
          ? `<button class="btn primary" data-start type="button" ${n < MIN_SEATS ? 'disabled' : ''}>Start game</button>${n < MIN_SEATS ? '<span class="waiting">Need at least 2 players.</span>' : ''}`
          : `<p class="waiting">Waiting for ${esc(hostName)} to start the game…</p>`}
      </div>`;
    const box = $('#lobbyView');
    if (box.dataset.sig !== html) { box.innerHTML = html; box.dataset.sig = html; }
  }

  /* -------- game table */
  function seatGeo(n, mySeat) {
    const mob = isMobile();
    const rx = mob ? 38 : 43, ry = mob ? 45 : 44;
    return (seat) => {
      const k = (seat - mySeat + n) % n;
      const a = Math.PI / 2 + (k * 2 * Math.PI) / n;
      return { x: 50 + rx * Math.cos(a), y: 50 + ry * Math.sin(a), tx: 50 + (mob ? 15 : 17) * Math.cos(a), ty: 50 + (mob ? 14 : 15.5) * Math.sin(a), k };
    };
  }

  function cardHtml(c, cls = '', extra = '', tag = 'div') {
    const s = suitOf(c);
    return `<${tag} class="card ${isRed(s) ? 'red' : ''} ${cls}" ${extra} aria-label="${esc(rankOf(c))} of ${SUIT_NAME[s]}"><span class="r">${esc(rankOf(c))}</span><span class="s">${SUIT[s]}</span><span class="m">${SUIT[s]}</span></${tag}>`;
  }

  function renderGame(v) {
    const n = v.players.length, me = v.me;
    const mySeat = me ? me.seat : 0;
    const geo = seatGeo(n, mySeat);
    const hold = holding();
    const plays = hold ? S.hold.trick.plays : v.trick;
    const winnerPid = hold ? S.hold.trick.winner : null;
    const bySeat = Object.fromEntries(v.players.map((p) => [p.id, p]));
    const trump = v.round ? v.round.trump : 'S';

    let h = `<div class="felt"><div class="felt-mark ${isRed(trump) ? 'red' : ''}">${SUIT[trump]}</div></div>`;

    for (const pl of plays) {
      const p = bySeat[pl.pid]; if (!p) continue;
      const g = geo(p.seat);
      const key = `${v.round.index}:t:${pl.card}`;
      const isNew = !S.drawn.has(key); S.drawn.add(key);
      const rot = ((p.seat * 37) % 15) - 7;
      h += `<div class="slot" style="left:${g.tx}%;top:${g.ty}%;transform:translate(-50%,-50%) rotate(${rot}deg)">${cardHtml(pl.card, `${suitOf(pl.card) === trump ? 'trump' : ''} sm ${isNew && !hold ? 'fresh' : ''} ${winnerPid === pl.pid ? 'winner' : ''}`)}</div>`;
    }
    if (hold) {
      const w = bySeat[winnerPid];
      if (w) h += `<div class="trickbanner">${esc(w.name)} takes the trick</div>`;
    }

    for (const p of v.players) {
      const g = geo(p.seat);
      const isMe = me && p.id === me.id;
      const turn = v.turnSeat === p.seat && !hold;
      const bidTxt = p.bid === null ? '–' : p.bid;
      const justWon = hold && winnerPid === p.id;
      h += `<div class="chip ${isMe ? 'me' : ''} ${turn ? 'turn' : ''} ${p.away ? 'away' : ''} ${justWon ? 'won-trick' : ''}" style="left:${g.x}%;top:${g.y}%" data-pid="${esc(p.id)}" title="${esc(p.name)}: ${p.score} points">
        <div class="avatar" style="background:${avatarColor(p.seat)}">${esc(initial(p.name))}
          ${p.id === v.hostId ? '<span class="tag crown" title="Host">👑</span>' : ''}
          ${v.round && v.round.dealerSeat === p.seat ? '<span class="tag dealer" title="Dealer">D</span>' : ''}
          ${p.away ? '<span class="tag zz">away</span>' : ''}
        </div>
        <div class="nm">${esc(p.name)}${isMe ? ' (you)' : ''}</div>
        <div class="st" title="Bid and tricks won">Bid <b>${bidTxt}</b> · Won <b>${p.won}</b></div>
        <div class="st pts">${p.score} pts</div>
      </div>`;
    }
    const table = $('#table');
    table.innerHTML = h;

    renderStatus(v, hold, winnerPid, bySeat);
    renderHand(v, hold);
    renderTracker(v);
  }

  /* -------- live bid tracker */
  function trackerHtml(v, collapsible) {
    if (!v.round) return '';
    const inPlay = v.phase === 'bidding' || v.phase === 'playing';
    const cards = v.round.cards;
    const played = v.players.reduce((a, p) => a + p.won, 0);
    const allBid = v.players.every((p) => p.bid !== null);
    const diff = v.bidsTotal - cards;
    const total = v.players.reduce((a, p) => a + (p.bid ?? 0), 0);
    const sum = !allBid ? `Bids so far ${total} · ${cards} tricks`
      : `Bids ${total} · ${cards} tricks · ${total > cards ? 'over by ' + (total - cards) : 'under by ' + (cards - total)}`;
    const canKick = !!v.me && v.hostId === v.me.id && v.phase !== 'finished' && v.players.length > 2;
    const rows = v.players.map((p) => {
      const isMe = v.me && p.id === v.me.id;
      let cls = 'wait', label;
      if (p.bid === null) label = v.phase === 'bidding' && v.turnSeat === p.seat ? 'Bidding…' : 'Waiting';
      else {
        const need = p.bid - p.won;
        if (need === 0) { cls = 'ok'; label = p.cardsLeft === 0 ? 'Made it' : 'On target'; }
        else if (need < 0) { cls = 'bad'; label = `Over by ${-need}`; }
        else if (need > p.cardsLeft) { cls = 'bad'; label = 'Can’t make it'; }
        else { cls = 'warn'; label = `Needs ${need} more`; }
      }
      const pct = p.bid ? Math.min(100, Math.round((p.won / p.bid) * 100)) : p.bid === 0 ? 100 : 0;
      return `<li class="trow ${cls} ${isMe ? 'me' : ''}">
        <div class="avatar" style="background:${avatarColor(p.seat)}">${esc(initial(p.name))}</div>
        <div class="tmain"><div class="tname"><span>${esc(p.name)}${isMe ? ' (you)' : ''}</span>${canKick && !isMe ? `<button type="button" class="tkick" data-kickmid="${esc(p.id)}" aria-label="Remove ${esc(p.name)} from the game" title="Remove player">✕</button>` : ''}</div>
          <div class="tbar"><i style="width:${pct}%"></i></div></div>
        <div class="tnums"><span class="tcount">Bid <b>${p.bid === null ? '–' : p.bid}</b></span><span class="tcount">Won <b>${p.won}</b></span><span class="tlabel">${label}</span></div>
      </li>`;
    }).join('');
    const head = `<div class="thead"><h3>Live bids</h3><span class="tsum">${inPlay ? `Tricks played ${played}/${cards}` : 'Round over'}</span>
      ${collapsible ? `<button type="button" class="tgl" data-tracktoggle aria-expanded="${S.trackOpen}">${S.trackOpen ? 'Hide' : 'Show'}</button>` : ''}</div>`;
    if (collapsible && !S.trackOpen) return head + `<div class="tsum2">${sum}</div>`;
    return head + `<div class="tsum2">${sum}</div><ul class="tlist">${rows}</ul>`;
  }

  function renderTracker(v) {
    if (v.game === 'poker') { window.KF.poker.renderTracker(v); return; }
    const show = v.phase !== 'lobby' && !!v.round;
    const a = $('#trackerSide'), b = $('#trackerInline');
    a.classList.toggle('hidden', !show); b.classList.toggle('hidden', !show);
    if (!show) return;
    a.innerHTML = trackerHtml(v, false);
    b.innerHTML = trackerHtml(v, true);
  }

  function renderStatus(v, hold, winnerPid, bySeat) {
    const st = $('#status'), act_ = $('#actions');
    const myTurn = isMyTurn(v);
    const turnP = v.players.find((p) => p.seat === v.turnSeat);
    st.className = 'status'; act_.innerHTML = '';
    if (v.phase === 'roundEnd' || v.phase === 'finished') {
      st.textContent = v.phase === 'finished' ? 'Game over' : 'Round complete'; return;
    }
    if (hold) { const w = bySeat[winnerPid]; st.innerHTML = w ? `<strong>${esc(w.name)}</strong> wins the trick` : ''; return; }

    if (v.phase === 'bidding') {
      if (myTurn) {
        st.classList.add('mine'); st.textContent = 'Your turn to bid';
        const forb = v.forbiddenBid;
        let btns = '';
        for (let b = 0; b <= v.round.cards; b++) btns += `<button class="bidbtn" data-bid="${b}" ${b === forb ? 'disabled title="As dealer you can’t make the bids add up to the number of tricks"' : ''}>${b}</button>`;
        const remaining = v.round.cards - v.bidsTotal;
        act_.innerHTML = `<div class="bidpanel"><div class="bidinfo">How many tricks will you win? ${v.bidsTotal > 0 ? `Bids so far total ${v.bidsTotal} of ${v.round.cards} tricks.` : `There are ${v.round.cards} tricks this round.`}</div>
          <div class="row">${btns}</div>
          ${forb !== null ? `<div class="bidinfo">You deal last, so you can’t bid ${forb}${remaining >= 0 ? ` (the total would be exactly ${v.round.cards})` : ''}.</div>` : ''}</div>`;
      } else if (turnP) {
        st.innerHTML = `Waiting for <strong>${esc(turnP.name)}</strong> to bid…`;
        nudge(turnP, act_);
      }
      return;
    }
    if (v.phase === 'playing') {
      if (myTurn) {
        st.classList.add('mine');
        const lead = v.trick[0] ? suitOf(v.trick[0].card) : null;
        st.textContent = lead ? `Your turn: follow ${SUIT_NAME[lead]} if you can` : 'Your turn: lead any card';
        if (S.sel && v.legal.includes(S.sel)) act_.innerHTML = `<button class="btn primary" data-playsel type="button">Play ${esc(rankOf(S.sel))}${SUIT[suitOf(S.sel)]}</button>`;
        else act_.innerHTML = `<div class="bidinfo">Tap a card to select it, tap again to play.</div>`;
      } else if (turnP) {
        st.innerHTML = `Waiting for <strong>${esc(turnP.name)}</strong> to play…`;
        nudge(turnP, act_);
      }
    }
  }

  function nudge(p, container) {
    if (p.away) container.innerHTML = `<button class="btn ghost small" data-autoplay="${esc(p.id)}" type="button">${esc(p.name)} looks away. Play a move for them</button>`;
  }

  function sortHand(hand, mode, trump) {
    const order = HAND_SUIT_ORDER.slice();
    if (mode === 'trump' && trump) order.sort((a, b) => (b === trump) - (a === trump));
    const cmpSuit = (a, b) => order.indexOf(suitOf(a)) - order.indexOf(suitOf(b)) || rankVal(b) - rankVal(a);
    const out = hand.slice();
    if (mode === 'high') return out.sort((a, b) => rankVal(b) - rankVal(a) || cmpSuit(a, b));
    if (mode === 'low') return out.sort((a, b) => rankVal(a) - rankVal(b) || cmpSuit(a, b));
    return out.sort(cmpSuit);
  }

  function renderHandTools(v) {
    const el = $('#handTools');
    const show = (v.phase === 'bidding' || v.phase === 'playing') && v.hand.length > 1;
    el.classList.toggle('hidden', !show);
    if (!show) return;
    const opt = (k, label) => `<button type="button" data-sort="${k}" aria-pressed="${S.handSort === k}">${label}</button>`;
    el.innerHTML = `<div class="sortseg" role="group" aria-label="Sort your hand">${opt('suit', '♠♥ Suit')}${opt('trump', '★ Trump')}${opt('high', 'A → 2')}${opt('low', '2 → A')}</div>`;
  }

  function renderHand(v, hold) {
    const el = $('#hand');
    const myTurn = isMyTurn(v);
    const playing = v.phase === 'playing';
    const trump = v.round ? v.round.trump : null;
    renderHandTools(v);
    const cards = sortHand(v.hand, S.handSort, trump);
    if (S.sel && !cards.includes(S.sel)) S.sel = null;
    if (!cards.length) { el.innerHTML = v.phase === 'bidding' || v.phase === 'playing' ? '<div class="empty-hand">No cards left in your hand.</div>' : ''; return; }
    el.className = 'hand' + (myTurn ? ' mineturn' : '');
    el.innerHTML = cards.map((c, i) => {
      const key = `${v.round.index}:h:${c}`;
      const isNew = !S.drawn.has(key); S.drawn.add(key);
      const legal = myTurn && playing && !hold ? v.legal.includes(c) : false;
      const dim = myTurn && playing && !legal;
      return cardHtml(c, `${suitOf(c) === trump ? 'trump' : ''} ${isNew ? 'fresh' : ''} ${legal ? 'ok' : ''} ${dim ? 'dim' : ''} ${S.sel === c ? 'picked' : ''}`, `data-card="${esc(c)}" style="--i:${i}"`, 'button');
    }).join('');
    fitHand(el, cards.length);
  }

  function fitHand(el, n) {
    const first = el.firstElementChild; if (!first) return;
    const cw = first.offsetWidth, avail = el.clientWidth - 16;
    let ov = 6;
    if (n > 1 && n * cw + (n - 1) * 6 > avail) ov = -((n * cw - avail) / (n - 1)) + 0.5;
    el.style.setProperty('--ov', ov + 'px');
  }

  /* -------- overlays */
  function hideOverlay() { $('#overlay').classList.add('hidden'); $('#overlay').innerHTML = ''; S.overlayKey = null; }

  function renderOverlay(v) {
    const ov = $('#overlay');
    if (v.game === 'poker') { window.KF.poker.renderOverlay(v, ov); return; }
    if ((v.phase !== 'roundEnd' && v.phase !== 'finished') || holding()) { if (!ov.classList.contains('hidden')) hideOverlay(); return; }
    const key = `${v.phase}:${v.history.length}:${v.hostId}`;
    if (S.overlayKey === key && !ov.classList.contains('hidden')) return;
    S.overlayKey = key;
    const last = v.history[v.history.length - 1];
    const byId = Object.fromEntries(v.players.map((p) => [p.id, p]));
    const isHost = v.me && v.hostId === v.me.id;
    let html;
    if (v.phase === 'roundEnd') {
      const topPts = Math.max(...last.results.map((r) => r.pts));
      const rows = last.results.map((r) => {
        const p = byId[r.pid]; if (!p) return '';
        const cls = r.pts > 0 ? 'good' : r.pts < 0 ? 'bad' : 'zero';
        return `<tr class="${v.me && p.id === v.me.id ? 'me' : ''} ${r.pts > 0 && r.pts === topPts ? 'rw' : ''}"><td>${esc(p.name)}</td><td>${r.bid}</td><td>${r.won}</td><td class="pts ${cls}">${r.pts > 0 ? '+' : ''}${r.pts}</td><td><strong>${p.score}</strong></td></tr>`;
      }).join('');
      const rw = topPts > 0 ? last.results.filter((r) => r.pts === topPts).map((r) => (byId[r.pid] || { name: '?' }).name) : [];
      const winBanner = rw.length
        ? `<div class="roundwin"><span class="rw-trophy">🏆</span><div><div class="rw-title">${rw.map(esc).join(' &amp; ')} ${rw.length > 1 ? 'win' : 'wins'} the round</div><div class="rw-sub">+${topPts} points${last.results.filter((r) => r.bid === r.won).length > 1 ? '' : ' · only player to hit the bid'}</div></div></div>`
        : `<div class="roundwin none"><span class="rw-trophy">😬</span><div><div class="rw-title">Nobody hit their bid</div><div class="rw-sub">No points this round</div></div></div>`;
      html = `<div class="sheet" role="dialog" aria-label="Round results">
        <h2>Round ${last.round + 1} complete</h2><p class="sub">${last.cards} card${last.cards > 1 ? 's' : ''} each, ${SUIT_NAME[last.trump]} was trump.</p>${winBanner}
        <div class="tablescroll"><table class="results"><thead><tr><th>Player</th><th>Bid</th><th>Won</th><th>Points</th><th>Total</th></tr></thead><tbody>${rows}</tbody></table></div>
        <div class="sheet-actions"><button class="btn ghost" data-scores type="button">Full scoreboard</button>${isHost ? `<button class="btn primary" data-next type="button">Deal round ${last.round + 2}</button>` : '<span class="waiting" style="align-self:center">Waiting for the host to deal…</span>'}</div></div>`;
    } else {
      const sorted = v.players.slice().sort((a, b) => b.score - a.score);
      const top = sorted[0].score;
      const winners = sorted.filter((p) => p.score === top);
      let rank = 0, lastScore = null;
      const rows = sorted.map((p, i) => {
        if (p.score !== lastScore) { rank = i + 1; lastScore = p.score; }
        return `<div class="row ${p.score === top ? 'first' : ''}"><span class="rank">${rank === 1 ? '🏆' : rank}</span>
          <div class="avatar" style="background:${avatarColor(p.seat)}">${esc(initial(p.name))}</div><strong>${esc(p.name)}${v.me && p.id === v.me.id ? ' (you)' : ''}</strong><span class="sc">${p.score}</span></div>`;
      }).join('');
      html = `<div class="sheet" role="dialog" aria-label="Game over">
        <div class="trophy">🏆</div><h2 style="text-align:center">${winners.length > 1 ? `${winners.map((w) => esc(w.name)).join(' and ')} tie` : `${esc(winners[0].name)} wins`}</h2>
        <p class="sub" style="text-align:center">Final scores after ${v.history.length} rounds.</p>
        <div class="podium">${rows}</div>
        <div class="sheet-actions"><button class="btn ghost" data-scores type="button">Full scoreboard</button>
        ${isHost ? '<button class="btn primary" data-again type="button">Play again</button>' : '<span class="waiting" style="align-self:center">Waiting for the host to start a rematch…</span>'}</div></div>`;
    }
    ov.innerHTML = html; ov.classList.remove('hidden');
    const primary = $('[data-next],[data-again]', ov); if (primary) primary.focus({ preventScroll: true });
  }

  /* -------- scoreboard / rules / menu modals */
  const modalEl = () => $('#modal');
  function openModal(html) {
    const m = modalEl(); m.innerHTML = html; m.classList.remove('hidden');
    const f = $('button, input', m); if (f) f.focus({ preventScroll: true });
  }
  function closeModal() { const m = modalEl(); m.classList.add('hidden'); m.innerHTML = ''; clearInterval(S.xferTimer); }

  function openScores() {
    const v = S.view; if (!v || v.phase === 'lobby') { toast('Scores appear once the game starts.'); return; }
    if (v.game === 'poker') { window.KF.poker.openStandings(v); return; }
    const head = v.players.map((p) => `<th ${v.me && p.id === v.me.id ? 'style="color:var(--brass)"' : ''}>${esc(p.name)}</th>`).join('');
    let rows = v.history.map((h) => {
      const cells = v.players.map((p) => {
        const r = h.results.find((x) => x.pid === p.id);
        if (!r) return '<td>–</td>';
        const cls = r.pts > 0 ? 'good' : r.pts < 0 ? 'bad' : 'zero';
        return `<td><span class="pts ${cls}">${r.pts > 0 ? '+' : ''}${r.pts}</span><small>${r.won}/${r.bid}</small></td>`;
      }).join('');
      return `<tr><td>Round ${h.round + 1}<small>${h.cards} cards ${SUIT[h.trump]}</small></td>${cells}</tr>`;
    }).join('');
    if (v.phase === 'bidding' || v.phase === 'playing') {
      const cells = v.players.map((p) => `<td><span class="pts zero">…</span><small>${p.won}/${p.bid ?? '–'}</small></td>`).join('');
      rows += `<tr><td>Round ${v.round.index + 1}<small>in play</small></td>${cells}</tr>`;
    }
    const foot = v.players.map((p) => `<td>${p.score}</td>`).join('');
    openModal(`<div class="sheet wide"><h2>Scoreboard</h2><p class="sub">Each cell shows points, then tricks won / bid.</p>
      <div class="tablescroll"><table class="results sbgrid"><thead><tr><th>Round</th>${head}</tr></thead><tbody>${rows || `<tr><td colspan="${v.players.length + 1}" class="pts zero">No rounds finished yet.</td></tr>`}</tbody><tfoot><tr><td>Total</td>${foot}</tr></tfoot></table></div>
      <div class="sheet-actions"><button class="btn ghost" data-closemodal type="button">Close</button></div></div>`);
  }

  function openRules(game) {
    const g = typeof game === 'string' ? game : S.session && S.view ? S.view.game : 'kachuful';
    if (g === 'poker') { window.KF.poker.openRules(); return; }
    openModal(`<div class="sheet rules"><h2>How to play Kachuful</h2><p class="sub">A trick-taking game of calling your shot, also known as Judgement or Oh Hell.</p>
      <h3>The goal</h3><p>Predict exactly how many tricks you’ll win each round, then win exactly that many.</p>
      <h3>Each round</h3><ul><li>Everyone gets the same number of cards. The biggest hand is 52 divided by the number of players (at most 13), so 2 to 8 players always works.</li>
      <li>Trump rotates every round: ♠ spades, ♦ diamonds, ♣ clubs, then ♥ hearts.</li>
      <li>The player after the dealer bids first. The dealer bids last.</li></ul>
      <h3>The dealer’s catch</h3><p>All bids together can’t add up to the number of tricks. The dealer is blocked from the one bid that would make them match, so someone always misses.</p>
      <h3>Playing tricks</h3><ul><li>The player after the dealer leads any card. Everyone must follow the led suit if they can.</li>
      <li>Highest trump wins the trick. With no trump, the highest card of the led suit wins.</li><li>The winner leads the next trick. Aces are high.</li></ul>
      <h3>Scoring</h3><p>Hit your bid exactly and you score 10 plus your bid. Miss and you score zero (or lose the difference if the host chose penalty scoring). Highest total after the last round wins.</p>
      <div class="sheet-actions"><button class="btn primary" data-closemodal type="button">Got it</button></div></div>`);
  }

  function openMenu() {
    const v = S.view; const lobby = v && v.phase === 'lobby';
    openModal(`<div class="sheet"><h2>Table options</h2><p class="sub">Room ${esc(S.session.code)}</p>
      <div style="display:grid;gap:10px">
        <button class="btn ghost" data-xfer type="button">Move my seat to another device</button>
        <button class="btn ghost" data-share type="button">Share invite link</button>
        ${v && v.game === 'poker' && v.me && v.hostId === v.me.id && ['betting', 'handEnd'].includes(v.phase) && v.players.some((p) => p.out && !p.kicked) ? '<button class="btn ghost" data-refillmenu type="button">Refill a player…</button>' : ''}
        ${!lobby && v && v.game === 'poker' ? '<button class="btn ghost" data-ranksmenu type="button">Poker hand rankings</button>' : ''}
        ${!lobby && v && v.me && v.hostId === v.me.id && v.phase !== 'finished' && v.players.length > 2 ? '<button class="btn ghost" data-kickmenu type="button">Remove a player…</button>' : ''}
        ${lobby ? '<button class="btn danger" data-leave type="button">Leave this table</button>' : '<button class="btn ghost" data-home type="button">Back to home (keep my seat)</button>'}
        ${v && v.me && v.hostId === v.me.id ? '<button class="btn danger" data-closeroom type="button">Close table for everyone</button>' : ''}
        <button class="btn ghost" data-closemodal type="button">Close</button>
      </div></div>`);
  }

  function openKickMenu() {
    const v = S.view; if (!v) return;
    const rows = v.players.filter((p) => (!v.me || p.id !== v.me.id) && !p.out).map((p) =>
      `<div class="kickrow"><div class="avatar" style="background:${avatarColor(p.seat)}">${esc(initial(p.name))}</div>
        <div class="grow"><strong>${esc(p.name)}</strong><div class="sub">${p.away ? 'Looks away' : 'Active'}</div></div>
        <button class="btn danger small" data-kickmid="${esc(p.id)}" type="button">Remove</button></div>`).join('');
    openModal(`<div class="sheet"><h2>Remove a player</h2><p class="sub">They’re taken out of the game and the current round is dealt again for everyone left. Scores so far are kept.</p>
      <div class="kicklist">${rows}</div><div class="sheet-actions"><button class="btn ghost" data-closemodal type="button">Cancel</button></div></div>`);
  }

  async function openTransfer() {
    openModal(`<div class="sheet"><h2>Move to another device</h2><p class="sub">Making your code…</p></div>`);
    try {
      const r = await api('/api/transfer', { method: 'POST', body: { action: 'issue', code: S.session.code, pid: S.session.pid, token: S.session.token } });
      let left = r.expiresIn;
      const paint = () => {
        const m = Math.floor(left / 60), s = String(left % 60).padStart(2, '0');
        openModal(`<div class="sheet"><h2>Move to another device</h2>
          <p class="sub">On your other device, open this site and enter the code under “Switching from another device?”. This device will be signed out of the seat as soon as the code is used.</p>
          <div class="xfercode" aria-label="Transfer code ${esc(r.transferCode)}">${esc(r.transferCode)}</div>
          <p class="sub" style="text-align:center">One-time code, expires in ${m}:${s}.</p>
          <div class="sheet-actions"><button class="btn ghost" data-copyx="${esc(r.transferCode)}" type="button">Copy code</button><button class="btn primary" data-closemodal type="button">Done</button></div></div>`);
      };
      paint();
      clearInterval(S.xferTimer);
      S.xferTimer = setInterval(() => { left--; if (left <= 0) { closeModal(); toast('Transfer code expired.'); } else paint(); }, 1000);
    } catch (e) { closeModal(); toast(e.message, true); }
  }

  /* -------------------------------------------------------------------- chat */
  function updateBadge() {
    const b = $('#chatBadge');
    b.textContent = S.unread > 9 ? '9+' : S.unread;
    b.classList.toggle('hidden', S.unread === 0);
  }
  function openChat() { S.chatOpen = true; S.unread = 0; updateBadge(); $('#chat').classList.add('open'); $('#chatPeek').classList.add('hidden'); setTimeout(() => $('#chatInput').focus({ preventScroll: true }), 260); scrollChat(true); }
  function closeChat() { S.chatOpen = false; $('#chat').classList.remove('open'); closeEmoji(); }
  function scrollChat(force) { const l = $('#chatList'); if (force || l.scrollHeight - l.scrollTop - l.clientHeight < 90) l.scrollTop = l.scrollHeight; }

  function renderChat(v) {
    const lastId = v.chat.length ? v.chat[v.chat.length - 1].id : 0;
    if (S.chatRenderedId === lastId) return;
    S.chatRenderedId = lastId;
    const byId = Object.fromEntries(v.players.map((p) => [p.id, p]));
    const list = $('#chatList');
    const wasBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 90;
    const mine = v.me ? v.me.id : null;
    list.innerHTML = v.chat.length ? v.chat.map((m) => {
      if (m.sys) return `<li class="msg sys">${esc(m.text)}</li>`;
      const p = byId[m.pid];
      const color = p ? avatarColor(p.seat).replace('36%', '70%') : '#cfe5dc';
      return `<li class="msg ${m.pid === mine ? 'mine' : ''}"><span class="who" style="color:${color}">${esc(m.pid === mine ? 'You' : m.name)}</span>${esc(m.text)}</li>`;
    }).join('') : '<li class="chat-empty">No messages yet. Say hello, or tap an emoji to react.</li>';
    if (wasBottom || (v.chat.at(-1) && v.chat.at(-1).pid === mine)) scrollChat(true);
  }

  function peek(m) {
    const el = $('#chatPeek');
    el.innerHTML = `<b>${esc(m.name)}</b>${esc(m.text.length > 70 ? m.text.slice(0, 70) + '…' : m.text)}`;
    el.classList.remove('hidden');
    clearTimeout(S.peekTimer); S.peekTimer = setTimeout(() => el.classList.add('hidden'), 4200);
  }

  function buildEmojiPop() {
    $('#emojiPop').innerHTML = EMOJI_GRID.map((e) => `<button type="button" role="option" data-emoji="${e}">${e}</button>`).join('');
  }
  function closeEmoji() { $('#emojiPop').classList.add('hidden'); $('#emojiBtn').setAttribute('aria-expanded', 'false'); }

  function buildReactBar() {
    $('#reactBar').innerHTML = REACTIONS.map((e) => `<button type="button" data-react="${e}" aria-label="React with ${e}">${e}</button>`).join('');
  }

  function floater(emoji, who) {
    const wrap = $('#floaters'), el = document.createElement('div');
    el.className = 'floater'; el.style.left = (isDesktop() ? 8 + Math.random() * 52 : 10 + Math.random() * 74) + '%';
    el.innerHTML = `<span class="e">${emoji}</span><span class="who">${esc(who)}</span>`;
    wrap.appendChild(el);
    setTimeout(() => el.remove(), 3000);
  }

  /* ------------------------------------------------------------------ events */
  function initRoomEvents() {
    document.addEventListener('click', async (e) => {
      const t = e.target.closest('button, [data-closemodal]'); if (!t) {
        const m = modalEl(); if (e.target === m) closeModal();
        if (!e.target.closest('#emojiPop, #emojiBtn')) closeEmoji();
        return;
      }
      const d = t.dataset;
      if (!t.closest('#emojiPop') && t.id !== 'emojiBtn') closeEmoji();

      if ('closemodal' in d) return closeModal();
      if (d.sort) { S.handSort = d.sort; store.set('kachuful.sort', d.sort); return render(); }
      if ('tracktoggle' in d) { S.trackOpen = !S.trackOpen; return renderTracker(S.view); }
      if (d.card) return onCard(d.card);
      if (d.bid !== undefined) { if (S.busy) return; S.busy = true; await act({ type: 'bid', bid: Number(d.bid) }); S.busy = false; return; }
      if ('playsel' in d) return playSelected();
      if (d.autoplay) return act({ type: 'autoplay', target: d.autoplay });
      if (d.react) return act({ type: 'react', emoji: d.react }, { quiet: true });
      if (d.emoji) { const i = $('#chatInput'); const s = i.selectionStart ?? i.value.length; i.value = i.value.slice(0, s) + d.emoji + i.value.slice(i.selectionEnd ?? s); i.focus(); const p = s + d.emoji.length; i.setSelectionRange(p, p); return; }
      if ('start' in d) return act({ type: 'start' });
      if ('next' in d) return act({ type: 'next' });
      if ('again' in d) return act({ type: 'again' });
      if ('scores' in d) return openScores();
      if (d.kick) return act({ type: 'kick', target: d.kick });
      if (d.seats) return act({ type: 'settings', settings: { maxPlayers: S.view.settings.maxPlayers + Number(d.seats) } });
      if (d.style) return act({ type: 'settings', settings: { roundStyle: d.style } });
      if (d.scoring) return act({ type: 'settings', settings: { scoring: d.scoring } });
      if (d.chips) return act({ type: 'settings', settings: { startingChips: Number(d.chips) } });
      if (d.blinds !== undefined) return act({ type: 'settings', settings: { handsPerLevel: Number(d.blinds) } });
      if ('copycode' in d) return copyText(S.session.code, 'Room code copied');
      if ('share' in d) return shareInvite();
      if ('xfer' in d) return openTransfer();
      if (d.copyx) return copyText(d.copyx, 'Transfer code copied');
      if ('kickmenu' in d) return openKickMenu();
      if ('refillmenu' in d) return window.KF.poker.openRefill();
      if ('ranksmenu' in d) return window.KF.poker.openRanks();
      if (d.kickmid) {
        const p = S.view.players.find((x) => x.id === d.kickmid);
        const warn = S.view.game === 'poker' ? `Remove ${p.name} from the game? They fold this hand and are out of the tournament.` : `Remove ${p.name} from the game? The current round will be dealt again.`;
        if (!p || !window.confirm(warn)) return;
        closeModal(); await act({ type: 'kick', target: d.kickmid }); return;
      }
      if ('closeroom' in d) {
        if (!window.confirm('Close this table for everyone? The room and its game will be deleted.')) return;
        closeModal(); await act({ type: 'close' }); return;
      }
      if ('home' in d) { closeModal(); return showLanding(); }
      if ('leave' in d) {
        closeModal();
        await act({ type: 'leave' });
        clearSession(); S.session = null; S.view = null; showLanding();
        return;
      }
    });

    $('#copyCode').onclick = () => copyText(S.session.code, 'Room code copied');
    $('#homeBtn').onclick = () => showLanding();
    $('#btnScores').onclick = openScores;
    $('#btnRules').onclick = () => openRules();
    $('#btnRanks').onclick = () => window.KF.poker.openRanks();
    $('#btnMenu').onclick = openMenu;
    $('#btnChat').onclick = () => (S.chatOpen ? closeChat() : openChat());
    $('#chatClose').onclick = closeChat;

    $('#emojiBtn').onclick = () => {
      const pop = $('#emojiPop'); const open = pop.classList.contains('hidden');
      pop.classList.toggle('hidden', !open); $('#emojiBtn').setAttribute('aria-expanded', String(open));
    };
    $('#chatForm').onsubmit = async (e) => {
      e.preventDefault();
      const input = $('#chatInput'); const text = input.value.trim(); if (!text) return;
      input.value = ''; closeEmoji();
      const r = await act({ type: 'chat', text });
      if (r === null) input.value = text;
    };

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!modalEl().classList.contains('hidden')) closeModal();
      else if (S.chatOpen && !isDesktop()) closeChat();
      else closeEmoji();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) S.hiddenSince = Date.now();
      if (!document.hidden) { document.title = S.titleBase; S.lastChange = Date.now(); if (S.session) schedule(50); }
    });
    window.addEventListener('popstate', () => { if (location.pathname === '/' && S.session) showLanding(); });
    let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (S.view) render(); }, 120); });
    buildEmojiPop();
  }

  function onCard(card) {
    const v = S.view; if (!v) return;
    if (v.phase !== 'playing') return;
    if (!isMyTurn(v)) { toast('Wait for your turn.'); return; }
    if (holding()) return;
    if (!v.legal.includes(card)) { const lead = v.trick[0] ? suitOf(v.trick[0].card) : null; toast(lead ? `You must follow ${SUIT_NAME[lead]}.` : 'You can’t play that card.', true); return; }
    if (S.sel === card) return playSelected();
    S.sel = card; render();
  }

  async function playSelected() {
    const card = S.sel; if (!card || S.busy) return;
    S.busy = true; S.sel = null;
    await act({ type: 'play', card });
    S.busy = false; render();
  }

  async function shareInvite() {
    const url = `${location.origin}/room/${S.session.code}`;
    const text = `Join my Kachuful table with code ${S.session.code}`;
    if (navigator.share) { try { await navigator.share({ title: 'Kachuful', text, url }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
    copyText(url, 'Invite link copied');
  }

  window.KF = { $, $$, esc, avatarColor, initial, S, act, toast, SUIT, SUIT_NAME, isRed, cardHtml, openModal, closeModal, isMobile, isDesktop, hideOverlay };

  /* -------------------------------------------------------------------- boot */
  initLanding();
  initRoomEvents();
  const path = location.pathname.match(/^\/room\/([A-Za-z0-9]+)/);
  const saved = loadSession();
  if (path && saved && saved.code === path[1].toUpperCase()) enterRoom(saved);
  else renderResume();
})();
