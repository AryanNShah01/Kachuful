// Room state machine. Pure functions over a plain-JSON room object (no I/O),
// so the same code runs in the API, the dev server and the simulation tests.
import { randomBytes } from 'node:crypto';
import {
  GameError, MIN_PLAYERS, MAX_PLAYERS, ROUND_STYLES, SCORING, SUITS,
  makeDeck, shuffle, roundPlan, trumpFor, legalPlays, trickWinner,
  forbiddenBid, scoreRound, validateName, rankValue, suitOf,
} from './engine.js';

export const AWAY_MS = 60_000;
export const REACTIONS = ['😂', '👏', '🔥', '😮', '😭', '🤔', '😎', '👀', '💀', '🎉', '❤️', '🙏'];
const CHAT_CAP = 150;
const REACTION_CAP = 40;
const CHAT_MAX_LEN = 300;
const CHAT_MIN_GAP_MS = 600;
const REACTION_MIN_GAP_MS = 350;

export const DEFAULT_SETTINGS = { maxPlayers: 6, roundStyle: 'down', scoring: 'classic' };

const newId = () => randomBytes(4).toString('hex');
export const newToken = () => randomBytes(16).toString('hex');

export function sanitizeSettings(input = {}, playerCount = 1) {
  const s = { ...DEFAULT_SETTINGS };
  const mp = Number(input.maxPlayers ?? s.maxPlayers);
  if (!Number.isInteger(mp) || mp < MIN_PLAYERS || mp > MAX_PLAYERS) {
    throw new GameError(`Table size must be between ${MIN_PLAYERS} and ${MAX_PLAYERS} players.`);
  }
  if (mp < playerCount) throw new GameError(`There are already ${playerCount} players seated.`);
  s.maxPlayers = mp;
  if (input.roundStyle !== undefined) {
    if (!ROUND_STYLES.includes(input.roundStyle)) throw new GameError('Unknown round style.');
    s.roundStyle = input.roundStyle;
  }
  if (input.scoring !== undefined) {
    if (!SCORING.includes(input.scoring)) throw new GameError('Unknown scoring mode.');
    s.scoring = input.scoring;
  }
  return s;
}

export function newRoom(code, hostName, settingsInput, now = Date.now()) {
  const room = {
    code, v: 1, createdAt: now, game: 'kachuful', phase: 'lobby', hostId: null,
    settings: sanitizeSettings(settingsInput, 1),
    players: [], roundNo: -1, plan: [], cards: 0, trump: null, dealerSeat: 0,
    hands: {}, bids: {}, won: {}, trick: [], turnSeat: 0,
    lastTrick: null, trickCount: 0, history: [], chat: [], chatSeq: 0, reactions: [], reactSeq: 0,
  };
  const host = addPlayer(room, hostName, now, true);
  room.hostId = host.id;
  return { room, host };
}

const bump = (room) => { room.v += 1; };
const seatOf = (room, pid) => room.players.findIndex((p) => p.id === pid);
const byId = (room, pid) => room.players.find((p) => p.id === pid);
const n = (room) => room.players.length;

export function addPlayer(room, rawName, now = Date.now(), silent = false) {
  const name = validateName(rawName);
  if (room.phase !== 'lobby') throw new GameError('This game has already started. Use a transfer code to take over your seat.');
  if (room.players.length >= room.settings.maxPlayers) throw new GameError('This table is full.');
  if (room.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
    throw new GameError('That name is already taken at this table.');
  }
  const player = { id: newId(), name, token: newToken(), seat: room.players.length, lastSeen: now, score: 0 };
  room.players.push(player);
  if (!silent) sys(room, `${name} joined the table`, now);
  bump(room);
  return player;
}

export function removePlayer(room, actorId, targetId, now = Date.now()) {
  if (room.phase !== 'lobby') throw new GameError('Players can only leave from the lobby.');
  const target = byId(room, targetId);
  if (!target) throw new GameError('Player not found.');
  if (actorId !== targetId && actorId !== room.hostId) throw new GameError('Only the host can remove other players.', 403);
  room.players = room.players.filter((p) => p.id !== targetId);
  room.players.forEach((p, i) => { p.seat = i; });
  if (room.hostId === targetId && room.players.length) {
    room.hostId = room.players[0].id;
    sys(room, `${room.players[0].name} is now the host`, now);
  }
  sys(room, actorId === targetId ? `${target.name} left the table` : `${target.name} was removed by the host`, now);
  bump(room);
}

