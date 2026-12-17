import assert from 'node:assert/strict';
import test from 'node:test';
import { openMeetings } from '../src/meetings.mjs';
import { defaultShortcuts, meetingShortcuts } from '../src/shortcuts.mjs';

test('shortcut rebinding preserves active keys on conflicts and only runs actions in an active meeting', () => {
  const occupied = new Set(['CommandOrControl+Shift+X']);
  const registrations = new Map();
  const os = {
    register(key, fn) {
      assert.equal(registrations.has(key), false);
      if (occupied.has(key)) return false;
      registrations.set(key, fn);
      return true;
    },
    unregister: key => registrations.delete(key),
  };
  const store = openMeetings(':memory:');
  const actions = [];
  const settings = meetingShortcuts(os, store.shortcuts() ?? defaultShortcuts, store.setShortcuts, {
    overlay: () => actions.push('overlay'), capture: () => actions.push('capture'),
  });
  const overlay = 'CommandOrControl+Shift+K';
  const capture = 'CommandOrControl+Shift+Y';
  try {
    assert.throws(() => settings.configure({ overlay, capture: overlay }), /berbeda/);
    settings.configure({ overlay, capture });
    assert.equal(registrations.size, 0);
    settings.activate();
    assert.deepEqual({ ...store.shortcuts() }, { overlay, capture });
    registrations.get(overlay)();
    assert.throws(() => settings.configure({ overlay: 'CommandOrControl+F12', capture: 'CommandOrControl+Shift+X' }), /tidak tersedia/);
    assert.deepEqual([...registrations.keys()], [overlay, capture]);
    settings.configure({ overlay: capture, capture: overlay });
    const staleCallback = registrations.get(overlay);
    staleCallback();
    assert.deepEqual(actions, ['overlay', 'capture']);
    settings.deactivate();
    staleCallback();
    assert.deepEqual(actions, ['overlay', 'capture']);
    assert.equal(registrations.size, 0);
  } finally { settings.deactivate(); store.close(); }
});
