import { route } from '../lib/http.js';
import {
  findByToken, touch, startGame, placeBid, playCard, nextRound, playAgain,
  autoplayFor, addChat, addReaction, updateSettings, removePlayer, closeRoom, kickMidGame, viewFor,
} from '../lib/room.js';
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

    switch (body.type) {
      case 'start': startGame(room, pid, now); break;
      case 'bid': placeBid(room, pid, Number(body.bid)); break;
      case 'play': playCard(room, pid, String(body.card), now); break;
      case 'next': nextRound(room, pid, now); break;
      case 'again': playAgain(room, pid, now); break;
      case 'autoplay': autoplayFor(room, pid, String(body.target), now); break;
      case 'chat': addChat(room, pid, body.text, now); break;
      case 'react': addReaction(room, pid, String(body.emoji), now); break;
      case 'settings': updateSettings(room, pid, body.settings || {}); break;
      case 'leave': removePlayer(room, pid, pid, now); break;
      case 'close': closeRoom(room, pid); return { closed: true };
      case 'kick':
        if (room.phase === 'lobby') removePlayer(room, pid, String(body.target), now);
        else kickMidGame(room, pid, String(body.target), now);
        break;
      default: throw new GameError('Unknown action.');
    }
    // Return the fresh view so the acting client updates instantly.
    return viewFor(room, pid, now);
  });
});
