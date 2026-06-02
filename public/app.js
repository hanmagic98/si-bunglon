/* Si Bunglon — client */
const socket = io();

const state = {
  myId: null,
  room: null,        // latest room state from server
  role: null,        // { isChameleon, secretIndex } for the current round
  categories: ["Acak"],
  lastPhase: null,
  // home form fields (kept so partial re-renders don't lose them)
  playerName: loadName(),
  roomName: "",
  joinCode: (new URLSearchParams(location.search).get("room") || "").toUpperCase(),
  isPublic: true,
  category: "Acak",
  // vote
  selectedVote: null,
  iVoted: false,
  copied: false,
  errorMsg: "",
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const initial = (s) => (s || "").trim().charAt(0).toUpperCase() || "?";
function loadName() { try { return localStorage.getItem("sb_name") || ""; } catch { return ""; } }
function saveName(n) { try { localStorage.setItem("sb_name", n); } catch {} }

/* ---------- socket events ---------- */
socket.on("connect", () => {
  state.myId = socket.id;
  if (!state.room) enterHome();
});
socket.on("publicRooms", (list) => {
  if (!state.room && $("publicRooms")) paintPublicRooms(list);
  state._publicRooms = list;
});
socket.on("room", (room) => {
  state.room = room;
  if (room.phase !== state.lastPhase) {
    if (room.phase === "vote") { state.iVoted = false; state.selectedVote = null; }
    state.lastPhase = room.phase;
  }
  render();
});
socket.on("role", (role) => { state.role = role; });

/* fetch category names for the create form */
fetch("/api/categories").then((r) => r.json()).then((names) => {
  state.categories = ["Acak", ...names];
  if (!state.room && $("catSelect")) paintCategoryOptions();
}).catch(() => {});

/* ---------- navigation ---------- */
function enterHome() {
  socket.emit("enterLobby");
  render();
}
function goHome() {
  if (state.room) socket.emit("leaveRoom");
  state.room = null; state.role = null; state.lastPhase = null;
  history.replaceState(null, "", location.pathname);
  enterHome();
}

/* ---------- create / join ---------- */
function doCreate() {
  const name = state.playerName.trim();
  if (!name) return setError("Masukkan nama kamu dulu.");
  saveName(name);
  socket.emit("leaveLobby");
  socket.emit("createRoom", {
    roomName: state.roomName.trim(),
    playerName: name,
    isPublic: state.isPublic,
    category: state.category,
  }, (res) => {
    if (res && res.ok) history.replaceState(null, "", `${location.pathname}?room=${res.code}`);
  });
}
function doJoin(code) {
  const name = state.playerName.trim();
  if (!name) return setError("Masukkan nama kamu dulu.");
  const c = (code || state.joinCode).trim().toUpperCase();
  if (!c) return setError("Masukkan kode ruang.");
  saveName(name);
  socket.emit("leaveLobby");
  socket.emit("joinRoom", { code: c, playerName: name }, (res) => {
    if (res && res.ok) {
      history.replaceState(null, "", `${location.pathname}?room=${res.code}`);
    } else {
      setError((res && res.error) || "Gagal bergabung.");
      socket.emit("enterLobby");
    }
  });
}
function setError(msg) { state.errorMsg = msg; render(); setTimeout(() => { state.errorMsg = ""; }, 4000); }

/* ---------- game actions ---------- */
const act = (ev, data) => socket.emit(ev, data);
function castVote() { if (state.selectedVote == null) return; state.iVoted = true; act("castVote", { accusedId: state.selectedVote }); }
function chamGuess(i) { act("chameleonGuess", { index: i }); }

function copyLink() {
  const url = `${location.origin}${location.pathname}?room=${state.room.code}`;
  const done = () => { state.copied = true; render(); setTimeout(() => { state.copied = false; render(); }, 1800); };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(url).then(done).catch(() => fallbackCopy(url, done));
  } else fallbackCopy(url, done);
}
function fallbackCopy(text, done) {
  const t = document.createElement("textarea");
  t.value = text; document.body.appendChild(t); t.select();
  try { document.execCommand("copy"); } catch {}
  document.body.removeChild(t); done();
}

