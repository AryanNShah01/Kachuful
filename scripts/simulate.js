// Plays many random full games at every table size and checks the rules hold.
import assert from 'node:assert/strict';
import { newRoom, addPlayer, startGame, placeBid, playCard, nextRound, playAgain,
  viewFor, autoplayFor, updateSettings, removePlayer, addChat, addReaction, currentForbiddenBid } from '../lib/room.js';
import { roundPlan, maxCardsFor, trickWinner, legalPlays, forbiddenBid, scoreRound, suitOf, GameError } from '../lib/engine.js';

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// ---- unit checks ----
assert.deepEqual(roundPlan(8, 'down'), [6, 5, 4, 3, 2, 1]);
assert.deepEqual(roundPlan(8, 'up'), [1, 2, 3, 4, 5, 6]);
assert.deepEqual(roundPlan(8, 'updown'), [1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1]);
assert.equal(maxCardsFor(2), 13);
assert.equal(maxCardsFor(4), 13);
assert.equal(maxCardsFor(5), 10);
assert.equal(maxCardsFor(7), 7);
assert.equal(forbiddenBid(3, 5, true), 2);
assert.equal(forbiddenBid(6, 5, true), null);
assert.equal(forbiddenBid(3, 5, false), null);
assert.equal(scoreRound(2, 2), 12);
assert.equal(scoreRound(0, 0), 10);
assert.equal(scoreRound(2, 3), 0);
assert.equal(scoreRound(2, 4, 'penalty'), -2);
// trump beats lead; highest lead wins otherwise; off-suit non-trump loses
assert.equal(trickWinner([{ pid: 'a', card: 'KH' }, { pid: 'b', card: '2S' }, { pid: 'c', card: 'AD' }], 'S').pid, 'b');
assert.equal(trickWinner([{ pid: 'a', card: '9H' }, { pid: 'b', card: 'KH' }, { pid: 'c', card: 'AD' }], 'S').pid, 'b');
assert.equal(trickWinner([{ pid: 'a', card: '10H' }, { pid: 'b', card: '9H' }], 'C').pid, 'a');
assert.deepEqual(legalPlays(['2H', '3S'], [{ pid: 'x', card: 'AH' }]), ['2H']);
assert.deepEqual(legalPlays(['2D', '3S'], [{ pid: 'x', card: 'AH' }]).sort(), ['2D', '3S']);

