export const defaultShortcuts = Object.freeze({ overlay: 'CommandOrControl+K', capture: '' });
export const shortcutModifiers = ['CommandOrControl', 'CommandOrControl+Shift', 'CommandOrControl+Alt'];
export const shortcutKeys = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 'F8', 'F9', 'F10', 'F11', 'F12'];

export function normalizeShortcuts(value) {
  const { overlay, capture } = value ?? {};
  const valid = accelerator => {
    if (typeof accelerator !== 'string' || accelerator.length > 35) return false;
    const parts = accelerator.split('+');
    return shortcutKeys.includes(parts.pop()) && shortcutModifiers.includes(parts.join('+'));
  };
  if (!valid(overlay) || (capture !== '' && !valid(capture))) throw new Error('Pilih kombinasi pintasan yang tersedia.');
  if (overlay === capture) throw new Error('Gunakan pintasan berbeda untuk panel dan tangkap konteks.');
  return { overlay, capture };
}

export function meetingShortcuts(os, initial, save, actions) {
  let assigned = normalizeShortcuts(initial);
  let active = false;
  const owned = new Set();
  const bindings = () => Object.values(assigned).filter(Boolean);

  function register(key) {
    if (owned.has(key)) return true;
    const registered = os.register(key, () => {
      if (!active) return;
      if (assigned.overlay === key) actions.overlay();
      else if (assigned.capture === key) actions.capture();
    });
    if (registered) owned.add(key);
    return registered;
  }

  function releaseExcept(keys) {
    for (const key of owned) {
      if (keys.includes(key)) continue;
      os.unregister(key);
      owned.delete(key);
    }
  }

  const view = () => ({ ...assigned, active,
    registered: { overlay: owned.has(assigned.overlay), capture: owned.has(assigned.capture) },
  });

  return {
    view,
    activate() {
      active = true;
      for (const key of bindings()) register(key);
    },
    deactivate() {
      active = false;
      releaseExcept([]);
    },
    configure(input) {
      const next = normalizeShortcuts(input);
      const before = [...owned];
      try {
        for (const [action, key] of Object.entries(next)) {
          if (key && !register(key)) throw new Error(action === 'overlay'
            ? 'Pintasan panel tidak tersedia. Pilih kombinasi lain.'
            : 'Pintasan tangkap konteks tidak tersedia. Pilih kombinasi lain.');
        }
        save(next);
        assigned = next;
      } catch (error) {
        releaseExcept(before);
        throw error;
      }
      releaseExcept(active ? bindings() : []);
      return view();
    },
  };
}