/* ---------- render ---------- */
function render() {
  const el = $("screen");
  el.className = "fade";
  const r = state.room;
  if (!r) return renderHome(el);
  if (r.phase === "lobby") return renderLobby(el);
  if (r.phase === "reveal") return renderReveal(el);
  if (r.phase === "clues") return renderClues(el);
  if (r.phase === "vote") return renderVote(el);
  if (r.phase === "result") return renderResult(el);
}

function renderHome(el) {
  el.innerHTML = `
    ${state.errorMsg ? `<div class="err">${esc(state.errorMsg)}</div>` : ""}
    <div class="card">
      <h2>Main bareng online</h2>
      <p class="sub">Buat ruang, bagikan tautannya ke rekan kerja, lalu main dari perangkat masing-masing.</p>
      <label>Nama kamu</label>
      <input id="pname" maxlength="14" placeholder="mis. Andi" value="${esc(state.playerName)}"
        oninput="state.playerName=this.value">

      <h3 style="margin-top:6px">Buat ruang baru</h3>
      <label>Nama ruang (opsional)</label>
      <input maxlength="30" placeholder="mis. Game Sore Tim Produk" value="${esc(state.roomName)}"
        oninput="state.roomName=this.value">
      <label>Tipe ruang</label>
      <div class="seg">
        <button id="segPub" class="${state.isPublic ? "on" : ""}" onclick="state.isPublic=true;render()">🌐 Publik</button>
        <button id="segPriv" class="${!state.isPublic ? "on" : ""}" onclick="state.isPublic=false;render()">🔒 Privat</button>
      </div>
      <p class="sub" style="margin:-6px 0 12px">${state.isPublic
        ? "Ruang publik muncul di daftar di bawah — siapa saja bisa gabung."
        : "Ruang privat hanya bisa diakses lewat kode atau tautan."}</p>
      <label>Kategori</label>
      <select id="catSelect" onchange="state.category=this.value"></select>
      <button class="btn green" onclick="doCreate()">Buat ruang 🦎</button>
    </div>

    <div class="divider">— ATAU —</div>

    <div class="card">
      <h3>Gabung lewat kode</h3>
      <div style="display:flex;gap:10px">
        <input style="flex:1;text-transform:uppercase;letter-spacing:.1em;margin-bottom:0" maxlength="4"
          placeholder="KODE" value="${esc(state.joinCode)}" oninput="state.joinCode=this.value.toUpperCase()">
        <button class="btn green sm" style="width:auto;padding:0 22px" onclick="doJoin()">Gabung</button>
      </div>
    </div>

    <div class="card">
      <h3>Ruang publik</h3>
      <div id="publicRooms"></div>
    </div>`;
  paintCategoryOptions();
  paintPublicRooms(state._publicRooms || []);
}
function paintCategoryOptions() {
  const sel = $("catSelect"); if (!sel) return;
  sel.innerHTML = state.categories.map((c) => `<option value="${esc(c)}" ${c === state.category ? "selected" : ""}>${c === "Acak" ? "🎲 Acak tiap ronde" : esc(c)}</option>`).join("");
}
function paintPublicRooms(list) {
  const box = $("publicRooms"); if (!box) return;
  if (!list || !list.length) { box.innerHTML = `<div class="empty">Belum ada ruang publik. Buat yang pertama!</div>`; return; }
  box.innerHTML = list.map((r) => `
    <div class="room-item">
      <div class="info">
        <div class="rname">${esc(r.name)}</div>
        <div class="rmeta">${r.players}/8 pemain · ${esc(r.category)}</div>
      </div>
      <span class="code">${r.code}</span>
      <button class="btn green sm" style="width:auto;padding:9px 16px" onclick="doJoin('${r.code}')">Gabung</button>
    </div>`).join("");
}