// ---- full random games ----
let games = 0, rounds = 0, tricks = 0;
for (let players = 2; players <= 8; players++) {
  for (const roundStyle of ['down', 'up', 'updown']) {
    for (const scoring of ['classic', 'penalty']) {
      for (let rep = 0; rep < 6; rep++) {
        const { room, host } = newRoom('TEST1', 'P0', { maxPlayers: players, roundStyle, scoring });
        for (let i = 1; i < players; i++) addPlayer(room, 'P' + i);
        assert.throws(() => addPlayer(room, 'Extra'), GameError); // full / name rules
        assert.throws(() => startGame(room, room.players[1].id), GameError); // host only
        startGame(room, host.id);
        const expectedRounds = room.plan.length;
        let seenRounds = 0;
        let guard = 0;

        while (room.phase !== 'finished') {
          assert.ok(++guard < 20000, 'game did not terminate');
          if (room.phase === 'roundEnd') { nextRound(room, room.hostId); continue; }
          const cur = room.players[room.turnSeat];
          const view = viewFor(room, cur.id);

          // no secrets leak into any view
          for (const other of room.players) {
            const s = JSON.stringify(viewFor(room, cur.id));
            assert.ok(!s.includes(other.token), 'token leaked');
            if (other.id !== cur.id && room.phase !== 'lobby') {
              for (const c of room.hands[other.id]) {
                const inTrick = room.trick.some((t) => t.card === c) || (room.lastTrick?.plays ?? []).some((t) => t.card === c);
                if (!inTrick) assert.ok(!view.hand.includes(c));
              }
            }
          }

          if (room.phase === 'bidding') {
            const forbidden = currentForbiddenBid(room);
            assert.equal(view.forbiddenBid, forbidden);
            if (forbidden !== null) assert.throws(() => placeBid(room, cur.id, forbidden), GameError);
            // wrong-turn bid rejected
            const other = room.players[(room.turnSeat + 1) % players];
            if (other.id !== cur.id) assert.throws(() => placeBid(room, other.id, 0), GameError);
            const options = [];
            for (let b = 0; b <= room.cards; b++) if (b !== forbidden) options.push(b);
            assert.ok(options.length > 0, 'no legal bid available');
            placeBid(room, cur.id, pick(options));
            if (room.phase === 'playing') {
              const total = Object.values(room.bids).reduce((a, b) => a + b, 0);
              assert.notEqual(total, room.cards, 'hook rule violated');
            }
          } else {
            assert.equal(room.phase, 'playing');
            assert.ok(view.legal.length > 0);
            const hand = room.hands[cur.id];
            const illegal = hand.filter((c) => !view.legal.includes(c));
            if (illegal.length) assert.throws(() => playCard(room, cur.id, illegal[0]), GameError);
            assert.throws(() => playCard(room, cur.id, '1X'), GameError);
            const before = room.trickCount;
            playCard(room, cur.id, pick(view.legal));
            if (room.trickCount > before) {
              tricks++;
              assert.equal(room.lastTrick.plays.length, players);
              assert.ok(room.lastTrick.plays.some((p) => p.pid === room.lastTrick.winner));
            }
          }
          if (room.phase === 'roundEnd' || room.phase === 'finished') {
            seenRounds++; rounds++;
            const last = room.history.at(-1);
            assert.equal(last.results.reduce((a, r) => a + r.won, 0), last.cards, 'tricks must sum to cards');
            assert.equal(last.results.length, players);
          }
        }
        assert.equal(seenRounds, expectedRounds);
        assert.equal(room.history.length, expectedRounds);
        // every score equals sum of round points
        for (const p of room.players) {
          const sum = room.history.reduce((a, h) => a + h.results.find((r) => r.pid === p.id).pts, 0);
          assert.equal(p.score, sum);
        }
        games++;
        playAgain(room, host.id);
        assert.equal(room.phase, 'lobby');
        assert.ok(room.players.every((p) => p.score === 0));
      }
    }
  }
}

// ---- lobby behaviours ----
{
  const { room, host } = newRoom('TEST2', 'Host', { maxPlayers: 3 });
  const a = addPlayer(room, 'Asha');
  assert.throws(() => addPlayer(room, 'asha'), GameError); // duplicate (case-insens)
  assert.throws(() => addPlayer(room, '   '), GameError);
  assert.throws(() => addPlayer(room, 'x'.repeat(17)), GameError);
  addPlayer(room, 'Bo');
  assert.throws(() => addPlayer(room, 'Cy'), GameError); // full at 3
  assert.throws(() => updateSettings(room, a.id, { maxPlayers: 4 }), GameError); // host only
  updateSettings(room, host.id, { maxPlayers: 8 });
  assert.equal(room.settings.maxPlayers, 8);
  assert.throws(() => updateSettings(room, host.id, { maxPlayers: 9 }), GameError);
  assert.throws(() => updateSettings(room, host.id, { maxPlayers: 2 }), GameError); // 3 seated
  removePlayer(room, host.id, a.id);
  assert.equal(room.players.length, 2);
  assert.deepEqual(room.players.map((p) => p.seat), [0, 1]);
  removePlayer(room, host.id, host.id); // host leaves -> new host
  assert.equal(room.hostId, room.players[0].id);

  // chat + reactions
  const p = room.players[0];
  addChat(room, p.id, '  hello <b>world</b>  ', 1000);
  assert.equal(room.chat.at(-1).text, 'hello <b>world</b>'); // stored raw; UI escapes via textContent
  assert.throws(() => addChat(room, p.id, 'again', 1100), GameError); // rate limited
  addChat(room, p.id, 'again', 2000);
  assert.throws(() => addChat(room, p.id, '', 3000), GameError);
  addChat(room, p.id, 'z'.repeat(1000), 4000);
  assert.equal(room.chat.at(-1).text.length, 300);
  addReaction(room, p.id, '🔥', 5000);
  assert.throws(() => addReaction(room, p.id, '💩', 6000), GameError); // not allowlisted
  assert.throws(() => addReaction(room, p.id, '🎉', 5100), GameError); // too fast
}

