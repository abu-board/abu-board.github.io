// Keep a dragged selection under the pointer while the camera crosses an edge.
export function installSelectionEdgePan(selection, renderer) {
  let point = null;
  let frame = null;
  let previousTime = null;
  let moved = false;
  let velocityX = 0;
  let velocityY = 0;
  const move = selection.pointerMove.bind(selection);
  const finish = selection.finishGestureState.bind(selection);

  selection.pointerMove = (event) => {
    const result = move(event);
    if (selection.mode === "move" && selection.ownsPointer(event.pointerId)) {
      point = { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId, buttons: event.buttons };
      if (frame === null) frame = requestAnimationFrame(tick);
    }
    return result;
  };

  selection.finishGestureState = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    point = null;
    previousTime = null;
    velocityX = 0;
    velocityY = 0;
    if (moved) renderer.saveView();
    moved = false;
    return finish();
  };

  function tick(time) {
    frame = null;
    if (!point || selection.mode !== "move") return;
    const rect = selection.canvas.getBoundingClientRect();
    const dt = previousTime === null ? 1 / 60 : Math.min(0.05, (time - previousTime) / 1000);
    previousTime = time;
    let targetX = edgeVelocity(point.clientX, rect.left, rect.right);
    let targetY = edgeVelocity(point.clientY, rect.top, rect.bottom);
    const magnitude = Math.hypot(targetX, targetY);
    if (magnitude > 900) {
      targetX *= 900 / magnitude;
      targetY *= 900 / magnitude;
    }
    // Time-based easing keeps the response consistent across refresh rates.
    // Brake faster than we accelerate so the object remains easy to place.
    const ease = (current, target) => {
      const duration = target === 0 || current * target < 0 ? 0.065 : 0.18;
      const next = current + (target - current) * (1 - Math.exp(-dt / duration));
      return Math.abs(next) < 0.5 && target === 0 ? 0 : next;
    };
    const nextX = ease(velocityX, targetX);
    const nextY = ease(velocityY, targetY);
    const dx = (velocityX + nextX) * 0.5 * dt;
    const dy = (velocityY + nextY) * 0.5 * dt;
    velocityX = nextX;
    velocityY = nextY;
    if (dx || dy) {
      renderer.panBy(dx, dy);
      moved = true;
      // Recompute world coordinates even when the physical pointer is still.
      move(point);
    }
    if (point && selection.mode === "move") frame = requestAnimationFrame(tick);
  }
}

export function edgeVelocity(position, start, end) {
  const margin = Math.min(96, (end - start) / 4);
  if (margin <= 0) return 0;
  const strength = position < start + margin
    ? Math.min(1, (start + margin - position) / margin)
    : position > end - margin ? -Math.min(1, (position - end + margin) / margin) : 0;
  return strength * Math.abs(strength) * 900;
}
