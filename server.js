const express = require("express");
const helmet = require("helmet");
const http = require("http");
const { Server } = require("socket.io");
const { randomUUID } = require("crypto");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 1e5,
  cors: { origin: false }
});

app.use(helmet({ contentSecurityPolicy: false }));
const path = require("path");
const sendFile = name => (_req, res) =>
  res.sendFile(path.join(__dirname, name));
app.get("/", sendFile("index.html"));
app.get("/app.js", sendFile("app.js"));
app.get("/style.css", sendFile("style.css"));
app.get("/health", (_req, res) => res.json({ ok: true }));

// MVP: sessions et files d'attente conservées uniquement en mémoire.
// Aucun compte, historique ou message n'est enregistré.
const users = new Map();
const waiting = new Set();
const lastMessageAt = new Map();
const blockedPairs = new Set();

const validGender = v => v === "homme" || v === "femme";
const accepts = (preference, gender) => preference === gender;
const pairKey = (a, b) => [a, b].sort().join(":");

function makeAlias() {
  return "Anonyme-" + Math.floor(1000 + Math.random() * 9000);
}
function removeFromWaiting(id) {
  waiting.delete(id);
}
function endPair(id, notify = true) {
  const user = users.get(id);
  if (!user || !user.partner) return;
  const partnerId = user.partner;
  user.partner = null;
  const partner = users.get(partnerId);
  if (partner) {
    partner.partner = null;
    if (notify) io.to(partnerId).emit("partner-left");
  }
  io.to(id).emit("conversation-ended");
}
function findMatch(id) {
  const user = users.get(id);
  if (!user) return false;

  for (const otherId of [...waiting]) {
    if (otherId === id) continue;
    const other = users.get(otherId);
    if (!other || other.partner) {
      waiting.delete(otherId);
      continue;
    }
    const mutuallyCompatible =
      accepts(user.preference, other.gender) &&
      accepts(other.preference, user.gender);
    const blocked = blockedPairs.has(pairKey(id, otherId));
    if (mutuallyCompatible && !blocked) {
      waiting.delete(id);
      waiting.delete(otherId);
      const room = randomUUID();
      user.partner = otherId;
      other.partner = id;
      user.room = room;
      other.room = room;
      io.to(id).emit("matched", { alias: other.alias });
      io.to(otherId).emit("matched", { alias: user.alias });
      return true;
    }
  }
  waiting.add(id);
  io.to(id).emit("searching");
  return false;
}
function startSearching(id) {
  const user = users.get(id);
  if (!user) return;
  removeFromWaiting(id);
  endPair(id);
  user.partner = null;
  user.room = null;
  findMatch(id);
}

io.on("connection", socket => {
  socket.on("start", data => {
    if (!data || data.ageConfirmed !== true ||
        !validGender(data.gender) || !validGender(data.preference)) {
      socket.emit("start-error", "Confirmez les conditions d'accès et choisissez les deux options.");
      return;
    }
    const existing = users.get(socket.id);
    if (existing) {
      removeFromWaiting(socket.id);
      endPair(socket.id);
    }
    users.set(socket.id, {
      gender: data.gender,
      preference: data.preference,
      alias: makeAlias(),
      partner: null,
      room: null
    });
    startSearching(socket.id);
  });

  socket.on("message", raw => {
    const user = users.get(socket.id);
    if (!user || !user.partner || typeof raw !== "string") return;
    const message = raw.trim();
    if (!message || message.length > 1000) return;
    const now = Date.now();
    const last = lastMessageAt.get(socket.id) || 0;
    if (now - last < 650) return;
    lastMessageAt.set(socket.id, now);
    const partner = users.get(user.partner);
    if (!partner) return;
    io.to(user.partner).emit("message", {
      text: message,
      alias: user.alias,
      sentAt: now
    });
  });

  socket.on("next", () => {
    const user = users.get(socket.id);
    if (!user) return;
    endPair(socket.id);
    startSearching(socket.id);
  });

  socket.on("leave", () => {
    removeFromWaiting(socket.id);
    endPair(socket.id);
    socket.emit("left");
  });

  socket.on("report", reason => {
    const user = users.get(socket.id);
    if (!user || !user.partner) return;
    const partnerId = user.partner;
    // Démonstration MVP : le signalement est visible dans les journaux du serveur.
    // Avant ouverture publique, ajouter un stockage sécurisé et une vraie procédure de modération.
    console.warn("[REPORT]", {
      reporter: socket.id,
      reported: partnerId,
      reason: typeof reason === "string" ? reason.slice(0, 120) : "Non précisé",
      at: new Date().toISOString()
    });
    blockedPairs.add(pairKey(socket.id, partnerId));
    endPair(socket.id);
    socket.emit("reported");
    startSearching(socket.id);
  });

  socket.on("disconnect", () => {
    removeFromWaiting(socket.id);
    endPair(socket.id);
    users.delete(socket.id);
    lastMessageAt.delete(socket.id);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, "0.0.0.0", () => {
  console.log(`Niahtou_ disponible sur http://localhost:${PORT}`);
});