// Texas Hold'em (no-limit, tournament style) room state machine. Plain-JSON room, no I/O.
//
// Flow: lobby -> betting (preflop, flop, turn, river) -> handEnd -> next hand ... -> finished.
// Everyone starts with the same stack, blinds rise every few hands, busted players are out,
// and the last player with chips wins.
import { randomInt } from 'node:crypto';
import { GameError, MIN_PLAYERS, MAX_PLAYERS, makeDeck, shuffle, validateName } from './engine.js';
import { POKER_STACKS, POKER_LEVEL_HANDS, blindLevel, bestHand, compareScores, buildPots, pocketName } from './poker.js';
import { addPlayer, sys, presenceSig, isAway } from './room.js';

export const POKER_DEFAULTS = { maxPlayers: 8, startingChips: 1000, handsPerLevel: 10 };
export const STALL_MS = 45_000; // anyone may move for a player who has held the turn this long
const SHOWDOWN_PAUSE_MS = 7000;
const QUICK_PAUSE_MS = 3500;
const LOG_CAP = 40;

const bump = (room) => { room.v += 1; };
const byId = (room, pid) => room.players.find((p) => p.id === pid);
const n = (room) => room.players.length;

export function sanitizePokerSettings(input = {}, playerCount = 1) {
  const s = { ...POKER_DEFAULTS };
  const mp = Number(input.maxPlayers ?? s.maxPlayers);
  if (!Number.isInteger(mp) || mp < MIN_PLAYERS || mp > MAX_PLAYERS) {
    throw new GameError(`Table size must be between ${MIN_PLAYERS} and ${MAX_PLAYERS} players.`);
  }
  if (mp < playerCount) throw new GameError(`There are already ${playerCount} players seated.`);
  s.maxPlayers = mp;
  if (input.startingChips !== undefined) {
    if (!POKER_STACKS.includes(Number(input.startingChips))) throw new GameError('Unknown starting stack.');
    s.startingChips = Number(input.startingChips);
  }
  if (input.handsPerLevel !== undefined) {
    if (!POKER_LEVEL_HANDS.includes(Number(input.handsPerLevel))) throw new GameError('Unknown blind speed.');
    s.handsPerLevel = Number(input.handsPerLevel);
  }
  return s;
}

export function newPokerRoom(code, hostName, settingsInput, now = Date.now()) {
  const room = {
    code, v: 1, createdAt: now, game: 'poker', phase: 'lobby', hostId: null,
    settings: sanitizePokerSettings(settingsInput, 1),
    players: [], hands: {}, board: [], deck: [], street: null,
    dealerSeat: 0, sbSeat: -1, bbSeat: -1, turnSeat: 0, turnStartedAt: 0,
    currentBet: 0, minRaise: 0, fullRaiseBet: 0, handNo: 0, level: 0, outSeq: 0,
    result: null, nextAt: 0, revealed: false,
    log: [], logSeq: 0, chat: [], chatSeq: 0, reactions: [], reactSeq: 0,
  };
  const host = addPlayer(room, hostName, now, true);
  room.hostId = host.id;
  return { room, host };
}

export function updatePokerSettings(room, actorId, input) {
  if (actorId !== room.hostId) throw new GameError('Only the host can change settings.', 403);
  if (room.phase !== 'lobby') throw new GameError('Settings can only change in the lobby.');
  room.settings = sanitizePokerSettings({ ...room.settings, ...input }, n(room));
  bump(room);
}

// ---------- helpers ----------
function logLine(room, text, now = Date.now()) {
  room.log.push({ id: ++room.logSeq, text, t: now });
  if (room.log.length > LOG_CAP) room.log.splice(0, room.log.length - LOG_CAP);
}

const fmt = (x) => x.toLocaleString('en-US');
const suitChar = { S: '♠', H: '♥', D: '♦', C: '♣' };
const cardText = (c) => `${c.slice(0, -1)}${suitChar[c.slice(-1)]}`;

function nextSeatWhere(room, from, pred) {
  for (let i = 1; i <= n(room); i++) {
    const p = room.players[(from + i) % n(room)];
    if (pred(p)) return p.seat;
  }
  return from;
}

/** First seat at or after `from` that still has to act this round. */
function seekActor(room, from) {
  for (let i = 0; i < n(room); i++) {
    const p = room.players[(from + i) % n(room)];
    if (!p.folded && !p.allIn && p.toAct) return p.seat;
  }
  return ((from % n(room)) + n(room)) % n(room);
}

