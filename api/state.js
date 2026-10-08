import { route } from '../lib/http.js';
import { findByToken, touch, presenceSig } from '../lib/room.js';
import { viewForRoom } from '../lib/games.js';
import { loadRoom, withRoom, normalizeCode } from '../lib/store.js';
import { GameError } from '../lib/engine.js';

const TOUCH_EVERY_MS = 25_000;

// Polled by every client. Cheap when nothing changed: one read, tiny response.
export default route('GET', async ({ query }) => {
  const code = normalizeCode(query.code);
  const pid = String(query.pid ?? '');
  const token = String(query.token ?? '');
  let room = await loadRoom(code);
  if (!room) throw new GameError('Room not found. It may have expired.', 404);
  const me = findByToken(room, pid, token);
  if (!me) throw new GameError('Your seat is no longer valid. Rejoin the table.', 401);

  const now = Date.now();
  if (now - me.lastSeen > TOUCH_EVERY_MS) {
    room = await withRoom(code, (r) => { touch(r, pid, now); return r; });
  }

  const ps = presenceSig(room, now);
  if (String(query.v) === String(room.v) && query.ps === ps) {
    return { unchanged: true, serverTime: now };
  }
  return viewForRoom(room, pid, now);
});