function renderLobby(el) {
  const r = state.room;
  const isHost = r.hostId === state.myId;
  el.innerHTML = `
    <div class="card">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:12px">
        <h2 style="margin:0">${esc(r.name)}</h2>
        <span class="badge ${r.isPublic ? "you" : "host"}" style="margin-left:auto">${r.isPublic ? "🌐 Publik" : "🔒 Privat"}</span>
      </div>
      <div class="codebox">
        <div><div class="lbl">Kode ruang</div><div class="val">${r.code}</div></div>
        <button class="copybtn ${state.copied ? "done" : ""}" onclick="copyLink()">${state.copied ? "✓ Tersalin" : "Salin tautan"}</button>
      </div>
      <p class="sub" style="margin-bottom:10px">Kategori: <b>${esc(r.categoryChoice)}</b> · ${r.players.length}/8 pemain</p>
      <div class="pl-list">
        ${r.players.map((p) => `
          <div class="pl-chip">
            <span class="av">${initial(p.name)}</span>
            <span class="nm">${esc(p.name)}</span>
            ${p.id === r.hostId ? `<span class="badge host">HOST</span>` : ""}
            ${p.id === state.myId ? `<span class="badge you">KAMU</span>` : ""}
          </div>`).join("")}
      </div>
      ${isHost ? `
        ${r.players.length < 3 ? `<div class="hint" style="margin-top:14px">Butuh minimal <b>3 pemain</b> untuk mulai. Bagikan tautannya!</div>` : ""}
        <div class="btn-row">
          <button class="btn ghost" onclick="goHome()">Keluar</button>
          <button class="btn green" ${r.players.length < 3 ? "disabled" : ""} onclick="act('startRound')">Mulai 🦎</button>
        </div>`
        : `<div class="waiting" style="margin-top:14px">Menunggu host memulai<span class="dots">…</span></div>
           <div class="btn-row"><button class="btn ghost" onclick="goHome()">Keluar</button></div>`}
    </div>`;
}

function boardGrid(r, highlightSecret, clickable) {
  return `<div class="grid">${r.grid.map((w, i) => {
    const sec = highlightSecret && i === r.secretIndex && state.role && !state.role.isChameleon && state.role.secretIndex === i;
    const secResult = highlightSecret && r.secretIndex === i && r.phase === "result";
    const cls = (sec || secResult) ? "cell secret" : (clickable ? "cell clickable" : "cell");
    const oc = clickable ? ` onclick="chamGuess(${i})"` : "";
    return `<div class="${cls}"${oc}>${esc(w)}</div>`;
  }).join("")}</div>`;
}

function renderReveal(el) {
  const r = state.room;
  const isHost = r.hostId === state.myId;
  const isCham = state.role && state.role.isChameleon;
  el.innerHTML = `
    <div class="card">
      <div style="text-align:center"><span class="cat">${esc(r.category)}</span></div>
      ${isCham
        ? `<div class="role-banner cham"><div class="big">🦎 Kamu Si Bunglon</div>
             <div class="lil">Kamu <b>tidak</b> tahu kata rahasianya. Dengarkan petunjuk lalu pura-pura beri petunjukmu sendiri.</div></div>`
        : `<div class="role-banner civ"><div class="big">Kata rahasianya ditandai 👇</div>
             <div class="lil">Beri satu kata petunjuk yang membuktikan kamu tahu — tapi jangan terlalu jelas.</div></div>`}
      ${boardGrid(r, true, false)}
      ${isHost
        ? `<div class="btn-row"><button class="btn green" onclick="act('toClues')">Semua sudah lihat → Petunjuk</button></div>`
        : `<div class="waiting" style="margin-top:14px">Ingat katamu. Menunggu host<span class="dots">…</span></div>`}
    </div>`;
}

function renderClues(el) {
  const r = state.room;
  const isHost = r.hostId === state.myId;
  el.innerHTML = `
    <div class="card">
      <div style="text-align:center"><span class="cat">${esc(r.category)}</span></div>
      <h2 style="text-align:center">Saatnya petunjuk 🗣️</h2>
      <p class="sub" style="text-align:center">Bergiliran di panggilan, tiap pemain menyebut <b>satu kata</b> yang berkaitan dengan kata rahasia. Si Bunglon harus mengarang.</p>
      ${boardGrid(r, false, false)}
      ${isHost
        ? `<div class="btn-row"><button class="btn green" onclick="act('toVote')">Semua sudah beri petunjuk → Voting</button></div>`
        : `<div class="waiting" style="margin-top:14px">Menunggu host membuka voting<span class="dots">…</span></div>`}
    </div>`;
}