// ---- away-player autoplay ----
{
  const { room, host } = newRoom('TEST3', 'A', { maxPlayers: 3 });
  const b = addPlayer(room, 'B'); const c = addPlayer(room, 'C');
  startGame(room, host.id);
  const now = Date.now();
  const cur = room.players[room.turnSeat];
  const other = room.players.find((p) => p.id !== cur.id);
  other.lastSeen = now; cur.lastSeen = now;
  assert.throws(() => autoplayFor(room, other.id, cur.id, now), GameError); // still here
  cur.lastSeen = now - 70_000;
  autoplayFor(room, other.id, cur.id, now);
  assert.ok(room.bids[cur.id] !== undefined);
  // drive entire rest of the game by autoplay only
  let guard = 0;
  while (room.phase !== 'finished' && guard++ < 5000) {
    if (room.phase === 'roundEnd') { nextRound(room, host.id); continue; }
    const t = room.players[room.turnSeat];
    t.lastSeen = 0;
    autoplayFor(room, host.id, t.id, now);
  }
  assert.equal(room.phase, 'finished');
}

// ---- host removes players mid-game ----
{
  const { kickMidGame } = await import('../lib/room.js');
  for (const stopAt of ['bidding', 'playing', 'roundEnd']) {
    for (let t = 0; t < 20; t++) {
      const { room, host } = newRoom('KICK1', 'P0', { maxPlayers: 5, roundStyle: 'down' });
      for (let i = 1; i < 5; i++) addPlayer(room, 'P' + i);
      startGame(room, host.id);
      const now = Date.now();
      // advance to the requested phase
      let g = 0;
      while (room.phase !== stopAt && g++ < 500) {
        if (room.phase === 'roundEnd') { nextRound(room, host.id); continue; }
        autoplayFor(room, host.id, room.players[room.turnSeat].id, now + 1e6);
        if (stopAt === 'playing' && room.phase === 'playing' && room.trick.length === 2) break;
      }
      const victim = room.players[1 + Math.floor(Math.random() * 4)];
      assert.throws(() => kickMidGame(room, victim.id, host.id), GameError); // host only
      assert.throws(() => kickMidGame(room, host.id, host.id), GameError);
      const cardsBefore = room.cards;
      kickMidGame(room, host.id, victim.id);
      assert.equal(room.players.length, 4);
      assert.ok(!room.players.some((p) => p.id === victim.id));
      room.players.forEach((p, i) => assert.equal(p.seat, i));
      if (stopAt !== 'roundEnd') {
        assert.equal(room.phase, 'bidding');
        assert.equal(room.cards, cardsBefore);
        for (const p of room.players) assert.equal(room.hands[p.id].length, cardsBefore);
        assert.equal(Object.keys(room.hands).length, 4);
      } else assert.equal(room.phase, 'roundEnd');
      let guard2 = 0;
      while (room.phase !== 'finished' && guard2++ < 5000) {
        if (room.phase === 'roundEnd') { nextRound(room, host.id); continue; }
        autoplayFor(room, host.id, room.players[room.turnSeat].id, now + 1e6);
      }
      assert.equal(room.phase, 'finished');
      viewFor(room, host.id); // view still builds with kicked player in history
    }
  }
  const { room, host } = newRoom('KICK2', 'P0'); addPlayer(room, 'P1'); startGame(room, host.id);
  assert.throws(() => kickMidGame(room, host.id, room.players[1].id), GameError); // would leave 1 player
}

console.log(`OK: ${games} full games, ${rounds} rounds, ${tricks} tricks, all invariants held (2-8 players, all styles).`);
