// Poker checks: hand ranking, side pots, and many random full tournaments with chip conservation.
import assert from 'node:assert/strict';
import { bestHand, compareScores, buildPots, blindLevel, score5, pocketName } from '../lib/poker.js';
import { newPokerRoom, startGame, act, nextHand, autoplayFor, kickPlayer, playAgain, pokerView, updatePokerSettings, refillPlayer, placeOf } from '../lib/pokerRoom.js';
import { addPlayer } from '../lib/room.js';
import { GameError } from '../lib/engine.js';

const pick = (a) => a[Math.floor(Math.random() * a.length)];
const cmp = (a, b) => compareScores(bestHand(a).score, bestHand(b).score);
const name = (c) => bestHand(c).name;

// ---------- hand ranking ----------
assert.equal(name(['AS', 'KS', 'QS', 'JS', '10S', '2D', '3C']), 'Royal flush');
assert.equal(name(['9H', '8H', '7H', '6H', '5H', 'AC', 'AD']), 'Straight flush, Nine high');
assert.equal(name(['AS', 'AH', 'AD', 'AC', 'KS', '2D', '3C']), 'Four of a kind, Aces');
assert.equal(name(['KS', 'KH', 'KD', '2C', '2S', '9D', '3C']), 'Full house, Kings over Twos');
assert.equal(name(['KS', 'KH', 'KD', '2C', '2S', '2D', '3C']), 'Full house, Kings over Twos'); // two trips: best full house
assert.equal(name(['2S', '9S', 'JS', '4S', '7S', 'AD', 'KC']), 'Flush, Jack high');
assert.equal(name(['5S', '6H', '7D', '8C', '9S', '2D', 'KC']), 'Straight, Nine high');
assert.equal(name(['AS', '2H', '3D', '4C', '5S', '9D', 'KC']), 'Straight, Five high'); // the wheel
assert.equal(name(['10S', 'JH', 'QD', 'KC', 'AS', '2D', '3C']), 'Straight, Ace high');
assert.equal(name(['QS', 'QH', 'QD', '2C', '5S', '9D', '3C']), 'Three of a kind, Queens');
assert.equal(name(['QS', 'QH', '5D', '5C', '9S', '9D', '3C']), 'Two pair, Queens and Nines'); // three pairs: best two
assert.equal(name(['6S', '6H', 'AD', '2C', '9S', '4D', '3C']), 'Pair of Sixes');
assert.equal(name(['AS', 'KH', '9D', '2C', '7S', '4D', '3C']), 'Ace high');
// ordering across categories and kickers
assert.ok(cmp(['AS', 'AH', 'KD', '2C', '3S'], ['KS', 'KH', 'QD', 'JC', '9S']) > 0);
assert.ok(cmp(['AS', 'AH', 'KD', '2C', '3S'], ['AD', 'AC', 'QD', 'JC', '9S']) > 0); // kicker K beats Q
assert.equal(cmp(['AS', 'AH', 'KD', '2C', '3S'], ['AD', 'AC', 'KH', '2S', '3D']), 0); // exact tie
assert.ok(cmp(['2S', '3H', '4D', '5C', '6S'], ['AS', '2H', '3D', '4C', '5S']) > 0); // six-high straight beats the wheel
assert.ok(cmp(['2S', '2H', '2D', '9C', '9S'], ['AS', 'AH', 'AD', 'AC', 'KS']) < 0); // quads beat full house
assert.ok(cmp(['2S', '5S', '9S', 'JS', 'KS'], ['AS', 'AH', 'AD', 'KC', 'QS']) > 0); // flush beats trips
assert.deepEqual(score5(['AS', 'KH', 'QD', 'JC', '9S']), [0, 14, 13, 12, 11, 9]);
assert.equal(pocketName(['KS', 'KH']), 'Pocket Kings');
assert.equal(pocketName(['AS', 'KS']), 'Ace King suited');
assert.equal(pocketName(['2D', 'AH']), 'Ace Two');
assert.equal(bestHand(['AS', 'KS']), null);

