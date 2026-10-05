// Pure Kachuful rules. No I/O, no globals: easy to test and reuse.
import { randomInt } from 'node:crypto';

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 8;
export const SUITS = ['S', 'D', 'C', 'H']; // trump rotation: spades, diamonds, clubs, hearts
export const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
export const ROUND_STYLES = ['down', 'up', 'updown'];
export const SCORING = ['classic', 'penalty'];

export class GameError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'GameError';
    this.status = status;
  }
}

export const suitOf = (card) => card.slice(-1);
export const rankOf = (card) => card.slice(0, -1);
export const rankValue = (card) => RANKS.indexOf(rankOf(card));

export function makeDeck() {
  const deck = [];
  for (const s of SUITS) for (const r of RANKS) deck.push(r + s);
  return deck;
}

/** Fisher-Yates with a cryptographically strong RNG (injectable for tests). */
export function shuffle(deck, rand = (n) => randomInt(n)) {
  const a = deck.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Most cards that can be dealt to each player in a round. */
export function maxCardsFor(playerCount) {
  return Math.min(13, Math.floor(52 / playerCount));
}

/** Cards-per-player for every round of a game. */
export function roundPlan(playerCount, style) {
  const max = maxCardsFor(playerCount);
  const down = [];
  for (let c = max; c >= 1; c--) down.push(c);
  const up = down.slice().reverse();
  if (style === 'up') return up;
  if (style === 'updown') return up.concat(down.slice(1)); // 1..max..1
  return down;
}

export const trumpFor = (roundIndex) => SUITS[roundIndex % SUITS.length];

/** Cards a player may legally play given the cards already on the table. */
export function legalPlays(hand, trick) {
  if (!trick.length) return hand.slice();
  const lead = suitOf(trick[0].card);
  const follow = hand.filter((c) => suitOf(c) === lead);
  return follow.length ? follow : hand.slice();
}

/** Winning play of a completed trick. */
export function trickWinner(plays, trump) {
  const lead = suitOf(plays[0].card);
  const pool = plays.filter((p) => suitOf(p.card) === trump);
  const candidates = pool.length ? pool : plays.filter((p) => suitOf(p.card) === lead);
  let best = candidates[0];
  for (const p of candidates) if (rankValue(p.card) > rankValue(best.card)) best = p;
  return best;
}

/**
 * The one bid the dealer (last bidder) may not make, or null.
 * "Hook rule": total bids may never equal the number of tricks available.
 */
export function forbiddenBid(bidsSum, cards, isLastBidder) {
  if (!isLastBidder) return null;
  const f = cards - bidsSum;
  return f >= 0 && f <= cards ? f : null;
}

export function scoreRound(bid, won, scoring = 'classic') {
  if (bid === won) return 10 + bid;
  return scoring === 'penalty' ? -Math.abs(bid - won) : 0;
}

export function validateName(raw) {
  const name = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (name.length < 1) throw new GameError('Please enter a player name.');
  if (name.length > 16) throw new GameError('Names can be at most 16 characters.');
  return name;
}
