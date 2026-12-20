import { bindPenUiControls } from "./pen-ui-controls.js?classroom=3";

export async function resolveParticipantProfile(role) {
  bindPenUiControls(document);
  const name = cleanName(loadString(nameKey(role)));
  if (name) return buildProfile(role, name);
  return showProfileDialog({ role, title: "Как вас зовут?" });
}

export async function editParticipantProfile(currentProfile) {
  bindPenUiControls(document);
  await showProfileDialog({
    role: currentProfile?.role === "teacher" ? "teacher" : "student",
    name: currentProfile?.name || "",
    title: "Ваш профиль в комнате",
  });
  location.reload();
  return new Promise(() => {});
}

export function roleLabel(role) {
  return role === "teacher" ? "Преподаватель" : "Ученик";
}

export function deviceLabel() {
  const ua = navigator.userAgent || "";
  const platform = navigator.platform || "";
  const touchPoints = Number(navigator.maxTouchPoints || 0);
  if (/iPad/i.test(ua) || (platform === "MacIntel" && touchPoints > 1)) return "iPad";
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/Android/i.test(ua) && /Mobile/i.test(ua)) return "Телефон";
  if (/Android/i.test(ua)) return "Планшет";
  return "Компьютер";
}

function buildProfile(role, name) {
  saveProfile(role, name);
  document.documentElement.dataset.participantRole = role;
  return { role, name, device: deviceLabel() };
}

function saveProfile(role, name) {
  try {
    localStorage.setItem("local-board:participant-role", role);
    localStorage.setItem(nameKey(role), cleanName(name));
  } catch (_) {}
}

function nameKey(role) { return `local-board:participant-name:${role}`; }
function loadString(key) { try { return localStorage.getItem(key) || ""; } catch (_) { return ""; } }
function cleanName(value) { return String(value || "").trim().slice(0, 48); }

function showProfileDialog({ role, name = "", title = "Кто вы в этой доске?" }) {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "profile-dialog-backdrop";
    overlay.innerHTML = `
      <form class="profile-dialog" aria-label="Профиль участника">
        <div class="profile-dialog-kicker">Abu Board</div>
        <h2>${escapeHtml(title)}</h2>
        <p>Вы входите как ${roleLabel(role).toLowerCase()}. Имя будет видно на доске.</p>
        <label class="profile-name-field">
          <span>Имя</span>
          <input type="text" maxlength="48" autocomplete="name" placeholder="Например, Александр" required />
        </label>
        <button class="profile-continue" type="submit">Продолжить</button>
      </form>
    `;
    document.body.appendChild(overlay);
    const form = overlay.querySelector("form");
    const input = overlay.querySelector("input");
    input.value = name;
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const clean = cleanName(input.value);
      if (!clean) {
        input.focus();
        return;
      }
      const profile = buildProfile(role, clean);
      overlay.remove();
      resolve(profile);
    });

    requestAnimationFrame(() => input.focus());

  });
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