function put(p, amount) {
  p.chips -= amount; p.bet += amount; p.total += amount;
  if (p.chips === 0) p.allIn = true;
}

const potTotal = (room) => room.players.reduce((a, p) => a + p.total, 0);

// ---------- game flow ----------
export function startGame(room, actorId, now = Date.now()) {
  if (actorId !== room.hostId) throw new GameError('Only the host can start the game.', 403);
  if (room.phase !== 'lobby') throw new GameError('The game has already started.');
  if (n(room) < MIN_PLAYERS) throw new GameError(`Need at least ${MIN_PLAYERS} players to start.`);
  for (const p of room.players) {
    Object.assign(p, { chips: room.settings.startingChips, out: false, outAt: 0, kicked: false, bet: 0, total: 0, folded: true, allIn: false, toAct: false, canRaise: false, lastAct: '', show: false, inHand: false, handStart: 0, refill: false });
  }
  room.handNo = 0; room.level = 0; room.outSeq = 0; room.result = null; room.board = []; room.hands = {}; room.log = [];
  room.dealerSeat = (randomInt(n(room)) - 1 + n(room)) % n(room); // dealHand moves the button on, so this is random
  sys(room, 'Game started. Good luck!', now);
  dealHand(room, now);
}

export function dealHand(room, now = Date.now()) {
  for (const p of room.players) if (p.refill && p.out && !p.kicked) restore(room, p, now);
  const live = room.players.filter((p) => !p.out && p.chips > 0);
  if (live.length < 2) { finishGame(room, now); return; }
  room.handNo += 1;
  const per = room.settings.handsPerLevel;
  const level = per > 0 ? Math.floor((room.handNo - 1) / per) : 0;
  const { sb, bb } = blindLevel(room.settings.startingChips, level);
  if (level > room.level) { logLine(room, `Blinds go up to ${fmt(sb)}/${fmt(bb)}`, now); sys(room, `Blinds are now ${fmt(sb)}/${fmt(bb)}.`, now); }
  room.level = level;

  const inHand = (p) => live.includes(p);
  room.dealerSeat = nextSeatWhere(room, room.dealerSeat, inHand);
  const headsUp = live.length === 2;
  room.sbSeat = headsUp ? room.dealerSeat : nextSeatWhere(room, room.dealerSeat, inHand);
  room.bbSeat = nextSeatWhere(room, room.sbSeat, inHand);

  for (const p of room.players) {
    p.inHand = inHand(p); p.folded = !p.inHand; p.bet = 0; p.total = 0; p.allIn = false;
    p.toAct = false; p.canRaise = true; p.lastAct = ''; p.show = false; p.handStart = p.chips;
  }
  const deck = shuffle(makeDeck());
  room.hands = {};
  let seat = room.sbSeat;
  for (let i = 0; i < live.length; i++) { room.hands[room.players[seat].id] = [deck.pop(), deck.pop()]; seat = nextSeatWhere(room, seat, inHand); }
  room.deck = deck; room.board = []; room.result = null; room.revealed = false; room.street = 'preflop';

  const sbP = room.players[room.sbSeat], bbP = room.players[room.bbSeat];
  put(sbP, Math.min(sb, sbP.chips)); sbP.lastAct = 'SB';
  put(bbP, Math.min(bb, bbP.chips)); bbP.lastAct = 'BB';
  room.currentBet = bb; room.minRaise = bb; room.fullRaiseBet = bb;
  for (const p of room.players) p.toAct = !p.folded && !p.allIn;
  room.turnSeat = seekActor(room, headsUp ? room.sbSeat : room.bbSeat + 1);
  room.turnStartedAt = now;
  room.phase = 'betting';
  logLine(room, `Hand ${room.handNo}: ${room.players[room.dealerSeat].name} deals · blinds ${fmt(sb)}/${fmt(bb)}`, now);
  bump(room);
  settle(room, now);
}

