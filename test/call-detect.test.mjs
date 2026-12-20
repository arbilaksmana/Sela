import assert from 'node:assert/strict';
import test from 'node:test';
import { detectActiveCall, detectCallApp, parseWindowList } from '../src/call-detect.mjs';

test('call detection recognizes meeting windows and ignores ordinary app windows', () => {
  assert.deepEqual(detectCallApp([
    { name: 'Code', title: 'main.mjs - Visual Studio Code' },
    { name: 'Zoom', title: 'Zoom Meeting' },
  ]), { app: 'zoom', label: 'Zoom', title: 'Zoom Meeting' });
  assert.equal(detectCallApp([{ name: 'chrome', title: 'Inbox - Gmail - Google Chrome' }]), null);
  assert.deepEqual(detectCallApp([{ name: 'msedge', title: 'Meet - abc-defg - Google Chrome' }]), {
    app: 'meet', label: 'Google Meet', title: 'Meet - abc-defg - Google Chrome',
  });
  assert.deepEqual(detectCallApp([{ name: 'slack', title: 'Huddle with Nina' }]).app, 'slack');
  assert.deepEqual(detectCallApp([{ name: 'Teams', title: 'Meeting | Microsoft Teams' }]).app, 'teams');
  assert.deepEqual(detectCallApp([{ name: 'ms-teams', title: 'Weekly sync | Microsoft Teams' }]).app, 'teams');
  for (const title of ['Chat | Microsoft Teams', 'Calendar | Microsoft Teams', 'Activity | Microsoft Teams', 'Teams']) {
    assert.equal(detectCallApp([{ name: 'Teams', title }]), null);
  }
  assert.equal(detectCallApp([{ name: 'CiscoCollabHost', title: 'Webex' }]), null);
  assert.equal(detectCallApp([{ name: 'CiscoCollabHost', title: 'Webex Meeting' }]).app, 'webex');
  assert.equal(detectCallApp([{ name: 'slack', title: 'general - Sela - Slack' }]), null);
  assert.equal(detectCallApp([{ name: 'Zoom', title: 'Meetings' }]), null);
  assert.equal(detectCallApp([{ name: 'Zoom', title: 'Zoom' }]), null);
  assert.equal(detectCallApp([{ name: 'chrome', title: 'Let us meet tomorrow - Google Chrome' }]), null);
  assert.equal(detectCallApp([{ name: 'chrome', title: 'Meeting notes - Google Chrome' }]), null);
});

test('Windows process list JSON parses single objects and filters empty titles', () => {
  assert.deepEqual(parseWindowList('{"ProcessName":"Zoom","MainWindowTitle":"Zoom Meeting"}'), [
    { name: 'Zoom', title: 'Zoom Meeting' },
  ]);
  assert.deepEqual(parseWindowList('[{"ProcessName":"Code","MainWindowTitle":"main.mjs"},{"ProcessName":"x","MainWindowTitle":""}]'), [
    { name: 'Code', title: 'main.mjs' }, { name: 'x', title: '' },
  ]);
  assert.deepEqual(parseWindowList('not json'), []);
  assert.deepEqual(parseWindowList(''), []);
});

test('detectActiveCall reads the injected command output and returns the matching app', async () => {
  const original = process.platform;
  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
  try {
    const call = await detectActiveCall((file, args, options, callback) => {
      assert.equal(file, 'powershell.exe');
      assert.equal(options.windowsHide, true);
      callback(null, JSON.stringify([{ ProcessName: 'CiscoCollabHost', MainWindowTitle: 'Webex Meeting' }]));
    });
    assert.equal(call.app, 'webex');
    const none = await detectActiveCall((_file, _args, _options, callback) => callback(new Error('denied')));
    assert.equal(none, null);
  } finally {
    Object.defineProperty(process, 'platform', { value: original, configurable: true });
  }
});
