// Boots the real server and plays complete games over HTTP with bot clients.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3111;
const base = `http://localhost:${PORT}`;

const server = spawn('node', ['dev-server.js'], { cwd: root, env: { ...process.env, PORT: String(PORT) }, stdio: 'pipe' });
server.stderr.on('data', (d) => process.stderr.write(d));
const stop = () => server.kill();
process.on('exit', stop);

async function waitUp() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(base + '/'); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
}

const post = async (p, body) => {
  const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, data: await r.json() };
};
const get = async (p) => {
  const r = await fetch(base + p);
  return { status: r.status, data: await r.json() };
};

class Bot {
  constructor(name, creds) { this.name = name; Object.assign(this, creds); }
  state(v = '', ps = '') { return get(`/api/state?code=${this.code}&pid=${this.pid}&token=${this.token}&v=${v}&ps=${ps}`); }
  act(body) { return post('/api/action', { code: this.code, pid: this.pid, token: this.token, ...body }); }
}

try {
  await waitUp();

  // static + routing
  assert.equal((await fetch(base + '/')).status, 200);
  const roomPage = await fetch(base + '/room/ABCDE');
  assert.equal(roomPage.status, 200);
  assert.match(await roomPage.text(), /Kachuful/);
  assert.equal((await fetch(base + '/app.js')).status, 200);
  assert.equal((await fetch(base + '/styles.css')).status, 200);
  assert.equal((await fetch(base + '/../lib/room.js')).status, 404);

  // validation
  assert.equal((await post('/api/create', { name: '' })).status, 400);
  assert.equal((await post('/api/create', { name: 'A', settings: { maxPlayers: 9 } })).status, 400);
  assert.equal((await post('/api/create', { name: 'A', settings: { maxPlayers: 1 } })).status, 400);
  assert.equal((await post('/api/join', { code: 'ZZZZZ', name: 'X' })).status, 404);
  assert.equal((await get('/api/create')).status, 405);

  // create an 8-seat table, fill it
  const created = await post('/api/create', { name: 'Host', settings: { maxPlayers: 8, roundStyle: 'down', scoring: 'classic' } });
  assert.equal(created.status, 200);
  const { code } = created.data;
  assert.match(code, /^[A-HJ-NP-Z2-9]{5}$/);
  const bots = [new Bot('Host', { code, ...created.data })];
  for (let i = 1; i < 8; i++) {
    const j = await post('/api/join', { code: code.toLowerCase(), name: 'Bot' + i });
    assert.equal(j.status, 200, JSON.stringify(j.data));
    bots.push(new Bot('Bot' + i, j.data));
  }
  assert.equal((await post('/api/join', { code, name: 'Late' })).status, 400); // full at 8
  assert.equal((await post('/api/join', { code, name: 'bot3' })).status, 400); // dup name

  // auth
  assert.equal((await get(`/api/state?code=${code}&pid=${bots[1].pid}&token=wrong`)).status, 401);
  assert.equal((await bots[1].act({ type: 'start' })).status, 403); // host only

  // chat + reactions in lobby
  assert.equal((await bots[2].act({ type: 'chat', text: 'hello table 👋' })).status, 200);
  assert.equal((await bots[3].act({ type: 'react', emoji: '🔥' })).status, 200);
  assert.equal((await bots[3].act({ type: 'react', emoji: '💩' })).status, 400);

  // poll returns unchanged when nothing changed
  let s = (await bots[0].state()).data;
  assert.equal(s.chat.at(-1).text, 'hello table 👋');
  assert.equal(s.reactions.at(-1).emoji, '🔥');
  assert.equal(s.players.length, 8);
  const again = (await bots[0].state(s.v, s.ps)).data;
  assert.equal(again.unchanged, true);

  // start
  assert.equal((await bots[0].act({ type: 'start' })).status, 200);
  s = (await bots[0].state()).data;
  assert.equal(s.phase, 'bidding');
  assert.equal(s.round.cards, 6); // 52/8 = 6
  assert.equal(s.hand.length, 6);

  // hidden info: nobody sees others' hands
  const s2 = (await bots[1].state()).data;
  assert.equal(s2.hand.length, 6);
  assert.ok(!s2.hand.some((c) => s.hand.includes(c)));
  assert.ok(!JSON.stringify(s2).includes(bots[0].token));

  // transfer: bot5 moves to a "new device"
  const issue = await post('/api/transfer', { action: 'issue', code, pid: bots[5].pid, token: bots[5].token });
  assert.equal(issue.status, 200);
  const redeem = await post('/api/transfer', { action: 'redeem', transferCode: issue.data.transferCode.toLowerCase() });
  assert.equal(redeem.status, 200);
  assert.equal(redeem.data.pid, bots[5].pid);
  assert.equal((await bots[5].state()).status, 401); // old device kicked
  assert.equal((await post('/api/transfer', { action: 'redeem', transferCode: issue.data.transferCode })).status, 404); // one-time
  bots[5] = new Bot('Bot5', { code, ...redeem.data });
  assert.equal((await bots[5].state()).status, 200);

  // play the whole game through the HTTP API
  let moves = 0;
  while (true) {
    const probe = (await bots[0].state()).data;
    if (probe.phase === 'finished') break;
    if (probe.phase === 'roundEnd') {
      assert.equal((await bots[3].act({ type: 'next' })).status, 403); // host only
      assert.equal((await bots[0].act({ type: 'next' })).status, 200);
      assert.equal((await bots[0].act({ type: 'next' })).status, 200); // double tap is harmless
      continue;
    }
    const seat = probe.turnSeat;
    const bot = bots.find((b) => probe.players[seat].id === b.pid);
    const view = (await bot.state()).data;
    if (view.phase === 'bidding') {
      let bid = Math.floor(Math.random() * (view.round.cards + 1));
      if (bid === view.forbiddenBid) bid = (bid + 1) % (view.round.cards + 1);
      const r = await bot.act({ type: 'bid', bid });
      assert.equal(r.status, 200, JSON.stringify(r.data));
    } else {
      const card = view.legal[Math.floor(Math.random() * view.legal.length)];
      const r = await bot.act({ type: 'play', card });
      assert.equal(r.status, 200, JSON.stringify(r.data));
    }
    if (++moves > 5000) throw new Error('too many moves');
  }

  const final = (await bots[0].state()).data;
  assert.equal(final.phase, 'finished');
  assert.equal(final.history.length, 6);
  assert.ok(final.chat.some((m) => m.sys && /Game over/.test(m.text)));
  for (const h of final.history) assert.equal(h.results.reduce((a, r) => a + r.won, 0), h.cards);

  // rematch returns to lobby with same players
  assert.equal((await bots[1].act({ type: 'again' })).status, 403);
  assert.equal((await bots[0].act({ type: 'again' })).status, 200);
  const lobby = (await bots[0].state()).data;
  assert.equal(lobby.phase, 'lobby');
  assert.equal(lobby.players.length, 8);
  assert.ok(lobby.players.every((p) => p.score === 0));

  // host shrinks table is blocked below seated count, kick works
  assert.equal((await bots[0].act({ type: 'settings', settings: { maxPlayers: 4 } })).status, 400);
  assert.equal((await bots[0].act({ type: 'kick', target: bots[7].pid })).status, 200);
  assert.equal((await bots[7].state()).status, 401);
  assert.equal((await bots[0].act({ type: 'settings', settings: { maxPlayers: 7, roundStyle: 'updown', scoring: 'penalty' } })).status, 200);

  // concurrency: 7 clients chatting at once must all land (locking).
  // bots[2] chatted earlier; on a fast machine the whole game can finish inside
  // the 600 ms per-player chat limit, so wait it out to test locking alone.
  await new Promise((r) => setTimeout(r, 700));
  await Promise.all(bots.slice(0, 7).map((b, i) => b.act({ type: 'chat', text: 'parallel ' + i })));
  const after = (await bots[0].state()).data;
  for (let i = 0; i < 7; i++) assert.ok(after.chat.some((m) => m.text === 'parallel ' + i), 'lost write ' + i);

  console.log(`OK: end-to-end game over HTTP (8 players, ${moves} moves), auth, transfer, chat, reactions, kick, concurrency.`);
} catch (e) {
  console.error('E2E FAILED:', e);
  process.exitCode = 1;
} finally {
  stop();
}