/** Moves the hand forward after any change: next actor, next street, or the end of the hand. */
function settle(room, now) {
  for (let guard = 0; guard < 8; guard++) {
    const alive = room.players.filter((p) => !p.folded);
    if (alive.length <= 1) {
      const winner = alive[0] || room.players.find((p) => !p.out);
      awardUncontested(room, winner, now);
      return;
    }
    const active = alive.filter((p) => !p.allIn);
    const pending = active.filter((p) => p.toAct);
    const done = pending.length === 0 || (active.length <= 1 && (active.length === 0 || active[0].bet >= room.currentBet));
    if (!done) {
      const cur = room.players[room.turnSeat];
      if (!(cur && !cur.folded && !cur.allIn && cur.toAct)) {
        room.turnSeat = seekActor(room, room.turnSeat + 1);
        room.turnStartedAt = now;
      }
      return;
    }
    if (active.length <= 1 && !room.revealed) {
      room.revealed = true; // everyone left is all-in: cards go face up and the board runs out
      for (const p of alive) p.show = true;
      logLine(room, `All-in: ${alive.map((p) => `${p.name} shows ${room.hands[p.id].map(cardText).join(' ')}`).join(' · ')}`, now);
    }
    if (room.street === 'river') { showdown(room, now); return; }
    nextStreet(room, now);
  }
}

function nextStreet(room, now) {
  for (const p of room.players) {
    p.bet = 0; p.toAct = !p.folded && !p.allIn; p.canRaise = true;
    if (!p.allIn && !p.folded) p.lastAct = '';
  }
  room.currentBet = 0; room.fullRaiseBet = 0;
  room.minRaise = blindLevel(room.settings.startingChips, room.level).bb;
  room.deck.pop(); // burn card
  const deal = room.street === 'preflop' ? 3 : 1;
  const fresh = [];
  for (let i = 0; i < deal; i++) fresh.push(room.deck.pop());
  room.board.push(...fresh);
  room.street = { preflop: 'flop', flop: 'turn', turn: 'river' }[room.street];
  logLine(room, `${room.street[0].toUpperCase()}${room.street.slice(1)}: ${fresh.map(cardText).join(' ')}`, now);
  room.turnSeat = seekActor(room, room.dealerSeat + 1);
  room.turnStartedAt = now;
}

function showdown(room, now) {
  const alive = room.players.filter((p) => !p.folded);
  room.revealed = true;
  for (const p of alive) p.show = true;
  const hands = {};
  for (const p of alive) hands[p.id] = bestHand([...room.hands[p.id], ...room.board]);
  const pots = buildPots(room.players.map((p) => ({ id: p.id, total: p.total, folded: p.folded })));
  const won = {};
  const potResults = [];
  for (const pot of pots) {
    const elig = pot.eligible.map((id) => byId(room, id));
    if (elig.length === 1) { // uncalled bet returned
      elig[0].chips += pot.amount;
      potResults.push({ amount: pot.amount, refund: true, winners: [{ pid: elig[0].id, amount: pot.amount }] });
      continue;
    }
    let best = hands[elig[0].id].score;
    for (const p of elig) if (compareScores(hands[p.id].score, best) > 0) best = hands[p.id].score;
    const winners = elig.filter((p) => compareScores(hands[p.id].score, best) === 0)
      .sort((a, b) => ((a.seat - room.dealerSeat - 1 + n(room)) % n(room)) - ((b.seat - room.dealerSeat - 1 + n(room)) % n(room)));
    const share = Math.floor(pot.amount / winners.length);
    let rem = pot.amount - share * winners.length; // odd chips go to the first winner left of the button
    const paid = winners.map((p) => { const a = share + (rem > 0 ? 1 : 0); if (rem > 0) rem -= 1; p.chips += a; return { pid: p.id, amount: a }; });
    potResults.push({ amount: pot.amount, winners: paid });
    for (const w of paid) won[w.pid] = (won[w.pid] || 0) + w.amount;
  }
  room.result = {
    showdown: true, board: room.board.slice(), pots: potResults,
    hands: Object.fromEntries(alive.map((p) => [p.id, { name: hands[p.id].name, best: hands[p.id].cards }])),
    cards: Object.fromEntries(alive.map((p) => [p.id, room.hands[p.id].slice()])),
  };
  for (const [pid, amt] of Object.entries(won)) logLine(room, `${byId(room, pid).name} wins ${fmt(amt)} with ${hands[pid].name}`, now);
  finishHand(room, now, SHOWDOWN_PAUSE_MS);
}

function awardUncontested(room, winner, now) {
  const amount = potTotal(room);
  winner.chips += amount;
  room.result = { showdown: false, board: room.board.slice(), pots: [{ amount, winners: [{ pid: winner.id, amount }] }], hands: {}, cards: {} };
  logLine(room, `${winner.name} wins ${fmt(amount)} (everyone else folded)`, now);
  finishHand(room, now, QUICK_PAUSE_MS);
}

