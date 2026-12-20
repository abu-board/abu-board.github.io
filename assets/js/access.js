const base = "https://endeared-railroad-scored.ngrok-free.dev/abu-board";
export const socketBase = base.replace(/^https/, "wss");
export const room = new URLSearchParams(location.search).get("room");
export const ownerKeyName = "abu-board.owner";
const invitationSlot = "abu-board.join." + room;
const invited = new URLSearchParams(location.search).has("join");
let links;
let key;

export function api(path, init = {}, token = key) {
  if (!path.startsWith("/api/")) throw Error("Неверный путь");
  return fetch(base + path, {
    ...init, credentials: "omit", redirect: "error", cache: "no-store",
    headers: { ...init.headers, "ngrok-skip-browser-warning": "1", Authorization: "Bearer " + token },
  });
}

export function hello(client, profile) {
  return JSON.stringify({ key, client, snapshot: "xyz64", name: profile.name, device: profile.device });
}

export function shareUrlForRole(role) {
  if (!links?.[role]) throw Error("Не удалось создать приглашение");
  const url = new URL("/board.html", location.origin);
  url.searchParams.set("room", room);
  url.searchParams.set("join", "1");
  url.hash = links[role];
  return url.href;
}

export async function resetLinks() {
  const response = await api("/api/boards/" + room + "/reset", {method:"POST"});
  if (!response.ok) throw Error();
  links = await response.json();
}

export function closed(message) {
  const panel = document.getElementById("unavailable");
  panel.oncancel = event => event.preventDefault();
  panel.querySelector("p").textContent = message;
  if (!panel.open) panel.showModal();
}

export async function enter() {
  try {
    if (!/^[0-9]{4}$/.test(room)) throw Error();
    if (invited) {
      key = location.hash.slice(1) || sessionStorage.getItem(invitationSlot);
      if (key) {
        sessionStorage.setItem(invitationSlot, key);
        history.replaceState(null, "", location.pathname + location.search);
      }
    } else {
      key = localStorage.getItem(ownerKeyName);
    }
    const result = key && await api("/api/boards/" + room + "/access");
    if (!result || [403,404].includes(result.status)) {
      closed(invited ? "Ссылка недействительна. Попросите преподавателя прислать новую." : "Войдите на главной странице или откройте ссылку от преподавателя.");
    } else {
      if (!result.ok) throw Error();
      const access = await result.json();
      links = access.links;
      const student = access.role === "student";
      document.getElementById("shareRoom").classList.toggle("hidden", !links);
      for (const id of ["clearBoard", "exportPdf"]) document.getElementById(id).classList.toggle("hidden", student);
      return student ? "student" : "teacher";
    }
  } catch {
    closed("Не удалось подключиться к доске. Проверьте соединение и обновите страницу.");
  }
  return new Promise(() => {});
}
