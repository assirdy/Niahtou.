const socket = io();
const $ = id => document.getElementById(id);
let gender = "homme";
let preference = "femme";
let isMatched = false;

function setupChoices(containerId, setter) {
  const container = $(containerId);
  container.addEventListener("click", event => {
    const button = event.target.closest("button[data-value]");
    if (!button) return;
    container.querySelectorAll(".choice").forEach(el => el.classList.remove("selected"));
    button.classList.add("selected");
    setter(button.dataset.value);
  });
}
setupChoices("genderChoices", value => gender = value);
setupChoices("preferenceChoices", value => preference = value);
$("year").textContent = new Date().getFullYear();

function showChat() {
  $("welcome").classList.add("hidden");
  $("chat").classList.remove("hidden");
}
function addMessage(text, alias, mine) {
  const bubble = document.createElement("div");
  bubble.className = "message" + (mine ? " mine" : "");
  const meta = document.createElement("span");
  meta.className = "message-meta";
  meta.textContent = mine ? "Vous" : (alias || "Anonyme");
  const content = document.createElement("span");
  content.textContent = text;
  bubble.append(meta, content);
  $("messages").appendChild(bubble);
  $("messages").scrollTop = $("messages").scrollHeight;
}
function setStatus(text, loading = true) {
  $("statusText").textContent = text;
  $("chatState").classList.toggle("hidden", !loading && isMatched);
  $("chatState").querySelector(".loader").classList.toggle("hidden", !loading);
}
function start() {
  $("startError").textContent = "";
  if (!$("ageConfirmed").checked) {
    $("startError").textContent = "Tu dois confirmer avoir au moins 19 ans pour continuer.";
    return;
  }
  showChat();
  $("messages").replaceChildren();
  $("partnerName").textContent = "Recherche…";
  $("messageForm").classList.add("hidden");
  isMatched = false;
  setStatus("Recherche d'une personne disponible…");
  socket.emit("start", { ageConfirmed: true, gender, preference });
}
$("startBtn").addEventListener("click", start);
$("messageForm").addEventListener("submit", event => {
  event.preventDefault();
  const input = $("messageInput");
  const text = input.value.trim();
  if (!text || !isMatched) return;
  socket.emit("message", text);
  addMessage(text, "Vous", true);
  input.value = "";
});
$("nextBtn").addEventListener("click", () => {
  if (!socket.connected) return;
  $("messages").replaceChildren();
  $("messageForm").classList.add("hidden");
  $("partnerName").textContent = "Recherche…";
  isMatched = false;
  setStatus("Recherche d'une nouvelle personne…");
  socket.emit("next");
});
$("leaveBtn").addEventListener("click", () => {
  socket.emit("leave");
  isMatched = false;
  $("chat").classList.add("hidden");
  $("welcome").classList.remove("hidden");
});
$("reportBtn").addEventListener("click", () => {
  if (!isMatched) return;
  if (confirm("Signaler cette personne et mettre fin à la conversation ?")) {
    socket.emit("report", "Signalement envoyé par l'utilisateur");
    $("messages").replaceChildren();
    $("messageForm").classList.add("hidden");
    isMatched = false;
    $("partnerName").textContent = "Recherche…";
    setStatus("Signalement envoyé. Recherche d'une autre personne…");
  }
});

socket.on("searching", () => setStatus("Recherche d'une personne disponible…"));
socket.on("matched", data => {
  isMatched = true;
  $("partnerName").textContent = data.alias || "Anonyme";
  $("chatState").classList.add("hidden");
  $("messageForm").classList.remove("hidden");
  $("messageInput").focus();
  addMessage("Vous êtes maintenant en conversation. N'oubliez pas de rester respectueux.", "Niahtou_", false);
});
socket.on("message", data => addMessage(data.text, data.alias, false));
socket.on("partner-left", () => {
  isMatched = false;
  $("messageForm").classList.add("hidden");
  setStatus("Cette personne a quitté la conversation. Tu peux chercher quelqu'un d'autre.", false);
});
socket.on("conversation-ended", () => {});
socket.on("left", () => {});
socket.on("reported", () => {});
socket.on("start-error", message => {
  $("startError").textContent = message;
  $("chat").classList.add("hidden");
  $("welcome").classList.remove("hidden");
});
socket.on("disconnect", () => {
  if (!$("chat").classList.contains("hidden")) {
    isMatched = false;
    $("messageForm").classList.add("hidden");
    setStatus("Connexion interrompue. Actualise la page pour réessayer.", false);
  }
});

(function addRulesLink() {
  const link = document.createElement("a");
  link.href = "/regles";
  link.target = "_blank";
  link.rel = "noopener";
  link.textContent = "Règles d'utilisation";
  link.style.cssText = "display:block;text-align:center;padding:16px;font-size:13px;color:#a78bfa;opacity:.85";
  document.body.appendChild(link);
})();