/** Puts a busted player back at the table with a fresh starting stack. */
function restore(room, p, now) {
  p.out = false; p.refill = false; p.outAt = 0; p.chips = room.settings.startingChips;
  p.inHand = false; p.folded = true; p.bet = 0; p.total = 0; p.allIn = false; p.toAct = false; p.lastAct = '';
  logLine(room, `${p.name} is back in with ${fmt(p.chips)} chips`, now);
  sys(room, `${p.name} was refilled by the host with ${fmt(p.chips)} chips.`, now);
}

/** Host gives a player who ran out of chips a fresh stack. Applied straight away between hands, or at the next deal. */
export function refillPlayer(room, actorId, targetId, now = Date.now()) {
  if (actorId !== room.hostId) throw new GameError('Only the host can refill players.', 403);
  if (room.phase !== 'betting' && room.phase !== 'handEnd') throw new GameError('Players can only be refilled during the game.');
  const t = byId(room, targetId);
  if (!t) throw new GameError('Player not found.');
  if (!t.out || t.kicked) throw new GameError(t.kicked ? 'Removed players cannot be refilled.' : 'That player still has chips.');
  if (t.refill) throw new GameError('That player is already being refilled.');
  if (room.phase === 'handEnd') restore(room, t, now);
  else { t.refill = true; logLine(room, `${t.name} will be refilled next hand`, now); }
  bump(room);
}

function eliminate(room, p, now) {
  p.out = true; p.chips = 0; p.outAt = ++room.outSeq;
  logLine(room, `${p.name} is out (${ordinal(placeOf(room, p))} place)`, now);
}

/** Finishing place: winner 1st; busted players rank by how late they went out (provisional until the game ends). */
export function placeOf(room, p) {
  const alive = room.players.filter((x) => !x.out).length;
  if (!p.out) return room.phase === 'finished' ? 1 : 0;
  return 1 + alive + room.players.filter((x) => x.out && x.outAt > p.outAt).length;
}

const ordinal = (i) => (i === 1 ? '1st' : i === 2 ? '2nd' : i === 3 ? '3rd' : `${i}th`);

function finishHand(room, now, pause) {
  for (const p of room.players) { p.bet = 0; p.toAct = false; }
  const busted = room.players.filter((p) => !p.out && p.inHand && p.chips === 0).sort((a, b) => a.handStart - b.handStart);
  for (const p of busted) eliminate(room, p, now);
  room.result.busted = busted.map((p) => p.id);
  room.nextAt = now + pause;
  room.phase = 'handEnd';
  checkGameOver(room, now);
  bump(room);
}

function finishGame(room, now) {
  const survivors = room.players.filter((p) => !p.out);
  room.phase = 'finished';
  if (survivors[0]) { sys(room, `Game over! ${survivors[0].name} wins the tournament.`, now); logLine(room, `${survivors[0].name} wins the tournament`, now); }
  bump(room);
}

function checkGameOver(room, now) {
  if (room.players.filter((p) => !p.out).length < 2 && room.phase !== 'finished') finishGame(room, now);
}

/** Anyone may deal the next hand once the pause is over; repeat or early calls are harmless. */
export function nextHand(room, actorId, now = Date.now()) {
  if (!byId(room, actorId)) throw new GameError('You are not at this table.', 403);
  if (room.phase !== 'handEnd' || now < room.nextAt) return;
  dealHand(room, now);
}

export function playAgain(room, actorId, now = Date.now()) {
  if (actorId !== room.hostId) throw new GameError('Only the host can start a new game.', 403);
  if (room.phase !== 'finished') throw new GameError('The game is not finished yet.');
  room.phase = 'lobby'; room.hands = {}; room.board = []; room.deck = []; room.result = null; room.street = null; room.log = [];
  room.players = room.players.filter((p) => !p.kicked);
  room.players.forEach((p, i) => { p.seat = i; p.chips = 0; p.out = false; p.inHand = false; p.refill = false; });
  sys(room, 'Back to the lobby for a rematch.', now);
  bump(room);
}