// ---------- blinds ----------
assert.deepEqual(blindLevel(1000, 0), { sb: 10, bb: 20 });
assert.deepEqual(blindLevel(5000, 0), { sb: 50, bb: 100 });
assert.deepEqual(blindLevel(500, 3), { sb: 20, bb: 40 });

// ---------- side pots ----------
{
  // A all-in 100, B all-in 300, C calls 300, D folded after putting in 50
  const pots = buildPots([{ id: 'A', total: 100 }, { id: 'B', total: 300 }, { id: 'C', total: 300 }, { id: 'D', total: 50, folded: true }]);
  assert.deepEqual(pots, [{ amount: 350, eligible: ['A', 'B', 'C'] }, { amount: 400, eligible: ['B', 'C'] }]);
  assert.equal(pots.reduce((a, p) => a + p.amount, 0), 750);
  // uncalled bet: A bets 500, B all-in 200 => 300 comes back to A
  const u = buildPots([{ id: 'A', total: 500 }, { id: 'B', total: 200 }]);
  assert.deepEqual(u, [{ amount: 400, eligible: ['A', 'B'] }, { amount: 300, eligible: ['A'] }]);
}

// ---------- rule enforcement on a hand-built table ----------
function table(count, settings = {}) {
  const { room, host } = newPokerRoom('PK1', 'P0', { maxPlayers: count, ...settings });
  for (let i = 1; i < count; i++) addPlayer(room, 'P' + i);
  startGame(room, host.id);
  return { room, host };
}
{
  const { room, host } = table(3);
  assert.equal(room.phase, 'betting');
  assert.throws(() => startGame(room, host.id), GameError);
  const toAct = room.players[room.turnSeat];
  const other = room.players.find((p) => p.id !== toAct.id);
  assert.throws(() => act(room, other.id, 'fold', 0), GameError); // not your turn
  assert.throws(() => act(room, toAct.id, 'check', 0), GameError); // facing the big blind
  assert.throws(() => act(room, toAct.id, 'raise', 30), GameError); // below min raise (to 40)
  assert.throws(() => act(room, toAct.id, 'raise', 999999), GameError); // more than stack
  // nobody sees another player's cards
  for (const p of room.players) {
    const s = JSON.stringify(pokerView(room, p.id));
    for (const o of room.players) if (o.id !== p.id) for (const c of room.hands[o.id]) assert.ok(!s.includes(`"${c}"`), 'hole card leaked');
    assert.ok(!s.includes(room.deck[0] ? `"${room.deck[0]}"` : 'zzz'), 'deck leaked');
    assert.ok(!s.includes(p.token));
    assert.ok(!('myHandName' in pokerView(room, p.id)), 'live hand strength must not be sent');
  }
  act(room, toAct.id, 'raise', 60); // legal min-raise-plus
  assert.equal(room.currentBet, 60);
  assert.equal(room.minRaise, 40);
}
{
  // heads-up: dealer is the small blind and acts first preflop, last afterwards
  const { room } = table(2);
  assert.equal(room.sbSeat, room.dealerSeat);
  assert.equal(room.turnSeat, room.dealerSeat);
  const sb = room.players[room.sbSeat], bb = room.players[room.bbSeat];
  act(room, sb.id, 'call', 0); // complete
  assert.equal(room.phase, 'betting');
  assert.equal(room.turnSeat, bb.seat); // big blind has the option
  act(room, bb.id, 'check', 0);
  assert.equal(room.street, 'flop');
  assert.equal(room.board.length, 3);
  assert.equal(room.turnSeat, bb.seat); // out of position acts first after the flop
}
{
  // a short all-in "raise" must not let players who already acted re-raise
  const { room } = table(3, { startingChips: 1000 });
  const order = []; for (let i = 0; i < 3; i++) order.push(room.players[(room.turnSeat + i) % 3]);
  const [p1, p2, p3] = order;
  p3.chips = 130; // p3 can only jump to 130 (+ its blind)
  const p3bet = p3.bet;
  act(room, p1.id, 'raise', 100); // full raise to 100
  act(room, p2.id, 'call', 0);
  // p3 all-in for p3bet+130 = 150 (less than the 80 minimum raise on top of 100? 150-100=50 < 100 => short)
  act(room, p3.id, 'allin', 0);
  assert.equal(room.currentBet, p3bet + 130);
  assert.ok(room.currentBet - 100 < 100, 'raise was short');
  assert.equal(p1.canRaise, false);
  assert.throws(() => act(room, p1.id, 'raise', room.currentBet + 500), GameError);
  act(room, p1.id, 'call', 0);
}


