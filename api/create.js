import { route } from '../lib/http.js';
import { newRoom } from '../lib/room.js';
import { getJSON, setJSON, roomKey, randomCode } from '../lib/store.js';
import { GameError } from '../lib/engine.js';

export default route('POST', async ({ body }) => {
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = randomCode();
    if (await getJSON(roomKey(code))) continue;
    const { room, host } = newRoom(code, body.name, body.settings);
    await setJSON(roomKey(code), room);
    return { code, pid: host.id, token: host.token };
  }
  throw new GameError('Could not allocate a room code, please try again.', 503);
});
