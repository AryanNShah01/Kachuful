// Texas Hold'em front end. Plugs into app.js through window.KF.
(() => {
  'use strict';
  const K = window.KF;
  const { $, $$, esc, avatarColor, initial } = K;
  const fmt = (x) => Number(x).toLocaleString('en-US');
  const STALL_MS = 45000;
  const P = { raise: null, sig: '', boardHand: -1, boardShown: 0, lastNext: 0 };
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const STREET = { preflop: 'Pre-flop', flop: 'Flop', turn: 'Turn', river: 'River' };

  const mini = (c, big, hl) => {
    const s = c.slice(-1), r = c.slice(0, -1);
    return `<span class="mini ${s === 'H' || s === 'D' ? 'red' : ''}${big ? ' lg' : ''}${hl ? ' hl' : ''}">${esc(r)}${K.SUIT[s]}</span>`;
  };
  const serverNow = (v) => Date.now() + (v._recv ? v.serverTime - v._recv : 0);

  function geo(n, mySeat) {
    const mob = K.isMobile();
    const rx = mob ? 38 : 43, ry = mob ? 45 : 44;
    return (seat) => {
      const k = (seat - mySeat + n) % n;
      const a = Math.PI / 2 + (k * 2 * Math.PI) / n;
      return { x: 50 + rx * Math.cos(a), y: 50 + ry * Math.sin(a) };
    };
  }

  /* ------------------------------------------------------------ round info */
  function renderRoundInfo(v, el) {
    const b = v.blinds;
    el.innerHTML = `<span>Hand ${v.handNo}</span><span>Blinds ${fmt(b.sb)}/${fmt(b.bb)}</span>
      <span class="trump" title="Betting round">${v.phase === 'handEnd' || v.phase === 'finished' ? 'Showdown' : STREET[v.street] || ''}</span>`;
  }

  /* ----------------------------------------------------------------- table */
  function renderGame(v) {
    const me = v.me, n = v.players.length;
    const g = geo(n, me ? me.seat : 0);
    const myP = me ? v.players.find((p) => p.id === me.id) : null;
    const ended = v.phase === 'handEnd' || v.phase === 'finished';
    const winners = new Set();
    if (ended && v.result) for (const pot of v.result.pots) if (!pot.refund) for (const w of pot.winners) winners.add(w.pid);

    const showdown = ended && v.result && v.result.showdown;
    const hl = new Set();
    if (showdown) for (const pot of v.result.pots) if (!pot.refund) for (const w of pot.winners) for (const c of (v.result.hands[w.pid] || { best: [] }).best) hl.add(c);
    const won = winnings(v);
    if (P.boardHand !== v.handNo) { P.boardHand = v.handNo; P.boardShown = 0; }
    const board = Array.from({ length: 5 }, (_, i) => (v.board[i]
      ? K.cardHtml(v.board[i], `pk${i >= P.boardShown ? ' fresh' : ''}${showdown ? (hl.has(v.board[i]) ? ' pkwincard' : ' pkdimcard') : ''}`)
      : '<div class="pkslot"></div>')).join('');
    P.boardShown = v.board.length;
    const sides = v.pots.length > 1 ? `<div class="pkside">${v.pots.map((a, i) => `${i === 0 ? 'Main' : 'Side ' + i} ${fmt(a)}`).join(' · ')}</div>` : '';

    let h = '<div class="felt"><div class="felt-mark">♠</div></div>';
    const winners0 = ended ? Object.keys(won) : [];
    const centerLabel = winners0.length ? `<div class="pkpot win">🏆 ${winners0.map((id) => `${esc(nameOf(v, id))} <b>+${fmt(won[id])}</b>`).join(' · ')}</div>` : `<div class="pkpot">Pot <b>${fmt(v.pot)}</b></div>`;
    h += `<div class="pkcenter">${centerLabel}${sides}<div class="pkboard">${board}</div></div>`;

    for (const p of v.players) {
      const gp = g(p.seat);
      if (p.bet > 0) h += `<div class="pkbet" style="left:${gp.x + (50 - gp.x) * 0.42}%;top:${gp.y + (50 - gp.y) * 0.42}%"><i></i>${fmt(p.bet)}</div>`;
    }
    for (const p of v.players) {
      const gp = g(p.seat);
      const isMe = me && p.id === me.id;
      const turn = v.turnSeat === p.seat;
      let cards = '';
      if (!isMe && p.inHand) cards = p.cards ? p.cards.map((c) => mini(c, false, showdown && hl.has(c))).join('') : '<span class="mini back"></span><span class="mini back"></span>';
      const handName = ended && v.result && v.result.hands[p.id] ? v.result.hands[p.id].name : '';
      let act = p.out ? (p.place ? `Out · ${ordinal(p.place)}` : 'Out') : p.lastAct;
      if (act === 'SB' || act === 'BB') act = '';
      const tags = [
        v.dealerSeat === p.seat ? '<span class="tag dealer" title="Dealer">D</span>' : '',
        v.sbSeat === p.seat ? '<span class="tag blind">SB</span>' : v.bbSeat === p.seat ? '<span class="tag blind">BB</span>' : '',
        p.away ? '<span class="tag zz">away</span>' : '',
      ].join('');
      h += `<div class="chip pkseat ${isMe ? 'me' : ''} ${turn ? 'turn' : ''} ${p.folded || p.out ? 'gone' : ''} ${p.away ? 'away' : ''} ${winners.has(p.id) ? 'pkwin' : ''}" style="left:${gp.x}%;top:${gp.y}%" data-pid="${esc(p.id)}">
        <div class="avatar" style="background:${avatarColor(p.seat)}">${esc(initial(p.name))}${tags}</div>
        <div class="nm">${esc(p.name)}${isMe ? ' (you)' : ''}</div>
        <div class="st"><b>${fmt(p.chips)}</b></div>
        ${cards ? `<div class="pkmini">${cards}</div>` : ''}
        ${handName ? `<div class="pkhn">${esc(handName)}</div>` : act ? `<div class="pkact ${/all-in/i.test(act) ? 'allin' : /fold|out/i.test(act) ? 'dim' : ''}">${esc(act)}</div>` : ''}
      </div>`;
    }
    $('#table').innerHTML = h;

    // my hole cards
    const handEl = $('#hand');
    handEl.className = 'hand pkhand';
    handEl.style.setProperty('--ov', '10px');
    if (v.hand.length && v.phase !== 'lobby') {
      const folded = myP && (myP.folded || myP.out);
      handEl.innerHTML = v.hand.map((c) => K.cardHtml(c, `pkhole${folded ? ' dim' : ''}${showdown && hl.has(c) ? ' pkwincard' : ''}`)).join('');
    } else {
      handEl.innerHTML = myP && myP.out ? '<div class="empty-hand">You are out. You can keep watching and chatting.</div>' : '';
    }
    const ht = $('#handTools');
    const showName = v.myHandName && myP && !myP.folded && v.phase !== 'lobby';
    ht.classList.toggle('hidden', !showName);
    ht.innerHTML = showName ? `<div class="pkhandname">Your hand: <b>${esc(v.myHandName)}</b></div>` : '';

    renderActions(v, myP);
    renderTracker(v);
  }

  const nameOf = (v, id) => (v.players.find((x) => x.id === id) || { name: '?' }).name;
  /** Total each player won this hand (uncalled bets handed back are not wins). */
  function winnings(v) {
    const out = {};
    if (v.result) for (const pot of v.result.pots) if (!pot.refund) for (const w of pot.winners) out[w.pid] = (out[w.pid] || 0) + w.amount;
    return out;
  }
  const isHost = (v) => !!v.me && v.hostId === v.me.id;
  const ordinal = (i) => (i === 1 ? '1st' : i === 2 ? '2nd' : i === 3 ? '3rd' : `${i}th`);

  /* --------------------------------------------------------------- actions */
  function renderActions(v, myP) {
    const st = $('#status'), box = $('#actions');
    st.className = 'status';
    const turnP = v.players.find((p) => p.seat === v.turnSeat);
    const sig = [v.phase, v.handNo, v.street, v.turnSeat, v.myTurn, v.toCall, v.canRaise, v.minRaiseTo, v.maxRaiseTo, v.pot, v.currentBet, v.me && v.me.id, v.hostId].join('|');

    if (v.phase === 'betting') {
      if (v.myTurn) { st.classList.add('mine'); st.textContent = v.toCall > 0 ? `Your turn: ${fmt(v.callAmount)} to call` : 'Your turn: check or bet'; }
      else if (turnP) st.innerHTML = `Waiting for <strong>${esc(turnP.name)}</strong>…`;
      else st.textContent = '';
    } else if (v.phase === 'handEnd') st.textContent = `Hand ${v.handNo} complete`;
    else if (v.phase === 'finished') st.textContent = 'Game over';
   
    if (sig === P.sig && box.childElementCount) return; // keep the slider / input state while chat and reactions tick by
    P.sig = sig;
    if (v.phase !== 'betting') { box.innerHTML = resultHtml(v); return; }
    if (!v.myTurn) {
      box.innerHTML = turnP ? `<button class="btn ghost small hidden" data-pknudge data-target="${esc(turnP.id)}" type="button">${esc(turnP.name)} is away or slow. Play a move for them</button>` : '';
      return;
    }
    P.raise = null;
    const callLabel = v.callAmount >= (myP ? myP.chips : 0) ? `All-in ${fmt(v.callAmount)}` : `Call ${fmt(v.callAmount)}`;
    const main = `<div class="pkmain"><button class="btn ghost" data-pk="fold" type="button">Fold</button>
      ${v.toCall === 0 ? '<button class="btn primary" data-pk="check" type="button">Check</button>' : `<button class="btn primary" data-pk="call" type="button">${callLabel}</button>`}</div>`;
    box.innerHTML = `<div class="pkbar">${main}${raisePanel(v)}</div>`;
  }

  function raisePanel(v) {
    if (!v.canRaise) return '';
    const min = v.minRaiseTo, max = v.maxRaiseTo;
    const opening = v.currentBet === 0;
    if (min >= max) return `<button class="btn primary pkgo" data-pk="allin" type="button">All-in ${fmt(max)}</button>`;
    const frac = (f) => clamp(Math.round(v.currentBet + f * (v.pot + v.toCall)), min, max);
    const presets = [['Min', min], ['½ pot', frac(0.5)], ['¾ pot', frac(0.75)], ['Pot', frac(1)], ['All-in', max]];
    const step = Math.max(1, v.blinds.sb);
    return `<div class="pkraise" data-min="${min}" data-max="${max}" data-open="${opening ? 1 : 0}">
      <div class="pkpresets">${presets.map(([l, val]) => `<button type="button" data-pkset="${val}">${l}</button>`).join('')}</div>
      <div class="pkslide"><input type="range" id="pkRange" min="${min}" max="${max}" step="${step}" value="${min}" aria-label="Amount">
        <input type="number" id="pkNum" min="${min}" max="${max}" value="${min}" inputmode="numeric" aria-label="Amount"></div>
      <button class="btn primary pkgo" id="pkGo" data-pk="raise" type="button">${opening ? 'Bet' : 'Raise to'} ${fmt(min)}</button></div>`;
  }

  function setRaise(val, fromNumber) {
    const box = $('.pkraise'); if (!box) return;
    const min = Number(box.dataset.min), max = Number(box.dataset.max);
    const x = clamp(Math.round(Number(val)) || min, min, max);
    P.raise = x;
    $('#pkRange').value = x;
    if (!fromNumber) $('#pkNum').value = x;
    $('#pkGo').textContent = `${x >= max ? 'All-in' : box.dataset.open === '1' ? 'Bet' : 'Raise to'} ${fmt(x)}`;
  }

  function resultHtml(v) {
    const r = v.result; if (!r) return '';
    const won = winnings(v);
    const ids = Object.keys(won);
    const split = ids.length > 1;
    const banner = ids.map((id) => {
      const hand = r.hands[id];
      const cards = hand ? hand.best.map((c) => mini(c, true, true)).join('') : '';
      return `<div class="pkwinner"><div class="pktrophy">🏆</div>
        <div class="pkwtext"><div class="pkwname">${esc(nameOf(v, id))} ${split ? 'splits the pot' : 'wins'} <b>+${fmt(won[id])}</b></div>
        <div class="pkwhand">${hand ? esc(hand.name) : 'Everyone else folded'}</div></div>${cards ? `<div class="pkcards">${cards}</div>` : ''}</div>`;
    }).join('');
    const multi = r.pots.length > 1;
    const potLines = multi || r.pots.some((x) => x.refund) ? r.pots.map((pot, i) => {
      const label = pot.refund ? 'Uncalled bet returned' : i === 0 ? 'Main pot' : `Side pot ${i}`;
      return `<div class="pkline"><span class="pklabel">${label} ${fmt(pot.amount)}</span> ${pot.winners.map((w) => `<b>${esc(nameOf(v, w.pid))}</b>`).join(', ')}</div>`;
    }).join('') : '';
    let shown = '';
    if (r.showdown) {
      shown = `<div class="pkshown">${Object.keys(r.hands).map((pid) => `<div class="pkshow ${won[pid] ? 'w' : ''}"><span>${esc(nameOf(v, pid))}${won[pid] ? ' 🏆' : ''}</span><span class="pkcards">${r.cards[pid].map((c) => mini(c, true, r.hands[pid].best.includes(c))).join('')}</span><em>${esc(r.hands[pid].name)}</em></div>`).join('')}</div>`;
    }
    const busted = (r.busted || []).map((pid) => v.players.find((x) => x.id === pid)).filter(Boolean);
    const out = busted.length ? `<div class="pkbust">${busted.map((b) => `<div class="pkbustrow"><span>💀 <b>${esc(b.name)}</b> is out</span>${isHost(v) && v.phase === 'handEnd' ? `<button class="btn small primary" type="button" data-refill="${esc(b.id)}">Refill ${fmt(v.settings.startingChips)}</button>` : ''}</div>`).join('')}</div>` : '';
    const next = v.phase === 'handEnd' ? `<div class="pkcount muted">Next hand in <b id="pkCountdown">…</b>s</div>` : '';
    return `<div class="pkresult">${banner}${potLines}${shown}${out}${next}</div>`;
  }

  /* ---------------------------------------------------------- tracker/log */
  function trackerHtml(v, collapsible) {
    const total = v.players.reduce((a, p) => a + p.chips + p.bet, 0) || 1;
    const b = v.blinds, per = v.settings.handsPerLevel;
    const next = b.next && per > 0 ? ` · blinds rise to ${fmt(b.next.sb)}/${fmt(b.next.bb)} after hand ${b.level * per}` : '';
    const head = `<div class="thead"><h3>Table</h3><span class="tsum">Hand ${v.handNo} · ${fmt(b.sb)}/${fmt(b.bb)}</span>
      ${collapsible ? `<button type="button" class="tgl" data-tracktoggle aria-expanded="${K.S.trackOpen}">${K.S.trackOpen ? 'Hide' : 'Show'}</button>` : ''}</div>
      <div class="tsum2">Level ${b.level}${next}</div>`;
    if (collapsible && !K.S.trackOpen) return head;
    const rows = v.players.map((p) => {
      let cls = 'wait', label = '';
      if (p.out) { cls = 'bad'; label = `Out · ${ordinal(p.place) || ''}`; }
      else if (v.turnSeat === p.seat) { cls = 'ok'; label = 'Thinking…'; }
      else if (p.allIn) { cls = 'warn'; label = 'All-in'; }
      else if (p.folded && v.phase !== 'lobby') label = 'Folded';
      else label = p.bet ? `Bet ${fmt(p.bet)}` : 'In hand';
      const isMe = v.me && p.id === v.me.id;
      const host = isHost(v);
      if (p.out && p.refill) label = 'Refill next hand';
      const kick = host && !isMe && !p.out && v.phase !== 'finished' ? `<button type="button" class="tkick" data-kickmid="${esc(p.id)}" aria-label="Remove ${esc(p.name)} from the game" title="Remove player">✕</button>` : '';
      const refill = host && p.out && !p.kicked && !p.refill && ['betting', 'handEnd'].includes(v.phase) ? `<button type="button" class="tkick refill" data-refill="${esc(p.id)}">+ Refill</button>` : '';
      return `<li class="trow ${cls} ${isMe ? 'me' : ''}"><div class="avatar" style="background:${avatarColor(p.seat)}">${esc(initial(p.name))}</div>
        <div class="tmain"><div class="tname"><span>${esc(p.name)}${isMe ? ' (you)' : ''}</span>${kick}</div><div class="tbar"><i style="width:${Math.round((p.chips / total) * 100)}%"></i></div></div>
        <div class="tnums"><b>${fmt(p.chips)}</b><span class="tlabel">${label}</span>${refill}</div></li>`;
    }).join('');
    const log = v.log.slice(-(collapsible ? 8 : 16)).reverse().map((l) => `<li>${esc(l.text)}</li>`).join('');
    return `${head}<ul class="tlist">${rows}</ul><div class="pkloghead">Hand log</div><ol class="pklog">${log || '<li class="muted">Nothing yet.</li>'}</ol>`;
  }

  function renderTracker(v) {
    const show = v.phase !== 'lobby';
    const a = $('#trackerSide'), b = $('#trackerInline');
    a.classList.toggle('hidden', !show); b.classList.toggle('hidden', !show);
    if (!show) return;
    a.innerHTML = trackerHtml(v, false);
    b.innerHTML = trackerHtml(v, true);
  }

  /* -------------------------------------------------------------- overlays */
  function renderOverlay(v, ov) {
    if (v.phase !== 'finished') { if (!ov.classList.contains('hidden')) K.hideOverlay(); return; }
    const key = `pk:${v.handNo}:${v.hostId}`;
    if (K.S.overlayKey === key && !ov.classList.contains('hidden')) return;
    K.S.overlayKey = key;
    const sorted = v.players.slice().sort((a, b) => (a.place || 99) - (b.place || 99));
    const isHost = v.me && v.hostId === v.me.id;
    const rows = sorted.map((p) => `<div class="row ${p.place === 1 ? 'first' : ''}"><span class="rank">${p.place === 1 ? '🏆' : p.place}</span>
      <div class="avatar" style="background:${avatarColor(p.seat)}">${esc(initial(p.name))}</div><strong>${esc(p.name)}${v.me && p.id === v.me.id ? ' (you)' : ''}</strong>
      <span class="sc">${p.place === 1 ? fmt(p.chips) : ''}</span></div>`).join('');
    const win = sorted[0];
    ov.innerHTML = `<div class="sheet" role="dialog" aria-label="Game over"><div class="trophy">🏆</div>
      <h2 style="text-align:center">${esc(win.name)} wins</h2><p class="sub" style="text-align:center">Tournament over after ${v.handNo} hands.</p>
      <div class="podium">${rows}</div>
      <div class="sheet-actions">${isHost ? '<button class="btn primary" data-again type="button">Play again</button>' : '<span class="waiting" style="align-self:center">Waiting for the host to start a rematch…</span>'}</div></div>`;
    ov.classList.remove('hidden');
    const primary = $('[data-again]', ov); if (primary) primary.focus({ preventScroll: true });
  }

  function openStandings(v) {
    const host = isHost(v);
    const sorted = v.players.slice().sort((a, b) => (a.out - b.out) || (a.out ? a.place - b.place : b.chips - a.chips));
    const rows = sorted.map((p) => {
      const isMe = v.me && p.id === v.me.id;
      const status = p.out ? (p.kicked ? 'Removed' : `Out · ${ordinal(p.place)}${p.refill ? ' · refill next hand' : ''}`) : p.allIn ? 'All-in' : p.folded && v.phase !== 'lobby' ? 'Folded' : 'In hand';
      const refill = host && p.out && !p.kicked && !p.refill && ['betting', 'handEnd'].includes(v.phase) ? `<button class="btn small primary" type="button" data-refill="${esc(p.id)}">Refill</button>` : '';
      const kick = host && !isMe && !p.out && v.phase !== 'finished' ? `<button class="btn small danger" type="button" data-kickmid="${esc(p.id)}">Remove</button>` : '';
      return `<tr class="${isMe ? 'me' : ''}"><td>${esc(p.name)}</td><td>${fmt(p.chips)}</td><td>${status}</td>${host ? `<td>${refill}${kick}</td>` : ''}</tr>`;
    }).join('');
    K.openModal(`<div class="sheet"><h2>Chip counts</h2><p class="sub">Hand ${v.handNo}. Blinds ${fmt(v.blinds.sb)}/${fmt(v.blinds.bb)}.</p>
      <div class="tablescroll"><table class="results"><thead><tr><th>Player</th><th>Chips</th><th>Status</th>${host ? '<th></th>' : ''}</tr></thead><tbody>${rows}</tbody></table></div>
      <div class="sheet-actions"><button class="btn ghost" data-closemodal type="button">Close</button></div></div>`);
  }

  function openRefill() {
    const v = K.S.view; if (!v) return;
    const outs = v.players.filter((p) => p.out && !p.kicked);
    const rows = outs.map((p) => `<div class="kickrow"><div class="avatar" style="background:${avatarColor(p.seat)}">${esc(initial(p.name))}</div>
      <div class="grow"><strong>${esc(p.name)}</strong><div class="sub">${p.refill ? 'Refill next hand' : `Out · ${ordinal(p.place)}`}</div></div>
      ${p.refill ? '' : `<button class="btn primary small" type="button" data-refill="${esc(p.id)}">Refill ${fmt(v.settings.startingChips)}</button>`}</div>`).join('');
    K.openModal(`<div class="sheet"><h2>Refill a player</h2><p class="sub">Give a player who ran out a fresh stack of ${fmt(v.settings.startingChips)} chips. Between hands they are dealt in next hand; during a hand they join the next one.</p>
      <div class="kicklist">${rows || '<p class="sub">Nobody is out right now.</p>'}</div><div class="sheet-actions"><button class="btn ghost" data-closemodal type="button">Close</button></div></div>`);
  }

  function openRanks() {
    const rows = [
      ['Royal flush', 'A K Q J 10, all one suit', ['AS', 'KS', 'QS', 'JS', '10S']],
      ['Straight flush', 'Five in a row, all one suit', ['9H', '8H', '7H', '6H', '5H']],
      ['Four of a kind', 'Four cards of the same rank', ['QS', 'QH', 'QD', 'QC', '4H']],
      ['Full house', 'Three of a kind plus a pair', ['KS', 'KH', 'KD', '3C', '3S']],
      ['Flush', 'Any five cards of one suit', ['AD', 'JD', '8D', '5D', '2D']],
      ['Straight', 'Five in a row, mixed suits', ['9S', '8H', '7D', '6C', '5S']],
      ['Three of a kind', 'Three cards of the same rank', ['7S', '7H', '7D', 'KC', '2S']],
      ['Two pair', 'Two different pairs', ['JS', 'JH', '4D', '4C', 'AS']],
      ['One pair', 'Two cards of the same rank', ['10S', '10H', 'AD', '8C', '3S']],
      ['High card', 'None of the above: highest card plays', ['AS', 'JH', '8D', '5C', '2S']],
    ];
    K.openModal(`<div class="sheet ranks"><h2>Hand rankings</h2><p class="sub">Best at the top. Your hand is the best five cards from your two plus the five on the table.</p>
      <ol class="rankrows">${rows.map(([n, d, cs], i) => `<li><span class="rk">${i + 1}</span><div class="rkmain"><b>${n}</b><small>${d}</small></div><span class="pkcards">${cs.map((c) => mini(c)).join('')}</span></li>`).join('')}</ol>
      <p class="sub">Equal hands are decided by the highest cards (kickers), and suits never break a tie. An ace can be high or low in a straight (A-2-3-4-5 is the lowest straight).</p>
      <div class="sheet-actions"><button class="btn primary" data-closemodal type="button">Got it</button></div></div>`);
  }

  function openRules() {
    K.openModal(`<div class="sheet rules"><h2>Texas Hold’em</h2><p class="sub">No-limit, played as a tournament. Last player with chips wins.</p>
      <h3>Each hand</h3><ul><li>Everyone gets two private cards. Five shared cards come out in stages: the flop (3), the turn (1) and the river (1).</li>
      <li>Make the best five-card hand from your two cards and the five on the table.</li></ul>
      <h3>Blinds and the button</h3><ul><li>The dealer button moves one seat each hand. The next two players post the small and big blind before the cards are dealt.</li>
      <li>Heads-up (two players): the dealer posts the small blind and acts first before the flop, last after it.</li>
      <li>Blinds go up every few hands (set by the host), which keeps the game moving.</li></ul>
      <h3>Betting</h3><ul><li><b>Fold</b> to give up the hand. <b>Check</b> if nobody has bet. <b>Call</b> to match the bet. <b>Bet / Raise</b> to put in more. <b>All-in</b> to push every chip.</li>
      <li>A raise must be at least as big as the previous bet or raise (the minimum is shown on the slider). An all-in for less is always allowed.</li>
      <li>A short all-in that is smaller than a full raise does not let players who already acted raise again. They can only call or fold.</li></ul>
      <h3>Pots and showdown</h3><ul><li>If someone goes all-in for less, extra bets go into a side pot that the short stack cannot win.</li>
      <li>Any bet nobody calls is returned. When betting ends, the best hand wins; equal hands split the pot. If everyone else folds, the last player wins without showing cards.</li></ul>
      <h3>Hand rankings (best first)</h3><ol class="rankings"><li>Royal flush: A K Q J 10, one suit</li><li>Straight flush: five in a row, one suit</li><li>Four of a kind</li><li>Full house: three of one rank + a pair</li>
      <li>Flush: five of one suit</li><li>Straight: five in a row (A can be high or low)</li><li>Three of a kind</li><li>Two pair</li><li>One pair</li><li>High card</li></ol>
      <h3>Away players</h3><p>If someone is away or takes longer than 45 seconds, anyone can make a move for them (check if free, otherwise fold).</p>
      <div class="sheet-actions"><button class="btn primary" data-closemodal type="button">Got it</button></div></div>`);
  }

  /* ---------------------------------------------------------------- events */
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-pk],[data-pkset],[data-pknudge],[data-refill]');
    if (!t) return;
    const d = t.dataset;
    if (d.refill !== undefined) { K.act({ type: 'refill', target: d.refill }).then((r) => { if (r) { const m = $('#modal'); if (m && !m.classList.contains('hidden')) K.closeModal(); } }); return; }
    if (d.pkset !== undefined) { setRaise(d.pkset); return; }
    if (d.pknudge !== undefined) { K.act({ type: 'autoplay', target: d.target }); return; }
    if (d.pk === 'raise') {
      const box = $('.pkraise'); const max = Number(box.dataset.max);
      const to = P.raise || Number(box.dataset.min);
      K.act({ type: 'act', action: to >= max ? 'allin' : 'raise', amount: to });
      return;
    }
    t.disabled = true;
    K.act({ type: 'act', action: d.pk }).finally(() => { t.disabled = false; });
  });
  document.addEventListener('input', (e) => {
    if (e.target.id === 'pkRange') setRaise(e.target.value);
    else if (e.target.id === 'pkNum') setRaise(e.target.value, true);
  });
  document.addEventListener('change', (e) => { if (e.target.id === 'pkNum') setRaise(e.target.value); });

  // Countdown, away-nudge visibility and the automatic "deal next hand" call.
  setInterval(() => {
    const v = K.S.view;
    if (!v || v.game !== 'poker' || !K.S.session) return;
    const now = serverNow(v);
    const cd = $('#pkCountdown');
    if (cd && v.nextAt) cd.textContent = Math.max(0, Math.ceil((v.nextAt - now) / 1000));
    const nb = $('[data-pknudge]');
    if (nb) {
      const t = v.players.find((p) => p.seat === v.turnSeat);
      nb.classList.toggle('hidden', !(t && (t.away || now - v.turnStartedAt > STALL_MS)));
    }
    if (v.phase === 'handEnd' && v.me && now >= v.nextAt + v.me.seat * 350 && Date.now() - P.lastNext > 3000) {
      P.lastNext = Date.now();
      K.act({ type: 'next' }, { quiet: true });
    }
  }, 400);

  K.poker = { renderGame, renderRoundInfo, renderTracker, renderOverlay, openStandings, openRules, openRanks, openRefill };
})();