function randomMove(room, now) {
  const p = room.players[room.turnSeat];
  assert.ok(!p.folded && !p.allIn && !p.out && p.chips > 0, 'turn is on a player who cannot act');
  const v = pokerView(room, p.id, now);
  assert.equal(v.myTurn, true);
  const r = Math.random();
  const span = () => v.minRaiseTo + Math.floor(Math.random() * (v.maxRaiseTo - v.minRaiseTo + 1));
  if (v.toCall > 0) {
    if (r < 0.25) act(room, p.id, 'fold', 0, now);
    else if (r < 0.85 || !v.canRaise) act(room, p.id, 'call', 0, now);
    else if (r < 0.93) act(room, p.id, 'allin', 0, now);
    else act(room, p.id, 'raise', span(), now);
  } else if (r < 0.5 || !v.canRaise) act(room, p.id, 'check', 0, now);
  else if (r < 0.9) act(room, p.id, 'raise', span(), now);
  else act(room, p.id, 'allin', 0, now);
}

// ---------- full random tournaments ----------
let tourneys = 0, hands = 0, showdowns = 0;
for (let players = 2; players <= 8; players++) {
  for (const startingChips of [500, 1000, 5000]) {
    for (const handsPerLevel of [0, 5, 10]) {
      for (let rep = 0; rep < 3; rep++) {
        const { room, host } = newPokerRoom('PKT', 'P0', { maxPlayers: players, startingChips, handsPerLevel });
        for (let i = 1; i < players; i++) addPlayer(room, 'P' + i);
        startGame(room, host.id);
        const total = players * startingChips;
        let now = Date.now();
        let guard = 0;
        while (room.phase !== 'finished') {
          assert.ok(++guard < 100000, 'tournament did not terminate');
          // conservation: stacks + chips in the middle never change
          const inPlay = room.players.reduce((a, p) => a + p.chips, 0) + (room.phase === 'betting' ? room.players.reduce((a, p) => a + p.total, 0) : 0);
          if (room.phase === 'betting') assert.equal(inPlay, total, 'chips were created or destroyed mid-hand');
          if (room.phase === 'handEnd') {
            assert.equal(room.players.reduce((a, p) => a + p.chips, 0), total, 'chips lost at hand end');
            now = room.nextAt + 1;
            assert.doesNotThrow(() => nextHand(room, pick(room.players).id, now - 5000)); // too early is a harmless no-op
            hands++;
            if (room.result?.showdown) showdowns++;
            nextHand(room, pick(room.players).id, now);
            continue;
          }
          randomMove(room, now);
        }
        // finished: exactly one player owns every chip
        const alive = room.players.filter((p) => !p.out);
        assert.equal(alive.length, 1);
        assert.equal(alive[0].chips, total);
        assert.equal(placeOf(room, alive[0]), 1);
        const places = room.players.map((p) => placeOf(room, p)).sort((a, b) => a - b);
        assert.deepEqual(places, Array.from({ length: players }, (_, i) => i + 1));
        tourneys++;
      }
    }
  }
}


