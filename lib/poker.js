// Pure Texas Hold'em rules: hand evaluation, side pots and blind levels. No I/O.
import { rankValue, suitOf } from './engine.js';

export const POKER_STACKS = [500, 1000, 2000, 5000];
export const POKER_LEVEL_HANDS = [0, 5, 10, 15]; // hands per blind level; 0 = blinds never rise
export const BLIND_MULTS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128];

/** Small and big blind for a blind level (big blind is always even). */
export function blindLevel(startingChips, level) {
  const bb0 = 2 * Math.max(1, Math.round(startingChips / 100));
  const bb = bb0 * BLIND_MULTS[Math.min(level, BLIND_MULTS.length - 1)];
  return { sb: bb / 2, bb };
}

// ---------- hand evaluation ----------
// A score is an array compared lexicographically:
// [category, ...tiebreakers]; categories 0 (high card) .. 8 (straight flush).
const val = (card) => rankValue(card) + 2; // 2..14

export function score5(cards) {
  const vals = cards.map(val).sort((a, b) => b - a);
  const flush = cards.every((c) => suitOf(c) === suitOf(cards[0]));
  let straightHigh = 0;
  if (new Set(vals).size === 5) {
    if (vals[0] - vals[4] === 4) straightHigh = vals[0];
    else if (vals[0] === 14 && vals[1] === 5 && vals[4] === 2) straightHigh = 5; // wheel: A-2-3-4-5
  }
  const counts = new Map();
  for (const v of vals) counts.set(v, (counts.get(v) || 0) + 1);
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const shape = groups.map((g) => g[1]).join('');
  const ordered = groups.map((g) => g[0]);
  if (straightHigh && flush) return [8, straightHigh];
  if (shape === '41') return [7, ...ordered];
  if (shape === '32') return [6, ...ordered];
  if (flush) return [5, ...vals];
  if (straightHigh) return [4, straightHigh];
  if (shape === '311') return [3, ...ordered];
  if (shape === '221') return [2, ...ordered];
  if (shape === '2111') return [1, ...ordered];
  return [0, ...vals];
}

export function compareScores(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

function combinations(arr, k, start = 0, cur = [], out = []) {
  if (cur.length === k) { out.push(cur.slice()); return out; }
  for (let i = start; i <= arr.length - (k - cur.length); i++) {
    cur.push(arr[i]); combinations(arr, k, i + 1, cur, out); cur.pop();
  }
  return out;
}

/** Best five-card hand from 5 to 7 cards. Returns null with fewer than five cards. */
export function bestHand(cards) {
  if (cards.length < 5) return null;
  let best = null;
  for (const combo of combinations(cards, 5)) {
    const score = score5(combo);
    if (!best || compareScores(score, best.score) > 0) best = { score, cards: combo };
  }
  best.name = handName(best.score);
  return best;
}

const VALUE_NAME = { 14: 'Ace', 13: 'King', 12: 'Queen', 11: 'Jack', 10: 'Ten', 9: 'Nine', 8: 'Eight', 7: 'Seven', 6: 'Six', 5: 'Five', 4: 'Four', 3: 'Three', 2: 'Two' };
const plural = (v) => (v === 6 ? 'Sixes' : `${VALUE_NAME[v]}s`);

export function handName(s) {
  switch (s[0]) {
    case 8: return s[1] === 14 ? 'Royal flush' : `Straight flush, ${VALUE_NAME[s[1]]} high`;
    case 7: return `Four of a kind, ${plural(s[1])}`;
    case 6: return `Full house, ${plural(s[1])} over ${plural(s[2])}`;
    case 5: return `Flush, ${VALUE_NAME[s[1]]} high`;
    case 4: return `Straight, ${VALUE_NAME[s[1]]} high`;
    case 3: return `Three of a kind, ${plural(s[1])}`;
    case 2: return `Two pair, ${plural(s[1])} and ${plural(s[2])}`;
    case 1: return `Pair of ${plural(s[1])}`;
    default: return `${VALUE_NAME[s[1]]} high`;
  }
}

/** Describes two hole cards before the flop, e.g. "Pocket Kings" or "Ace King suited". */
export function pocketName(two) {
  const [a, b] = two.map(val).sort((x, y) => y - x);
  if (a === b) return `Pocket ${plural(a)}`;
  return `${VALUE_NAME[a]} ${VALUE_NAME[b]}${suitOf(two[0]) === suitOf(two[1]) ? ' suited' : ''}`;
}

// ---------- pots ----------
/**
 * Main pot and side pots from each player's total contribution to the hand.
 * entries: [{ id, total, folded }]. Folded players' chips stay in the pots they
 * paid into but they can never win them. A pot with a single eligible player is
 * an uncalled bet coming back to that player.
 */
export function buildPots(entries) {
  const levels = [...new Set(entries.filter((e) => e.total > 0 && !e.folded).map((e) => e.total))].sort((a, b) => a - b);
  const pots = [];
  let prev = 0;
  for (const level of levels) {
    let amount = 0;
    for (const e of entries) amount += Math.max(0, Math.min(e.total, level) - prev);
    pots.push({ amount, eligible: entries.filter((e) => !e.folded && e.total >= level).map((e) => e.id) });
    prev = level;
  }
  const leftover = entries.reduce((a, e) => a + Math.max(0, e.total - prev), 0); // folded chips above the top live bet
  if (leftover > 0 && pots.length) pots[pots.length - 1].amount += leftover;
  return pots;
}
