/**
 * Si Bunglon — online multiplayer server
 * Express serves the static client; Socket.IO handles rooms + real-time game state.
 * Rooms live in memory (no database needed for v1).
 */
const path = require("path");
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, "public")));

// ---------------------------------------------------------------------------
// Game content: each category is a 4x4 grid of 16 words.
// ---------------------------------------------------------------------------
const CATEGORIES = {
  "Hewan": ["Singa","Harimau","Beruang","Serigala","Rubah","Kelinci","Rusa","Burung Hantu","Elang","Hiu","Paus","Lumba-lumba","Ular","Katak","Lebah","Laba-laba"],
  "Makanan": ["Pizza","Burger","Sushi","Pasta","Taco","Salad","Sup","Steik","Kari","Ramen","Bacon","Panekuk","Donat","Keju","Nasi","Roti"],
  "Olahraga": ["Sepak Bola","Tenis","Golf","Tinju","Kriket","Rugbi","Hoki","Sepeda","Renang","Lari","Selancar","Ski","Boling","Dart","Catur","Karate"],
  "Dunia Kantor": ["Rapat","Tenggat","Kopi","Email","Slack","Spreadsheet","Printer","Standup","KPI","Faktur","Laptop","Papan Tulis","Makan Siang","Kalender","Anggaran","Promosi"],
  "Liburan": ["Pantai","Gunung","Bandara","Hotel","Paspor","Koper","Peta","Kereta","Kamera","Suvenir","Pulau","Gurun","Pesiar","Hostel","Visa","Ransel"],
  "Landmark": ["Menara Eiffel","Big Ben","Colosseum","Piramida","Liberty","Taj Mahal","Tembok Besar","Opera House","Stonehenge","Gunung Fuji","Menara Pisa","Patung Kristus","Golden Gate","Burj Khalifa","Niagara","Machu Picchu"]
};
const CATEGORY_NAMES = Object.keys(CATEGORIES);

app.get("/api/categories", (_req, res) => res.json(CATEGORY_NAMES));

// ---------------------------------------------------------------------------
// Room store
// ---------------------------------------------------------------------------
/** @type {Map<string, Room>} */
const rooms = new Map();

const rnd = (n) => Math.floor(Math.random() * n);

function makeRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no ambiguous 0/O/1/I
  let code;
  do {
    code = Array.from({ length: 4 }, () => chars[rnd(chars.length)]).join("");
  } while (rooms.has(code));
  return code;
}

function newRoom({ code, name, isPublic, categoryChoice, hostId }) {
  return {
    code,
    name: name || `Ruang ${code}`,
    isPublic: !!isPublic,
    categoryChoice: categoryChoice || "Acak", // a category name, or "Acak" (random each round)
    hostId,
    players: [], // { id, name, score }
    phase: "lobby", // lobby | reveal | clues | vote | result
    round: 0,
    // per-round fields
    category: null,
    grid: null,
    secretIndex: null,
    chameleonId: null,
    votes: {}, // voterId -> accusedId
    accusedId: null,
    chamGuessIndex: null,
    awaitingGuess: false,
    outcome: null, // { type, text }
  };
}

function connectedPlayers(room) {
  return room.players; // we remove on disconnect, so all stored players are connected
}

/** Public, sanitized state safe to send to everyone in the room. */
function roomState(room) {
  const reveal = room.phase === "result"; // only reveal secret/chameleon at result
  return {
    code: room.code,
    name: room.name,
    isPublic: room.isPublic,
    categoryChoice: room.categoryChoice,
    hostId: room.hostId,
    phase: room.phase,
    round: room.round,
    category: room.category,
    grid: room.grid,
    players: room.players.map((p) => ({ id: p.id, name: p.name, score: p.score })),
    votesCount: Object.keys(room.votes).length,
    totalVoters: connectedPlayers(room).length,
    // result-only:
    secretIndex: reveal ? room.secretIndex : null,
    chameleonId: reveal ? room.chameleonId : null,
    accusedId: reveal ? room.accusedId : null,
    chamGuessIndex: reveal ? room.chamGuessIndex : null,
    awaitingGuess: reveal ? room.awaitingGuess : false,
    outcome: reveal ? room.outcome : null,
  };
}

function broadcastRoom(room) {
  io.to(room.code).emit("room", roomState(room));
}

