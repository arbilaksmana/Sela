export function createScreenSnapshots({ capture, intervalMs = 10_000, setTimer = setInterval, clearTimer = clearInterval, now = () => Date.now() }) {
  let timer;
  let activeId;
  let latest;
  let busy = false;

  async function tick() {
    if (!activeId || busy) return;
    busy = true;
    const id = activeId;
    try {
      const image = await capture();
      if (image && activeId === id) latest = { id, at: now(), image };
    } catch { /* Capture can fail while screen is locked or unavailable. */ }
    finally { busy = false; }
  }

  return {
    start(id) {
      if (!Number.isSafeInteger(id)) return;
      if (activeId !== id) { activeId = id; latest = undefined; }
      if (timer) return;
      void tick();
      timer = setTimer(() => { void tick(); }, intervalMs);
      timer?.unref?.();
    },
    stop(id) {
      if (id !== undefined && activeId !== id) return;
      if (timer) clearTimer(timer);
      timer = undefined;
      activeId = undefined;
      latest = undefined;
    },
    latest(id) {
      if (!latest || latest.id !== id || !activeId) return undefined;
      if (now() - latest.at > intervalMs * 2) return undefined;
      return latest.image;
    },
    get active() { return activeId; },
  };
}