/**
 * Host removes a player after the game has started. The table is re-seated and the
 * round in progress is dealt again (same card count) so no one is left with a stale hand.
 */
export function kickMidGame(room, actorId, targetId, now = Date.now()) {
  if (actorId !== room.hostId) throw new GameError('Only the host can remove players.', 403);
  if (!['bidding', 'playing', 'roundEnd'].includes(room.phase)) throw new GameError('Players can only be removed during a round.');
  if (targetId === room.hostId) throw new GameError('The host cannot be removed.');
  const target = byId(room, targetId);
  if (!target) throw new GameError('Player not found.');
  if (n(room) <= MIN_PLAYERS) throw new GameError(`At least ${MIN_PLAYERS} players are needed to keep playing.`);

  const oldDealer = room.players[room.dealerSeat];
  const oldDealerSeat = room.dealerSeat;
  room.players = room.players.filter((p) => p.id !== targetId);
  room.players.forEach((p, i) => { p.seat = i; });
  delete room.hands[targetId]; delete room.bids[targetId]; delete room.won[targetId];
  const keep = oldDealer && oldDealer.id !== targetId ? seatOf(room, oldDealer.id) : oldDealerSeat % n(room);
  room.dealerSeat = (keep - 1 + n(room)) % n(room); // dealRound moves it forward again
  sys(room, `${target.name} was removed by the host.`, now);

  if (room.phase === 'roundEnd') { bump(room); return; }
  room.roundNo -= 1;
  dealRound(room, now); // re-deal this round for the remaining players
}

export function updateSettings(room, actorId, input) {
  if (actorId !== room.hostId) throw new GameError('Only the host can change settings.', 403);
  if (room.phase !== 'lobby') throw new GameError('Settings can only change in the lobby.');
  room.settings = sanitizeSettings({ ...room.settings, ...input }, n(room));
  bump(room);
}

export function startGame(room, actorId, now = Date.now()) {
  if (actorId !== room.hostId) throw new GameError('Only the host can start the game.', 403);
  if (room.phase !== 'lobby') throw new GameError('The game has already started.');
  if (n(room) < MIN_PLAYERS) throw new GameError(`Need at least ${MIN_PLAYERS} players to start.`);
  room.players.forEach((p) => { p.score = 0; });
  room.history = [];
  room.plan = roundPlan(n(room), room.settings.roundStyle);
  room.roundNo = -1;
  room.dealerSeat = n(room) - 1; // so the first bidder is the host (seat 0)
  room.lastTrick = null;
  room.trickCount = 0;
  sys(room, 'Game started. Good luck!', now);
  dealRound(room, now);
}

export function dealRound(room, now = Date.now()) {
  room.roundNo += 1;
  room.cards = room.plan[room.roundNo];
  room.trump = trumpFor(room.roundNo);
  room.dealerSeat = (room.dealerSeat + 1) % n(room);
  const deck = shuffle(makeDeck());
  room.hands = {}; room.bids = {}; room.won = {};
  for (const p of room.players) {
    room.hands[p.id] = deck.splice(0, room.cards);
    room.won[p.id] = 0;
  }
  room.trick = [];
  room.lastTrick = null;
  room.turnSeat = (room.dealerSeat + 1) % n(room);
  room.phase = 'bidding';
  const dealer = room.players[room.dealerSeat].name;
  sys(room, `Round ${room.roundNo + 1}/${room.plan.length}: ${room.cards} card${room.cards > 1 ? 's' : ''}, trump ${suitName(room.trump)}. ${dealer} deals.`, now);
  bump(room);
}

const suitName = (s) => ({ S: '♠ Spades', D: '♦ Diamonds', C: '♣ Clubs', H: '♥ Hearts' }[s]);

const bidsSum = (room) => Object.values(room.bids).reduce((a, b) => a + b, 0);
const isLastBidder = (room) => Object.keys(room.bids).length === n(room) - 1;

export function currentForbiddenBid(room) {
  return forbiddenBid(bidsSum(room), room.cards, isLastBidder(room));
}

export function placeBid(room, pid, bid) {
  if (room.phase !== 'bidding') throw new GameError('It is not the bidding phase.');
  const seat = seatOf(room, pid);
  if (seat !== room.turnSeat) throw new GameError('It is not your turn to bid.');
  if (!Number.isInteger(bid) || bid < 0 || bid > room.cards) throw new GameError(`Bid a number from 0 to ${room.cards}.`);
  if (bid === currentForbiddenBid(room)) throw new GameError(`As dealer you cannot bid ${bid}: the total would equal the tricks available.`);
  room.bids[pid] = bid;
  if (Object.keys(room.bids).length === n(room)) {
    room.phase = 'playing';
    room.turnSeat = (room.dealerSeat + 1) % n(room);
  } else {
    room.turnSeat = (room.turnSeat + 1) % n(room);
  }
  bump(room);
}