// ---------- betting ----------
export function act(room, pid, action, amount, now = Date.now()) {
  if (room.phase !== 'betting') throw new GameError('No hand is being played right now.');
  const p = byId(room, pid);
  if (!p || p.seat !== room.turnSeat) throw new GameError('It is not your turn.');
  const toCall = Math.max(0, room.currentBet - p.bet);

  if (action === 'fold') {
    p.folded = true; p.toAct = false; p.lastAct = 'Fold';
    logLine(room, `${p.name} folds`, now);
  } else if (action === 'check') {
    if (toCall > 0) throw new GameError(`You need to call ${fmt(toCall)}, raise or fold.`);
    p.toAct = false; p.lastAct = 'Check';
    logLine(room, `${p.name} checks`, now);
  } else if (action === 'call' || action === 'raise' || action === 'allin') {
    const maxTo = p.bet + p.chips;
    let to = action === 'allin' ? maxTo : action === 'call' ? Math.min(room.currentBet, maxTo) : Math.floor(Number(amount));
    if (!Number.isFinite(to)) throw new GameError('Enter a valid amount.');
    if (action === 'call' && toCall === 0) throw new GameError('Nothing to call. You can check instead.');
    if (to > maxTo) throw new GameError(`You only have ${fmt(p.chips)} chips.`);
    if (to <= room.currentBet) {
      if (action === 'raise') throw new GameError(`A raise must be more than the current bet of ${fmt(room.currentBet)}.`);
      // call (possibly all-in for less)
      put(p, to - p.bet); p.toAct = false; p.lastAct = p.allIn ? 'All-in' : 'Call';
      logLine(room, p.allIn ? `${p.name} is all-in for ${fmt(p.bet)}` : `${p.name} calls ${fmt(toCall)}`, now);
    } else {
      if (!p.canRaise) throw new GameError('Betting was not reopened. You can only call or fold.');
      const minTo = room.currentBet + room.minRaise;
      if (to < minTo && to !== maxTo) throw new GameError(`The minimum raise is to ${fmt(minTo)}.`);
      const opening = room.currentBet === 0;
      put(p, to - p.bet);
      const inc = to - room.currentBet;
      let full = false;
      if (inc >= room.minRaise) { room.minRaise = inc; room.fullRaiseBet = to; full = true; }
      else if (to - room.fullRaiseBet >= room.minRaise) { room.fullRaiseBet = to; full = true; } // short all-ins add up to a full raise
      room.currentBet = to;
      for (const o of room.players) {
        if (o === p || o.folded || o.allIn) continue;
        if (full) { o.toAct = true; o.canRaise = true; } else { if (!o.toAct) o.canRaise = false; o.toAct = true; }
      }
      p.toAct = false; p.lastAct = p.allIn ? 'All-in' : opening ? 'Bet' : 'Raise';
      logLine(room, p.allIn ? `${p.name} is all-in for ${fmt(to)}` : `${p.name} ${opening ? 'bets' : 'raises to'} ${fmt(to)}`, now);
    }
  } else {
    throw new GameError('Unknown action.');
  }
  settle(room, now);
  bump(room);
}

/** Anyone can nudge a player who is away or has sat on the turn for too long: check if free, otherwise fold. */
export function autoplayFor(room, actorId, targetId, now = Date.now()) {
  if (!byId(room, actorId)) throw new GameError('You are not at this table.', 403);
  if (room.phase !== 'betting') throw new GameError('Nothing to play right now.');
  const target = room.players[room.turnSeat];
  if (!target || target.id !== targetId) throw new GameError('It is no longer that player\'s turn.');
  const stalled = now - room.turnStartedAt > STALL_MS;
  if (target.id !== actorId && !isAway(target, now) && !stalled) throw new GameError(`${target.name} is still thinking. Give them a moment.`);
  const free = room.currentBet - target.bet <= 0;
  act(room, target.id, free ? 'check' : 'fold', 0, now);
  sys(room, `${target.name} ran out of time, so a move was made for them.`, now);
}

/** Host removes a player mid-game: they fold and are out; their chips leave the game. */
export function kickPlayer(room, actorId, targetId, now = Date.now()) {
  if (actorId !== room.hostId) throw new GameError('Only the host can remove players.', 403);
  if (room.phase !== 'betting' && room.phase !== 'handEnd') throw new GameError('Players can only be removed during a hand.');
  if (targetId === room.hostId) throw new GameError('The host cannot be removed.');
  const t = byId(room, targetId);
  if (!t || t.out) throw new GameError('Player not found.');
  if (room.players.filter((p) => !p.out).length <= MIN_PLAYERS) throw new GameError('At least 2 players are needed to keep playing.');
  if (room.phase === 'betting' && !t.folded) { t.folded = true; t.toAct = false; t.lastAct = 'Removed'; }
  t.kicked = true;
  sys(room, `${t.name} was removed by the host.`, now);
  eliminate(room, t, now);
  if (room.phase === 'betting') settle(room, now); else checkGameOver(room, now);
  bump(room);
}

