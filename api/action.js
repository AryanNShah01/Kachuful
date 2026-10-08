import { route } from '../lib/http.js';
import {
  findByToken, touch, startGame, placeBid, playCard, nextRound, playAgain,
  autoplayFor, addChat, addReaction, updateSettings, removePlayer, closeRoom, kickMidGame,
} from '../lib/room.js';
import { handleAction as pokerAction } from '../lib/pokerRoom.js';
import { gameOf, viewForRoom } from '../lib/games.js';
import { withRoom, normalizeCode } from '../lib/store.js';
import { GameError } from '../lib/engine.js';

export default route('POST', async ({ body }) => {
  const code = normalizeCode(body.code);
  const pid = String(body.pid ?? '');
  const token = String(body.token ?? '');

  return withRoom(code, (room) => {
    const me = findByToken(room, pid, token);
    if (!me) throw new GameError('Your seat is no longer valid. Rejoin the table.', 401);
    const now = Date.now();
    touch(room, pid, now);

    // actions every game shares
    switch (body.type) {
      case 'close': closeRoom(room, pid); return { closed: true };
      case 'chat': addChat(room, pid, body.text, now); return viewForRoom(room, pid, now);
      case 'react': addReaction(room, pid, String(body.emoji), now); return viewForRoom(room, pid, now);
      case 'leave': removePlayer(room, pid, pid, now); return viewForRoom(room, pid, now);
      default: break;
    }
    if (body.type === 'kick' && room.phase === 'lobby') {
      removePlayer(room, pid, String(body.target), now);
      return viewForRoom(room, pid, now);
    }

    if (gameOf(room) === 'poker') {
      if (!pokerAction(room, pid, body, now)) throw new GameError('Unknown action.');
      return viewForRoom(room, pid, now);
    }

    switch (body.type) {
      case 'start': startGame(room, pid, now); break;
      case 'bid': placeBid(room, pid, Number(body.bid)); break;
      case 'play': playCard(room, pid, String(body.card), now); break;
      case 'next': nextRound(room, pid, now); break;
      case 'again': playAgain(room, pid, now); break;
      case 'autoplay': autoplayFor(room, pid, String(body.target), now); break;
      case 'settings': updateSettings(room, pid, body.settings || {}); break;
      case 'kick': kickMidGame(room, pid, String(body.target), now); break;
      default: throw new GameError('Unknown action.');
    }
    // Return the fresh view so the acting client updates instantly.
    return viewForRoom(room, pid, now);
  });
});