export function playCard(room, pid, card, now = Date.now()) {
  if (room.phase !== 'playing') throw new GameError('It is not the playing phase.');
  const seat = seatOf(room, pid);
  if (seat !== room.turnSeat) throw new GameError('It is not your turn.');
  const hand = room.hands[pid];
  if (!hand.includes(card)) throw new GameError('You do not hold that card.');
  if (!legalPlays(hand, room.trick).includes(card)) throw new GameError('You must follow the suit that was led.');
  room.hands[pid] = hand.filter((c) => c !== card);
  room.trick.push({ pid, card });

  if (room.trick.length < n(room)) {
    room.turnSeat = (room.turnSeat + 1) % n(room);
    bump(room);
    return;
  }
  const win = trickWinner(room.trick, room.trump);
  room.won[win.pid] += 1;
  room.trickCount += 1;
  room.lastTrick = { id: room.trickCount, plays: room.trick, winner: win.pid, round: room.roundNo };
  room.trick = [];
  room.turnSeat = seatOf(room, win.pid);
  if (room.players.every((p) => room.hands[p.id].length === 0)) endRound(room, now);
  bump(room);
}

function endRound(room, now) {
  const results = room.players.map((p) => {
    const bid = room.bids[p.id];
    const won = room.won[p.id];
    const pts = scoreRound(bid, won, room.settings.scoring);
    p.score += pts;
    return { pid: p.id, bid, won, pts };
  });
  room.history.push({ round: room.roundNo, cards: room.cards, trump: room.trump, results });
  if (room.roundNo >= room.plan.length - 1) {
    room.phase = 'finished';
    const top = Math.max(...room.players.map((p) => p.score));
    const winners = room.players.filter((p) => p.score === top).map((p) => p.name);
    sys(room, winners.length > 1 ? `Game over! Tie between ${winners.join(' & ')} on ${top} points.` : `Game over! ${winners[0]} wins with ${top} points.`, now);
  } else {
    room.phase = 'roundEnd';
  }
}

export function nextRound(room, actorId, now = Date.now()) {
  if (actorId !== room.hostId) throw new GameError('Only the host can deal the next round.', 403);
  if (room.phase !== 'roundEnd') return; // already dealt (double tap / stale screen): nothing to do
  dealRound(room, now);
}

export function playAgain(room, actorId, now = Date.now()) {
  if (actorId !== room.hostId) throw new GameError('Only the host can start a new game.', 403);
  if (room.phase !== 'finished') throw new GameError('The game is not finished yet.');
  room.phase = 'lobby';
  room.roundNo = -1; room.plan = []; room.cards = 0; room.trump = null;
  room.hands = {}; room.bids = {}; room.won = {}; room.trick = []; room.lastTrick = null;
  room.history = [];
  room.players.forEach((p) => { p.score = 0; });
  sys(room, 'Back to the lobby for a rematch.', now);
  bump(room);
}

/** Host closes the table for everyone; the store deletes it right after. */
export function closeRoom(room, actorId) {
  if (actorId !== room.hostId) throw new GameError('Only the host can close the table.', 403);
  room.closed = true;
}

export function isAway(player, now = Date.now()) {
  return now - player.lastSeen > AWAY_MS;
}

/** Anyone can nudge along a turn held by a player who has been away for a while. */
export function autoplayFor(room, actorId, targetId, now = Date.now()) {
  if (!byId(room, actorId)) throw new GameError('You are not at this table.', 403);
  if (room.phase !== 'bidding' && room.phase !== 'playing') throw new GameError('Nothing to play right now.');
  const target = room.players[room.turnSeat];
  if (!target || target.id !== targetId) throw new GameError('It is no longer that player\'s turn.');
  if (target.id !== actorId && !isAway(target, now)) throw new GameError(`${target.name} is still here. Give them a moment.`);
  if (room.phase === 'bidding') {
    const forbidden = currentForbiddenBid(room);
    placeBid(room, target.id, forbidden === 0 ? 1 : 0);
  } else {
    const legal = legalPlays(room.hands[target.id], room.trick);
    const lowest = legal.slice().sort((a, b) => rankValue(a) - rankValue(b))[0];
    playCard(room, target.id, lowest, now);
  }
  sys(room, `${target.name} was away, so a move was made for them.`, now);
  bump(room);
}

