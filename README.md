# Kachuful

[![CI](https://github.com/AryanNShah01/Kachuful/actions/workflows/ci.yml/badge.svg)](https://github.com/AryanNShah01/Kachuful/actions/workflows/ci.yml)

A real-time multiplayer **trick-taking card game** for **2 to 8 players**: Kachuful, also known as Judgement or Oh Hell. Private rooms, in-game chat and emoji reactions, on phones and desktops. No signup, no framework, no dependencies: a static site plus a few serverless API functions.

There is also a second game mode, tournament-style Texas Hold'em played with play chips. No real money is involved anywhere.

**Live:** [kachuful-eosin.vercel.app](https://kachuful-eosin.vercel.app)

![A Kachuful game in progress: four players around the table, the current trick in the middle, your hand with legal cards highlighted, live bids and table chat](docs/screenshots/kachuful-game.png)

| Lobby | Phone | Second mode: Hold'em |
| --- | --- | --- |
| ![Lobby with room code, invite link, seats and game settings](docs/screenshots/lobby.png) | ![The same game on a phone](docs/screenshots/mobile.png) | ![Hold'em table with blinds, pot and hole cards](docs/screenshots/poker.png) |

## Engineering highlights

- **Server-authoritative state on stateless functions.** Every action runs inside a per-room lock (Redis `SET NX PX` with a token, released by a Lua compare-and-delete), re-reads the room, applies the rules and writes it back, so parallel requests from different serverless instances never overwrite each other.
- **Hidden information stays hidden.** The server builds a separate view for each player and only ever sends your own cards; other players' hands and seat tokens never leave the server.
- **Cheap polling.** Vercel functions can't hold WebSockets, so clients poll. Each room has a version number and a presence signature, so an unchanged poll returns a tiny `{ unchanged: true }`. Polling slows down in background tabs, and a short per-instance read cache lets players on the same instance share one Redis read.
- **Rules engines are pure functions**, tested by simulation: hundreds of random full games check invariants such as follow-suit, the hook rule and scoring, and the Hold'em mode is checked for chip conservation and side-pot payouts.
- **Zero dependencies**: plain Node.js and browser JavaScript, with an in-memory store for local development.

## Features

- Private rooms with a 5-character code and shareable invite link
- Host picks the table size (2 to 8 seats), round style and scoring in the lobby
- Full rules: rotating trump (♠ ♦ ♣ ♥), bidding, the dealer's "hook" rule, follow-suit enforcement
- Hidden hands: the server only ever sends you your own cards
- Table chat (drawer on mobile, side panel on desktop) with unread badge
- Quick emoji reactions that float up the screen for everyone, plus an emoji picker in chat
- Rejoin anytime on the same device; move your seat to another device with a one-time transfer code
- Away players: anyone can make a move for a player who has been inactive for 60 seconds
- Host can close the table or remove a player mid-game
- Works on phones and desktops

### Second mode: Texas Hold'em (play chips)

- Tournament style: the host sets the starting stack and blind speed, blinds rise, and the last player with chips wins
- Full rules: dealer button, small and big blinds, heads-up rules, minimum raises, all-ins, side pots, uncalled bets returned, split pots, best five of seven cards

## Run locally

Requires Node 20 or newer. There is nothing to install.

```bash
cd Kachuful
node dev-server.js
# open http://localhost:3000
```

Use another port with `PORT=4000 node dev-server.js`. Open the site in two or more browser windows (use a private window for a second player, since the seat is remembered per browser) to try a game.

Without Redis credentials the game state lives in server memory, which is fine for local play. State is lost when the server restarts.

## Deploy to Vercel

Vercel runs serverless functions that do not share memory, so a Redis database is required there.

1. Create a free Redis database at [Upstash](https://upstash.com), or add Upstash Redis from the Vercel Marketplace.
2. Push this folder to a Git repository, then import it in Vercel (framework preset: **Other**, no build command, no output directory override).
3. In Project Settings, Environment Variables, add the REST credentials:
   - `UPSTASH_REDIS_REST_URL`
   - `UPSTASH_REDIS_REST_TOKEN`

   (The Marketplace integration may name them `KV_REST_API_URL` and `KV_REST_API_TOKEN`, with or without a custom prefix; all of these are supported.)
4. Deploy. Or from a terminal: `npx vercel --prod`.

Rooms expire after 24 hours of inactivity.

## How it works

| Path | Purpose |
| --- | --- |
| `public/` | Static front end (`index.html`, `styles.css`, `app.js`) |
| `api/create.js` | Create a room |
| `api/join.js` | Join a room by code |
| `api/state.js` | Polled by clients; returns your personalised view of the table |
| `api/action.js` | Everything a player does: start, bid, play, chat, react, settings, kick, leave |
| `api/transfer.js` | Issue and redeem one-time device transfer codes |
| `lib/engine.js` | Pure rules: deck, legal plays, trick winner, hook rule, scoring |
| `lib/poker.js` | Pure poker rules: hand evaluation, side pots, blind levels |
| `lib/pokerRoom.js` | Poker room state machine and per-player view |
| `lib/games.js` | Picks the rules module for a room |
| `lib/room.js` | Kachuful room state machine and per-player view (hides other hands and tokens) |
| `lib/store.js` | Upstash Redis REST client with in-memory fallback and per-room locking |
| `dev-server.js` | Local server that mirrors the Vercel routing |
| `scripts/simulate.js` | Plays hundreds of random full games and checks the rules |
| `scripts/poker.js` | Hand ranking, side pots and hundreds of random poker tournaments |
| `scripts/e2e.js` | Starts the server and plays a full 8-player game over HTTP |

Clients poll `/api/state` about once a second (every 4 seconds in a background tab). Unchanged polls return a tiny response. Vercel does not support long-lived WebSocket connections, which is why polling is used.

Run the checks yourself any time:

```bash
node scripts/simulate.js
node scripts/poker.js
node scripts/e2e.js
# or all at once: npm test
```

## Rules in brief

- Everyone is dealt the same number of cards each round. The biggest hand is 52 divided by the player count (maximum 13), so 8 players get at most 6 cards.
- Trump rotates each round: spades, diamonds, clubs, hearts.
- Bidding starts left of the dealer; the dealer bids last and cannot make the total equal the number of tricks.
- Follow the led suit if you can. Highest trump wins; with no trump, highest of the led suit wins.
- Classic scoring: exact bid scores 10 plus the bid, a miss scores 0. Penalty scoring subtracts the difference instead.

## Notes

- Names are unique per table (case-insensitive). If you lose your seat mid-game, generate a transfer code from another device you are still signed in on.
- Chat and names are rendered as plain text, never HTML.

## License

MIT. See [LICENSE](LICENSE).