// ---------- host refills a busted player ----------
{
  let done = 0;
  for (let attempt = 0; attempt < 200 && done < 5; attempt++) {
    const { room, host } = newPokerRoom('PKR', 'P0', { maxPlayers: 4, startingChips: 500 });
    for (let i = 1; i < 4; i++) addPlayer(room, 'P' + i);
    startGame(room, host.id);
    let now = Date.now(), g = 0, added = 0, step = 0;
    while (room.phase !== 'finished' && g++ < 30000) {
      if (room.phase === 'handEnd') {
        now = room.nextAt + 1;
        const bust = room.players.find((p) => p.out && !p.refill && !p.kicked);
        if (bust && step === 0) {
          const nonHost = room.players.find((p) => p.id !== host.id);
          assert.throws(() => refillPlayer(room, nonHost.id, bust.id, now), GameError); // host only
          const alive = room.players.find((p) => !p.out);
          assert.throws(() => refillPlayer(room, host.id, alive.id, now), GameError); // still has chips
          refillPlayer(room, host.id, bust.id, now);
          assert.equal(bust.out, false);
          assert.equal(bust.chips, 500);
          assert.throws(() => refillPlayer(room, host.id, bust.id, now), GameError); // no longer out
          added += 500; step = 1;
        }
        nextHand(room, host.id, now);
        if (step === 1 && room.phase === 'betting') {
          // a second bust during betting is refilled at the next deal
          const b2 = room.players.find((p) => p.out && !p.kicked);
          if (b2 && !b2.refill) { refillPlayer(room, host.id, b2.id, now); assert.equal(b2.out, true); assert.equal(b2.refill, true); added += 500; step = 2; }
        }
        continue;
      }
      randomMove(room, now);
    }
    if (step >= 1) {
      done++;
      assert.equal(room.phase, 'finished');
      const total = room.players.reduce((a, p) => a + p.chips, 0);
      assert.ok(total <= 2000 + added, 'chips created');
      const places = room.players.map((p) => placeOf(room, p)).sort((a, b) => a - b);
      assert.deepEqual(places, [1, 2, 3, 4]);
    }
  }
  assert.ok(done >= 3, 'refill scenario was not exercised');
}

// ---------- kicks and away players ----------
{
  const { room, host } = table(4);
  const victim = room.players.find((p) => p.id !== host.id && p.seat !== room.turnSeat);
  assert.throws(() => kickPlayer(room, victim.id, host.id), GameError);
  assert.throws(() => kickPlayer(room, host.id, host.id), GameError);
  kickPlayer(room, host.id, victim.id);
  { const t = room.players[room.turnSeat]; if (t.id !== host.id) assert.throws(() => autoplayFor(room, host.id, t.id, Date.now()), GameError); t.lastSeen = 0; autoplayFor(room, host.id, t.id, Date.now() + 1e6); } // away player is nudged
  assert.equal(victim.out, true);
  assert.equal(victim.folded, true);
  let g = 0, now = Date.now();
  while (room.phase !== 'finished' && g++ < 20000) {
    if (room.phase === 'handEnd') { now = room.nextAt + 1; nextHand(room, host.id, now); continue; }
    randomMove(room, now);
  }
  assert.equal(room.phase, 'finished');
  playAgain(room, host.id);
  assert.equal(room.phase, 'lobby');
  assert.equal(room.players.length, 3);
}
{
  const { room, host } = newPokerRoom('PK9', 'P0');
  addPlayer(room, 'P1');
  assert.throws(() => updatePokerSettings(room, room.players[1].id, { startingChips: 2000 }), GameError);
  updatePokerSettings(room, host.id, { startingChips: 2000, handsPerLevel: 5 });
  assert.equal(room.settings.startingChips, 2000);
  assert.throws(() => updatePokerSettings(room, host.id, { startingChips: 1234 }), GameError);
}

console.log(`OK: poker: ${tourneys} tournaments, ${hands} hands (${showdowns} showdowns), chips conserved, rules enforced.`);