// ---------- chat & reactions ----------

export function sys(room, text, now = Date.now()) {
  room.chat.push({ id: ++room.chatSeq, pid: null, name: '', text, t: now, sys: true });
  if (room.chat.length > CHAT_CAP) room.chat.splice(0, room.chat.length - CHAT_CAP);
}

export function addChat(room, pid, rawText, now = Date.now()) {
  const p = byId(room, pid);
  if (!p) throw new GameError('You are not at this table.', 403);
  const text = String(rawText ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, CHAT_MAX_LEN);
  if (!text) throw new GameError('Message is empty.');
  if (p.lastChatAt && now - p.lastChatAt < CHAT_MIN_GAP_MS) throw new GameError('You are sending messages too fast.', 429);
  p.lastChatAt = now;
  room.chat.push({ id: ++room.chatSeq, pid, name: p.name, text, t: now });
  if (room.chat.length > CHAT_CAP) room.chat.splice(0, room.chat.length - CHAT_CAP);
  bump(room);
}

export function addReaction(room, pid, emoji, now = Date.now()) {
  const p = byId(room, pid);
  if (!p) throw new GameError('You are not at this table.', 403);
  if (!REACTIONS.includes(emoji)) throw new GameError('Unknown reaction.');
  if (p.lastReactAt && now - p.lastReactAt < REACTION_MIN_GAP_MS) throw new GameError('Slow down a little.', 429);
  p.lastReactAt = now;
  room.reactions = room.reactions.filter((r) => now - r.t < 30_000);
  room.reactions.push({ id: ++room.reactSeq, pid, emoji, t: now });
  if (room.reactions.length > REACTION_CAP) room.reactions.splice(0, room.reactions.length - REACTION_CAP);
  bump(room);
}

// ---------- per-player view (hides everyone else's hand and all tokens) ----------

export function presenceSig(room, now = Date.now()) {
  return room.players.map((p) => (isAway(p, now) ? '1' : '0')).join('');
}

export function viewFor(room, pid, now = Date.now()) {
  const me = byId(room, pid);
  const inGame = room.phase !== 'lobby';
  const myTurn = !!me && (room.phase === 'bidding' || room.phase === 'playing') && room.turnSeat === me.seat;
  const hand = inGame && me ? room.hands[pid] ?? [] : [];
  return {
    v: room.v,
    game: 'kachuful',
    ps: presenceSig(room, now),
    serverTime: now,
    code: room.code,
    phase: room.phase,
    hostId: room.hostId,
    settings: room.settings,
    me: me ? { id: me.id, seat: me.seat } : null,
    players: room.players.map((p) => ({
      id: p.id, name: p.name, seat: p.seat, score: p.score,
      away: isAway(p, now),
      bid: inGame ? room.bids[p.id] ?? null : null,
      won: inGame ? room.won[p.id] ?? 0 : 0,
      cardsLeft: inGame ? (room.hands[p.id] ?? []).length : 0,
    })),
    round: inGame ? { index: room.roundNo, total: room.plan.length, cards: room.cards, trump: room.trump, dealerSeat: room.dealerSeat } : null,
    turnSeat: room.phase === 'bidding' || room.phase === 'playing' ? room.turnSeat : null,
    hand,
    legal: myTurn && room.phase === 'playing' ? legalPlays(hand, room.trick) : [],
    forbiddenBid: myTurn && room.phase === 'bidding' ? currentForbiddenBid(room) : null,
    bidsTotal: room.phase === 'bidding' || room.phase === 'playing' ? bidsSum(room) : 0,
    trick: room.trick,
    lastTrick: room.lastTrick,
    history: room.history,
    chat: room.chat,
    reactions: room.reactions,
    suits: SUITS,
  };
}

export function findByToken(room, pid, token) {
  const p = byId(room, pid);
  if (!p || typeof token !== 'string' || token.length !== p.token.length) return null;
  // constant-time-ish compare
  let diff = 0;
  for (let i = 0; i < token.length; i++) diff |= token.charCodeAt(i) ^ p.token.charCodeAt(i);
  return diff === 0 ? p : null;
}

export function rotateToken(room, pid) {
  const p = byId(room, pid);
  p.token = newToken();
  bump(room);
  return p.token;
}

export function touch(room, pid, now = Date.now()) {
  const p = byId(room, pid);
  if (p) p.lastSeen = now;
}

export { suitOf };