// ---------- action dispatcher + view ----------
export function handleAction(room, pid, body, now) {
  switch (body.type) {
    case 'start': startGame(room, pid, now); break;
    case 'act': act(room, pid, String(body.action), body.amount, now); break;
    case 'next': nextHand(room, pid, now); break;
    case 'again': playAgain(room, pid, now); break;
    case 'autoplay': autoplayFor(room, pid, String(body.target), now); break;
    case 'refill': refillPlayer(room, pid, String(body.target), now); break;
    case 'kick': kickPlayer(room, pid, String(body.target), now); break;
    case 'settings': updatePokerSettings(room, pid, body.settings || {}); break;
    default: return false;
  }
  return true;
}

export function pokerView(room, pid, now = Date.now()) {
  const me = byId(room, pid);
  const inGame = room.phase !== 'lobby';
  const betting = room.phase === 'betting';
  const myTurn = !!me && betting && room.turnSeat === me.seat && !me.folded && !me.allIn;
  const hand = inGame && me && me.inHand ? room.hands[pid] ?? [] : [];
  const toCall = me && betting ? Math.max(0, room.currentBet - me.bet) : 0;
  const lvl = blindLevel(room.settings.startingChips, room.level);
  const per = room.settings.handsPerLevel;
  const nextLvl = per > 0 && room.level < 13 ? blindLevel(room.settings.startingChips, room.level + 1) : null;
  let myHandName = null;
  if (hand.length === 2 && me && !me.folded) myHandName = room.board.length >= 3 ? bestHand([...hand, ...room.board]).name : pocketName(hand);
  return {
    v: room.v, game: 'poker', ps: presenceSig(room, now), serverTime: now,
    code: room.code, phase: room.phase, hostId: room.hostId, settings: room.settings,
    me: me ? { id: me.id, seat: me.seat } : null,
    players: room.players.map((p) => ({
      id: p.id, name: p.name, seat: p.seat, away: isAway(p, now),
      chips: inGame ? p.chips : 0, bet: inGame ? p.bet : 0, folded: !!p.folded, allIn: !!p.allIn, out: !!p.out, kicked: !!p.kicked, refill: !!p.refill,
      inHand: inGame && !!p.inHand && !p.folded, lastAct: inGame ? p.lastAct || '' : '', place: placeOf(room, p),
      cards: inGame && p.show && room.hands[p.id] ? room.hands[p.id] : null,
    })),
    street: room.street, board: room.board, pot: inGame ? potTotal(room) : 0,
    pots: (betting || room.phase === 'handEnd') && room.players.some((p) => !p.folded && p.allIn)
      ? buildPots(room.players.map((p) => ({ id: p.id, total: p.total, folded: p.folded }))).filter((x) => x.eligible.length > 1).map((x) => x.amount)
      : [],
    dealerSeat: inGame ? room.dealerSeat : null, sbSeat: inGame ? room.sbSeat : null, bbSeat: inGame ? room.bbSeat : null,
    turnSeat: betting ? room.turnSeat : null, turnStartedAt: betting ? room.turnStartedAt : 0,
    handNo: room.handNo, nextAt: room.phase === 'handEnd' ? room.nextAt : 0,
    blinds: { ...lvl, level: room.level + 1, next: nextLvl, handsLeft: per > 0 ? per - ((room.handNo - 1) % per) - 1 : null },
    currentBet: betting ? room.currentBet : 0,
    hand, myHandName,
    myTurn, toCall, callAmount: me ? Math.min(toCall, me.chips) : 0,
    canRaise: myTurn && me.canRaise && me.chips > toCall,
    minRaiseTo: myTurn ? Math.min(room.currentBet + room.minRaise, me.bet + me.chips) : 0,
    maxRaiseTo: myTurn ? me.bet + me.chips : 0,
    result: room.result, log: room.log.slice(-25),
    chat: room.chat, reactions: room.reactions,
  };
}

export { validateName };