/** Summary list of public, joinable rooms for the lobby screen. */
function publicRoomList() {
  return [...rooms.values()]
    .filter((r) => r.isPublic && r.phase === "lobby")
    .map((r) => ({
      code: r.code,
      name: r.name,
      players: r.players.length,
      category: r.categoryChoice,
    }));
}
function pushPublicRooms() {
  io.to("lobby").emit("publicRooms", publicRoomList());
}

function pickCategory(room) {
  if (room.categoryChoice && room.categoryChoice !== "Acak" && CATEGORIES[room.categoryChoice]) {
    return room.categoryChoice;
  }
  return CATEGORY_NAMES[rnd(CATEGORY_NAMES.length)];
}

function startRound(room) {
  room.category = pickCategory(room);
  room.grid = CATEGORIES[room.category];
  room.secretIndex = rnd(16);
  room.chameleonId = room.players[rnd(room.players.length)].id;
  room.votes = {};
  room.accusedId = null;
  room.chamGuessIndex = null;
  room.awaitingGuess = false;
  room.outcome = null;
  room.phase = "reveal";
  room.round += 1;

  // Send each player their PRIVATE role.
  for (const p of room.players) {
    const isChameleon = p.id === room.chameleonId;
    io.to(p.id).emit("role", {
      isChameleon,
      secretIndex: isChameleon ? null : room.secretIndex,
    });
  }
  broadcastRoom(room);
  if (room.isPublic) pushPublicRooms(); // it left the lobby list
}

function tallyAndResolve(room) {
  // Determine the accused player by plurality of votes (ties broken randomly).
  const counts = {};
  for (const accusedId of Object.values(room.votes)) {
    counts[accusedId] = (counts[accusedId] || 0) + 1;
  }
  let accusedId;
  const ids = Object.keys(counts);
  if (ids.length === 0) {
    accusedId = room.players[rnd(room.players.length)].id; // nobody voted: random
  } else {
    const max = Math.max(...ids.map((id) => counts[id]));
    const top = ids.filter((id) => counts[id] === max);
    accusedId = top[rnd(top.length)];
  }
  room.accusedId = accusedId;
  room.phase = "result";

  const caught = accusedId === room.chameleonId;
  if (caught) {
    // Chameleon gets one chance to guess the word.
    room.awaitingGuess = true;
    broadcastRoom(room);
  } else {
    applyOutcome(room);
  }
}

function playerById(room, id) {
  return room.players.find((p) => p.id === id);
}

function applyOutcome(room) {
  const cham = playerById(room, room.chameleonId);
  const chamName = cham ? cham.name : "Si Bunglon";
  const caught = room.accusedId === room.chameleonId;

  if (!caught) {
    if (cham) cham.score += 2;
    const accused = playerById(room, room.accusedId);
    room.outcome = {
      type: "escaped",
      text: `Kelompok menuduh ${accused ? accused.name : "seseorang"}, tapi Si Bunglon sebenarnya ${chamName}. Si Bunglon dapat +2.`,
    };
  } else if (room.chamGuessIndex === room.secretIndex) {
    if (cham) cham.score += 1;
    room.outcome = {
      type: "guessed",
      text: `${chamName} ketahuan, lalu menebak "${room.grid[room.secretIndex]}" dengan benar. Si Bunglon dapat +1.`,
    };
  } else {
    for (const p of room.players) if (p.id !== room.chameleonId) p.score += 1;
    room.outcome = {
      type: "crew",
      text: `${chamName} ketahuan dan menebak "${room.grid[room.chamGuessIndex]}" — salah, jawabannya "${room.grid[room.secretIndex]}". Semua pemain lain dapat +1.`,
    };
  }
  room.awaitingGuess = false;
  broadcastRoom(room);
}

