import { GameError } from './engine.js';

/** Wraps a handler: method guard, JSON body parsing, uniform error responses. */
export function route(methods, handler) {
  const allowed = Array.isArray(methods) ? methods : [methods];
  return async function (req, res) {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!allowed.includes(req.method)) {
        res.setHeader('Allow', allowed.join(', '));
        throw new GameError('Method not allowed.', 405);
      }
      let body = req.body;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch { throw new GameError('Invalid JSON.'); }
      }
      const out = await handler({ req, res, body: body && typeof body === 'object' ? body : {}, query: req.query || {} });
      res.status(200).json(out ?? { ok: true });
    } catch (err) {
      if (err instanceof GameError) {
        res.status(err.status).json({ error: err.message });
      } else {
        console.error(err);
        res.status(500).json({ error: 'Something went wrong on the server. Please try again.' });
      }
    }
  };
}
