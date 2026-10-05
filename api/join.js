import { route } from '../lib/http.js';
import { addPlayer } from '../lib/room.js';
import { withRoom, normalizeCode } from '../lib/store.js';
import { GameError } from '../lib/engine.js';

export default route('POST', async ({ body }) => {
  const code = normalizeCode(body.code);
  if (code.length < 4) throw new GameError('Enter the room code your host shared.');
  return withRoom(code, (room) => {
    const p = addPlayer(room, body.name);
    return { code, pid: p.id, token: p.token };
  });
});
