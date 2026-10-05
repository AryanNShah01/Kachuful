import { route } from '../lib/http.js';
import { findByToken, rotateToken } from '../lib/room.js';
import { getJSON, setJSON, del, xferKey, randomCode, withRoom, loadRoom, normalizeCode } from '../lib/store.js';
import { GameError } from '../lib/engine.js';

const TTL_SECONDS = 600;

// action "issue":  a seated player asks for a one-time code to move their seat.
// action "redeem": the new device submits that code and receives fresh credentials
//                  (the old device's token stops working immediately).
export default route('POST', async ({ body }) => {
  if (body.action === 'issue') {
    const code = normalizeCode(body.code);
    const room = await loadRoom(code);
    if (!room) throw new GameError('Room not found.', 404);
    if (!findByToken(room, String(body.pid ?? ''), String(body.token ?? ''))) {
      throw new GameError('Your seat is no longer valid.', 401);
    }
    let tcode = randomCode(6);
    for (let i = 0; i < 5 && (await getJSON(xferKey(tcode))); i++) tcode = randomCode(6);
    await setJSON(xferKey(tcode), { room: code, pid: String(body.pid) }, TTL_SECONDS);
    return { transferCode: tcode, expiresIn: TTL_SECONDS };
  }

  if (body.action === 'redeem') {
    const tcode = normalizeCode(body.transferCode);
    const entry = tcode.length >= 4 ? await getJSON(xferKey(tcode)) : null;
    if (!entry) throw new GameError('That transfer code is invalid or has expired.', 404);
    await del(xferKey(tcode)); // one-time use
    return withRoom(entry.room, (room) => {
      const p = room.players.find((x) => x.id === entry.pid);
      if (!p) throw new GameError('That seat no longer exists.', 404);
      const token = rotateToken(room, p.id);
      return { code: room.code, pid: p.id, token, name: p.name };
    });
  }

  throw new GameError('Unknown transfer action.');
});
