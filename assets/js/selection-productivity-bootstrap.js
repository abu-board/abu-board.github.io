import { InputController } from "./input-controller.js?classroom=5";
import { installSelectionImageInteractions } from "./selection-image-interactions.js?classroom=5";
import { installSelectionInteractionV2 } from "./selection-interaction-v2.js";
import { installSelectionProductivity } from "./selection-productivity.js?classroom=5";
import { installTouchNavigation } from "./touch-navigation.js";
import { installSelectionEdgePan } from "./selection-edge-pan.js";

// Attach the higher-level Select behavior to each concrete InputController.
// SelectionInteractionV2 is the single owner of click-vs-drag semantics; the
// older area/drag-intent wrappers are intentionally no longer installed.
if (!InputController.prototype.__selectionProductivityBootstrap) {
  const originalBind = InputController.prototype.bind;
  InputController.prototype.bind = function bindWithSelectionProductivity() {
    originalBind.call(this);
    if (!this.selection || this.selection.__selectionProductivityInstalled) return;
    this.selection.__selectionProductivityInstalled = true;
    const history = globalThis.__localBoardHistory || null;

    const productivity = installSelectionProductivity({
      selection: this.selection,
      input: this,
      state: this.state,
      renderer: this.renderer,
      sendEvent: this.sendEvent,
      history,
      showToast: showBoardToast,
    });

    installSelectionImageInteractions({
      selection: this.selection,
      state: this.state,
      renderer: this.renderer,
      productivity,
    });

    const interaction = installSelectionInteractionV2({
      selection: this.selection,
      state: this.state,
      renderer: this.renderer,
      productivity,
      showToast: showBoardToast,
    });

    installSelectionEdgePan(this.selection, this.renderer);
    installTouchNavigation(this);
    installSelectionEndRecovery(this, productivity, interaction);

  };
  InputController.prototype.__selectionProductivityBootstrap = true;
}

function installSelectionEndRecovery(input, productivity, interaction) {
  const selection = input.selection;
  const canvas = input.canvas;
  let lastPoint = null;
  let finishing = false;

  const remember = (event) => {
    if (!selection.ownsPointer(event.pointerId)) return;
    lastPoint = {
      pointerId: event.pointerId,
      pointerType: event.pointerType || selection.activePointerType || "mouse",
      clientX: Number(event.clientX),
      clientY: Number(event.clientY),
      pressure: Number(event.pressure || 0),
      buttons: Number(event.buttons || 0),
    };
  };

  canvas.addEventListener("pointerdown", remember, { passive: true });

  window.addEventListener("pointermove", (event) => {
    if (!selection.ownsPointer(event.pointerId)) return;
    remember(event);
    if (event.pointerType !== "pen") return;
    if (Number(event.pressure || 0) > 0 || Number(event.buttons || 0) !== 0) return;
    finish(event);
  }, { capture: true, passive: true });

  canvas.addEventListener("lostpointercapture", (event) => {
    if (!selection.ownsPointer(event.pointerId)) return;
    const fallback = lastPoint || {
      pointerId: event.pointerId,
      pointerType: selection.activePointerType || "mouse",
      clientX: Number(selection.screenAnchor?.x || 0),
      clientY: Number(selection.screenAnchor?.y || 0),
      pressure: 0,
      buttons: 0,
    };
    finish(fallback);
  }, { passive: true });

  function finish(event) {
    if (finishing || !selection.ownsPointer(event.pointerId)) return;
    finishing = true;
    try {
      selection.pointerUp(event);
      if (input.selectionTouchPointerId === event.pointerId) input.clearSelectionTouchTracking?.();
      // Generic group UI updates first. Area interaction then wins and hides it.
      productivity?.sync?.();
      interaction?.sync?.();
    } finally {
      finishing = false;
      lastPoint = null;
    }
  }
}

let toastTimer = null;
function showBoardToast(message, type = "") {
  const node = document.getElementById("boardToast");
  if (!node) return;
  if (toastTimer) clearTimeout(toastTimer);
  node.textContent = String(message || "");
  node.classList.remove("hidden", "error", "success");
  if (type === "error") node.classList.add("error");
  else if (type === "success") node.classList.add("success");
  if (type === "busy") return;
  toastTimer = setTimeout(() => node.classList.add("hidden"), 2400);
}
