# 🦎 Si Bunglon — Online

A real-time, multiplayer social-deduction party game (the "Chameleon"). Players
create a room, share the URL with colleagues, and join from their own devices.
Everyone secretly shares one **secret word** — except the Chameleon, who has to
bluff. Built to be played alongside a voice/video call.

## Features

- **Create a room** with a custom name and a category (or "🎲 Acak" = random each round).
- **Public or private** rooms. Public rooms appear in a live lobby list; private rooms are reachable only via code or URL.
- **Shareable URL** (`/?room=ABCD`) with a one-tap **copy link** button.
- **Join** from the public list, by 4-letter code, or by opening a shared URL.
- Private per-device **role reveal** (only the server knows who the Chameleon is).
- Spoken clue phase → group **vote** → reveal → Chameleon's last-chance guess → live **scoreboard**.
- 6 built-in categories (incl. an office-themed one, fun for coworkers).

## Run locally

Requires Node.js 18+.

```bash
npm install
npm start
```

Then open http://localhost:3000. To test multiplayer on one machine, open
several browser tabs/windows (each tab is a separate "player").

To let colleagues on your network join, share your machine's LAN IP
(e.g. `http://192.168.1.20:3000/?room=ABCD`).

## Deploy

It's a standard Node web service — any host that runs Node works. The server
already reads `process.env.PORT`, so platforms like **Render**, **Railway**, or
**Fly.io** work with zero changes:

- Build command: `npm install`
- Start command: `npm start`

Once deployed, the room URLs your players share will be public links.

## How it's built

```
server.js          Express + Socket.IO. Rooms live in memory (a Map).
public/index.html  App shell (loads the Socket.IO client + app.js).
public/app.js      Client: screens, socket wiring, URL room joining, copy link.
public/style.css   Styling.
```

The server is the source of truth for game state and is the **only** place that
knows the secret word and who the Chameleon is. On round start it sends each
socket a private `role` event; everyone else only ever receives the sanitized
public room state. Secret word and Chameleon identity are revealed to all only
at the result phase.

### Game phases

`lobby → reveal → clues → vote → result` (then back to reveal for the next round).
The host (room creator) advances reveal/clues phases; voting resolves
automatically once everyone has voted (or the host forces it).

### Scoring

- Chameleon not caught: **Chameleon +2**
- Chameleon caught but guesses the secret word: **Chameleon +1**
- Chameleon caught and guesses wrong: **everyone else +1**

## Known limitations (v1)

- Rooms are in-memory: restarting the server clears all rooms.
- No reconnection: a player who refreshes/drops gets a new identity and would
  need to rejoin from the lobby. (To make this robust, persist a player token in
  `localStorage` and map it to the player on the server.)
- No spectators and no chat — clue-giving is meant to happen on your call.

## Easy next steps

- Persist rooms in Redis so they survive restarts and scale across instances.
- Add stable player tokens for seamless reconnection.
- Per-round timer for the clue phase.
- Custom word packs (let a host paste their own 16 words).
