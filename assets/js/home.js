import { api, ownerKeyName } from "./access.js";
const createButtons = [
  document.getElementById("createRoom"),
  document.getElementById("createRoomEmpty"),
].filter(Boolean);
const createStatus = document.getElementById("createStatus");
const boardsGrid = document.getElementById("boardsGrid");
const emptyBoards = document.getElementById("emptyBoards");

for (const button of createButtons) button.addEventListener("click", createRoom);
const login = document.getElementById("login");
const error = document.getElementById("loginError");
const dashboard = document.getElementById("dashboard");
const welcome = document.getElementById("welcome");
const actions = document.getElementById("actions");
let owner = localStorage.getItem(ownerKeyName);

document.getElementById("logout").onclick = () => {
  localStorage.removeItem(ownerKeyName);
  location.reload();
};
login.onsubmit = (event) => {
  event.preventDefault();
  loadRooms(document.getElementById("key").value.trim());
};
if (owner) loadRooms(owner);
// Returning from a newly created board must refresh the list and creation buttons.
window.addEventListener("pageshow", event => {
  if (event.persisted) location.reload();
});

async function loadRooms(key) {
  const button = login.querySelector("button");
  button.disabled = true;
  error.textContent = "";
  try {
    const response = await api("/api/rooms", {}, key);
    if (response.status === 403) {
      error.textContent = "Проверьте ключ преподавателя.";
      localStorage.removeItem(ownerKeyName);
      return;
    }
    if (!response.ok) throw Error();
    const payload = await response.json();
    localStorage.setItem(ownerKeyName, key);
    owner = key;
    login.reset();
    welcome.classList.add("hidden");
    dashboard.classList.remove("hidden");
    actions.classList.remove("hidden");
    renderRooms(payload.rooms);
  } catch {
    error.textContent = "Сервер досок недоступен. Попробуйте ещё раз.";
  } finally {
    button.disabled = false;
  }
}

function renderRooms(rooms) {
  boardsGrid.innerHTML = "";
  emptyBoards.classList.toggle("hidden", rooms.length !== 0);
  boardsGrid.classList.toggle("hidden", rooms.length === 0);

  for (const room of rooms) {
    const card = document.createElement("a");
    card.className = "board-card";
    card.href = "/board.html?room=" + room.room_id;

    const contentCount = Number(room.stroke_count || 0) + Number(room.object_count || 0);
    const contentLabel = contentCount === 1 ? "1 объект" : `${contentCount} объектов`;
    card.innerHTML = `
      <div class="board-card-top">
        <div>
          <div class="room-code">${escapeHtml(room.room_id)}</div>
          <div class="board-meta">${escapeHtml(contentLabel)}</div>
        </div>
        <div class="board-icon" aria-hidden="true">⌁</div>
      </div>
      <div class="board-footer">
        <span>${escapeHtml(formatUpdatedAt(room.updated_at))}</span>
        <span class="open-arrow" aria-hidden="true">→</span>
      </div>
    `;
    boardsGrid.appendChild(card);
  }
}

async function createRoom() {
  for (const button of createButtons) button.disabled = true;
  createStatus.textContent = "Создаю доску…";
  try {
    const response = await api("/api/rooms", { method: "POST" }, owner);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const room = await response.json();
    location.assign("/board.html?room=" + room.room_id);
  } catch (error) {
    console.error("Room creation failed:", error);
    createStatus.textContent = "Не удалось создать доску";
    for (const button of createButtons) button.disabled = false;
  }
}

function formatUpdatedAt(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Недавно";
  const now = new Date();
  const sameDay = now.toDateString() === date.toDateString();
  if (sameDay) {
    return `Сегодня, ${new Intl.DateTimeFormat("ru-RU", {
      hour: "2-digit",
      minute: "2-digit",
    }).format(date)}`;
  }
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