// ---------------------------------------------------------------------------
// Socket handlers
// ---------------------------------------------------------------------------
io.on("connection", (socket) => {
  let joinedCode = null; // room this socket belongs to

  socket.on("enterLobby", () => {
    socket.join("lobby");
    socket.emit("publicRooms", publicRoomList());
  });
  socket.on("leaveLobby", () => socket.leave("lobby"));

  socket.on("createRoom", (data, cb) => {
    const code = makeRoomCode();
    const room = newRoom({
      code,
      name: (data.roomName || "").trim().slice(0, 30),
      isPublic: data.isPublic,
      categoryChoice: data.category,
      hostId: socket.id,
    });
    room.players.push({ id: socket.id, name: cleanName(data.playerName), score: 0 });
    rooms.set(code, room);

    socket.leave("lobby");
    socket.join(code);
    joinedCode = code;

    if (typeof cb === "function") cb({ ok: true, code, playerId: socket.id });
    broadcastRoom(room);
    if (room.isPublic) pushPublicRooms();
  });

  socket.on("joinRoom", (data, cb) => {
    const code = (data.code || "").trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) return cb && cb({ ok: false, error: "Ruang tidak ditemukan." });
    if (room.phase !== "lobby") return cb && cb({ ok: false, error: "Permainan sudah dimulai." });
    if (room.players.length >= 8) return cb && cb({ ok: false, error: "Ruang sudah penuh (maks 8)." });

    room.players.push({ id: socket.id, name: cleanName(data.playerName), score: 0 });
    socket.leave("lobby");
    socket.join(code);
    joinedCode = code;

    if (typeof cb === "function") cb({ ok: true, code, playerId: socket.id });
    broadcastRoom(room);
    if (room.isPublic) pushPublicRooms();
  });

  socket.on("startRound", () => {
    const room = rooms.get(joinedCode);
    if (!room || socket.id !== room.hostId) return;
    if (room.players.length < 3) return; // need at least 3
    startRound(room);
  });

  socket.on("toClues", () => {
    const room = rooms.get(joinedCode);
    if (!room || socket.id !== room.hostId || room.phase !== "reveal") return;
    room.phase = "clues";
    broadcastRoom(room);
  });

  socket.on("toVote", () => {
    const room = rooms.get(joinedCode);
    if (!room || socket.id !== room.hostId || room.phase !== "clues") return;
    room.phase = "vote";
    room.votes = {};
    broadcastRoom(room);
  });

  socket.on("castVote", ({ accusedId }) => {
    const room = rooms.get(joinedCode);
    if (!room || room.phase !== "vote") return;
    if (!playerById(room, socket.id)) return;
    room.votes[socket.id] = accusedId;
    broadcastRoom(room);
    if (Object.keys(room.votes).length >= connectedPlayers(room).length) {
      tallyAndResolve(room);
    }
  });

  socket.on("forceReveal", () => {
    const room = rooms.get(joinedCode);
    if (!room || socket.id !== room.hostId || room.phase !== "vote") return;
    tallyAndResolve(room);
  });

  socket.on("chameleonGuess", ({ index }) => {
    const room = rooms.get(joinedCode);
    if (!room || room.phase !== "result" || !room.awaitingGuess) return;
    if (socket.id !== room.chameleonId) return;
    room.chamGuessIndex = index;
    applyOutcome(room);
  });

  socket.on("nextRound", () => {
    const room = rooms.get(joinedCode);
    if (!room || socket.id !== room.hostId) return;
    if (room.players.length < 3) return;
    startRound(room);
  });

  socket.on("backToLobby", () => {
    const room = rooms.get(joinedCode);
    if (!room || socket.id !== room.hostId) return;
    room.phase = "lobby";
    room.round = 0;
    room.players.forEach((p) => (p.score = 0));
    broadcastRoom(room);
    if (room.isPublic) pushPublicRooms();
  });

  socket.on("leaveRoom", () => leaveCurrentRoom());
  socket.on("disconnect", () => leaveCurrentRoom());

  function leaveCurrentRoom() {
    const room = rooms.get(joinedCode);
    if (!room) return;
    room.players = room.players.filter((p) => p.id !== socket.id);
    delete room.votes[socket.id];
    socket.leave(room.code);

    if (room.players.length === 0) {
      rooms.delete(room.code);
    } else {
      if (room.hostId === socket.id) room.hostId = room.players[0].id; // reassign host
      // if a vote was in progress and everyone remaining has voted, resolve
      if (room.phase === "vote" && Object.keys(room.votes).length >= room.players.length) {
        tallyAndResolve(room);
      } else {
        broadcastRoom(room);
      }
    }
    if (room.isPublic) pushPublicRooms();
    joinedCode = null;
  }
});

function cleanName(n) {
  const s = (n || "").trim().slice(0, 14);
  return s || "Pemain";
}

server.listen(PORT, () => {
  console.log(`Si Bunglon berjalan di http://localhost:${PORT}`);
});