function renderVote(el) {
  const r = state.room;
  const isHost = r.hostId === state.myId;
  if (state.iVoted) {
    el.innerHTML = `
      <div class="card">
        <h2>Suara terkirim ✓</h2>
        <p class="sub">Menunggu pemain lain. (${r.votesCount}/${r.totalVoters})</p>
        <div class="waiting"><span class="dots">…</span></div>
        ${isHost ? `<div class="btn-row"><button class="btn gold" onclick="act('forceReveal')">Paksa buka hasil</button></div>` : ""}
      </div>`;
    return;
  }
  const others = r.players.filter((p) => p.id !== state.myId);
  el.innerHTML = `
    <div class="card">
      <h2>Siapa Si Bunglon?</h2>
      <p class="sub">Diskusi di panggilan, lalu pilih tersangkamu. (${r.votesCount}/${r.totalVoters} sudah memilih)</p>
      <div id="voteOpts"></div>
      <div class="btn-row">
        <button class="btn green" id="lockbtn" ${state.selectedVote == null ? "disabled" : ""} onclick="castVote()">Kunci suara</button>
      </div>
      ${isHost ? `<div class="btn-row"><button class="btn gold sm" onclick="act('forceReveal')">Paksa buka hasil</button></div>` : ""}
    </div>`;
  paintVoteOpts(others);
}
function paintVoteOpts(others) {
  $("voteOpts").innerHTML = others.map((p) => `
    <button class="vote-opt ${state.selectedVote === p.id ? "sel" : ""}" onclick="state.selectedVote='${p.id}';render()">
      <span class="av">${initial(p.name)}</span>${esc(p.name)}
    </button>`).join("");
}

function renderResult(el) {
  const r = state.room;
  const isHost = r.hostId === state.myId;
  const cham = r.players.find((p) => p.id === r.chameleonId);
  const chamName = cham ? cham.name : "Si Bunglon";

  // chameleon's last-chance guess
  if (r.awaitingGuess) {
    const iAmCham = r.chameleonId === state.myId;
    if (iAmCham) {
      el.innerHTML = `
        <div class="card">
          <div class="verdict"><div class="liz-big">🎯</div>
            <h2>Kamu ketahuan!</h2>
            <p class="reveal-line">Kesempatan terakhir — tebak kata rahasianya. Ketuk satu kotak. Kalau benar, kamu tetap curi 1 poin.</p></div>
          ${boardGrid(r, false, true)}
        </div>`;
    } else {
      el.innerHTML = `
        <div class="card">
          <div class="verdict"><div class="liz-big">🎯</div>
            <h2>${esc(chamName)} ketahuan!</h2>
            <p class="reveal-line">Si Bunglon dapat satu kesempatan menebak kata rahasianya…</p></div>
          ${boardGrid(r, false, false)}
          <div class="waiting"><span class="dots">…</span></div>
        </div>`;
    }
    return;
  }

  const emoji = r.outcome.type === "escaped" ? "🦎" : r.outcome.type === "guessed" ? "😼" : "🎉";
  const heads = r.outcome.type === "escaped" ? `${esc(chamName)} berhasil lolos!` : r.outcome.type === "guessed" ? "Ketahuan — tapi tepat" : "Tim menang!";
  const ranked = [...r.players].sort((a, b) => b.score - a.score);
  const top = ranked.length ? ranked[0].score : 0;

  el.innerHTML = `
    <div class="card">
      <div class="verdict">
        <div class="liz-big">${emoji}</div>
        <h2>${heads}</h2>
        <p class="reveal-line">${esc(r.outcome.text)}</p>
        <p class="reveal-line">Kata rahasia: <b>${esc(r.grid[r.secretIndex])}</b> · Kategori ${esc(r.category)}</p>
      </div>
      ${boardGrid(r, true, false)}
    </div>
    <div class="card">
      <h3>Papan skor — ronde ${r.round}</h3>
      ${ranked.map((p) => `
        <div class="score-row ${p.score === top && top > 0 ? "lead" : ""}">
          <span class="av">${initial(p.name)}</span>
          <span class="nm">${esc(p.name)}${p.score === top && top > 0 ? " 👑" : ""}</span>
          <span class="pts">${p.score}</span>
        </div>`).join("")}
      ${isHost
        ? `<div class="btn-row">
             <button class="btn ghost" onclick="act('backToLobby')">Ke lobi</button>
             <button class="btn green" onclick="act('nextRound')">Ronde berikutnya →</button>
           </div>`
        : `<div class="waiting" style="margin-top:12px">Menunggu host lanjut<span class="dots">…</span></div>`}
    </div>`;
}

// expose for inline handlers
window.state = state; window.render = render; window.act = act;
window.doCreate = doCreate; window.doJoin = doJoin; window.goHome = goHome;
window.copyLink = copyLink; window.castVote = castVote; window.chamGuess = chamGuess;
