const express = require("express");
const helmet = require("helmet");
const http = require("http");
const { Server } = require("socket.io");
const { randomUUID, timingSafeEqual } = require("crypto");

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
app.get("/regles", sendFile("regles.html"));
app.get("/health", (_req, res) => res.json({ ok: true }));

// MVP: sessions et files d'attente conservées uniquement en mémoire.
// Aucun compte, historique ou message n'est enregistré.
const users = new Map();
const waiting = new Set();
const lastMessageAt = new Map();
const blockedPairs = new Set();

app.get("/stats", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({
    connectes: io.engine.clientsCount,
    en_conversation: [...users.values()].filter(u => u.partner).length,
    en_attente: waiting.size
  });
});

// ---------- Anti-spam et modération (en mémoire, remis à zéro au redémarrage) ----------
const MAX_CONN_PER_IP = 5;          // connexions simultanées par adresse
const MAX_ACTIONS_PER_10S = 10;     // start / next / report par socket
const BAN_THRESHOLD = 3;            // signalements de personnes différentes
const BAN_MS = 30 * 60 * 1000;      // durée de suspension : 30 minutes
const ipCount = new Map();
const actionLog = new Map();
const bans = new Map();             // ip -> fin de suspension
const reportsByIp = new Map();      // ip signalée -> Set d'ip qui ont signalé
const reports = [];                 // 200 derniers signalements

function getIp(socket) {
  const h = socket.handshake.headers;
  const raw = h["cf-connecting-ip"] ||
    String(h["x-forwarded-for"] || "").split(",")[0].trim() ||
    socket.handshake.address || "unknown";
  return String(raw).slice(0, 64);
}
function isBanned(ip) {
  const until = bans.get(ip);
  if (!until) return false;
  if (until < Date.now()) { bans.delete(ip); return false; }
  return true;
}
function tooManyActions(id) {
  const now = Date.now();
  const list = (actionLog.get(id) || []).filter(t => now - t < 10000);
  list.push(now);
  actionLog.set(id, list);
  return list.length > MAX_ACTIONS_PER_10S;
}
setInterval(() => {
  reportsByIp.clear();
  const now = Date.now();
  for (const [ip, until] of bans) if (until < now) bans.delete(ip);
}, 60 * 60 * 1000).unref();

// Page de modération privée : /admin?key=VALEUR_DE_ADMIN_KEY
const ADMIN_KEY = process.env.ADMIN_KEY || "";
const esc = v => String(v).replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function validKey(k) {
  if (ADMIN_KEY.length < 16 || typeof k !== "string") return false;
  const a = Buffer.from(k);
  const b = Buffer.from(ADMIN_KEY);
  return a.length === b.length && timingSafeEqual(a, b);
}
app.get("/admin", (req, res) => {
  if (!validKey(req.query.key)) return res.status(404).send("Not found");
  res.set("Cache-Control", "no-store");
  const now = Date.now();
  const activeBans = [...bans.values()].filter(t => t > now).length;
  const rows = reports.slice().reverse().map(r =>
    `<li><b>${esc(r.at)}</b><br>${esc(r.reportedAlias || "?")} (${esc(r.reported)}) signalé par ${esc(r.reporter)}<br>` +
    `Raison : ${esc(r.reason)}${r.banned ? " — <b>SUSPENSION AUTOMATIQUE</b>" : ""}</li>`
  ).join("") || "<li>Aucun signalement pour l'instant.</li>";
  res.send(`<!doctype html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Modération</title>
<style>body{font-family:system-ui;margin:16px;line-height:1.5}li{margin:0 0 14px;list-style:none;border-bottom:1px solid #8884;padding-bottom:10px}ul{padding:0}</style></head><body>
<h2>Modération Niahtou_</h2>
<p>Connectés : <b>${io.engine.clientsCount}</b> · En conversation : <b>${[...users.values()].filter(u => u.partner).length}</b> · En attente : <b>${waiting.size}</b><br>
Suspensions actives : <b>${activeBans}</b></p>
<p><small>Données en mémoire : perdues à chaque redémarrage. Aucun message n'est conservé.</small></p>
<h3>Derniers signalements (${reports.length})</h3><ul>${rows}</ul></body></html>`);
});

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
  console.log("[CONNECT] connectés:", io.engine.clientsCount);
  const ip = getIp(socket);
  const n = (ipCount.get(ip) || 0) + 1;
  if (n > MAX_CONN_PER_IP) {
    socket.disconnect(true);
    return;
  }
  ipCount.set(ip, n);
  socket.data.ip = ip;
  socket.on("start", data => {
    if (tooManyActions(socket.id)) {
      socket.emit("start-error", "Trop d'actions en peu de temps. Patiente quelques secondes.");
      return;
    }
    if (isBanned(socket.data.ip)) {
      socket.emit("start-error", "Accès suspendu temporairement suite à des signalements.");
      return;
    }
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
      ip: socket.data.ip,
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
    if (tooManyActions(socket.id)) return;
    if (isBanned(socket.data.ip)) {
      removeFromWaiting(socket.id);
      endPair(socket.id);
      socket.emit("start-error", "Accès suspendu temporairement suite à des signalements.");
      return;
    }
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
    if (tooManyActions(socket.id)) return;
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

    // Enregistrement visible sur /admin et suspension automatique
    const reported = users.get(partnerId);
    const entry = {
      at: new Date().toISOString(),
      reporter: socket.id.slice(0, 6),
      reported: partnerId.slice(0, 6),
      reportedAlias: reported && reported.alias,
      reason: typeof reason === "string" ? reason.slice(0, 120) : "Non précisé",
      banned: false
    };
    const reportedIp = reported && reported.ip;
    if (reportedIp && socket.data.ip) {
      let set = reportsByIp.get(reportedIp);
      if (!set) { set = new Set(); reportsByIp.set(reportedIp, set); }
      set.add(socket.data.ip);
      if (set.size >= BAN_THRESHOLD) {
        bans.set(reportedIp, Date.now() + BAN_MS);
        reportsByIp.delete(reportedIp);
        entry.banned = true;
        console.warn("[BAN] suspension de 30 min après", BAN_THRESHOLD, "signalements distincts");
      }
    }
    reports.push(entry);
    if (reports.length > 200) reports.shift();
    endPair(socket.id);
    socket.emit("reported");
    startSearching(socket.id);
  });

  socket.on("disconnect", () => {
    console.log("[DISCONNECT] connectés:", io.engine.clientsCount - 1);
    const dip = socket.data.ip;
    const left = (ipCount.get(dip) || 1) - 1;
    if (left <= 0) ipCount.delete(dip); else ipCount.set(dip, left);
    actionLog.delete(socket.id);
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