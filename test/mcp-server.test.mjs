import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { mcpServer } from '../src/mcp-server.mjs';
import { openMeetings } from '../src/meetings.mjs';

test('MCP server requires a token, lists tools, and reads finished meetings', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sela-mcp-'));
  const meetings = openMeetings(':memory:');
  const server = mcpServer({ meetings, path: join(dir, 'mcp.json'), port: 0 });
  try {
    const id = meetings.start('Rapat rilis');
    meetings.save(id, 'Keputusan: rilis Jumat.', 'Nina: Audit selesai.');
    meetings.end(id);
    meetings.queueRecap(id);
    meetings.completeRecap(id, meetings.get(id), '## Keputusan\nRilis Jumat.\n## Tindak lanjut\n- Kirim pengumuman');
    const initial = await server.view();
    assert.equal(initial.enabled, false);
    assert.equal(initial.running, false);
    const state = await server.configure(true);
    assert.equal(state.running, true);
    assert.match(state.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    assert.ok(state.token.length > 20);
    const endpoint = state.url;
    const unauthorized = await fetch(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(unauthorized.status, 401);
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${state.token}` };
    const initialize = await (await fetch(endpoint, {
      method: 'POST', headers,
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'initialize',
        params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
      }),
    })).json();
    assert.equal(initialize.result.serverInfo.name, 'sela');
    assert.deepEqual(initialize.result.capabilities, { tools: {} });
    const list = await (await fetch(endpoint, {
      method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    })).json();
    assert.deepEqual(list.result.tools.map(tool => tool.name), ['list_meetings', 'search_meetings', 'get_meeting']);
    const call = async (name, args) => (await (await fetch(endpoint, {
      method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: args } }),
    })).json()).result;
    const listed = JSON.parse((await call('list_meetings', { limit: 5 })).content[0].text);
    assert.equal(listed.meetings[0].id, id);
    assert.equal(listed.meetings[0].title, 'Rapat rilis');
    const found = JSON.parse((await call('search_meetings', { query: 'audit' })).content[0].text);
    assert.match(found.results[0].excerpt, /Audit/);
    const meeting = JSON.parse((await call('get_meeting', { id })).content[0].text);
    assert.equal(meeting.recap, '## Keputusan\nRilis Jumat.\n## Tindak lanjut\n- Kirim pengumuman');
    assert.equal(meeting.transcript, 'Nina: Audit selesai.');
    const missing = await call('get_meeting', { id: 999 });
    assert.equal(missing.isError, true);
    const notification = await fetch(endpoint, {
      method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
    assert.equal(notification.status, 202);
    const rotated = await server.rotate();
    assert.notEqual(rotated.token, state.token);
    const stale = await fetch(endpoint, {
      method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/list' }),
    });
    assert.equal(stale.status, 401);
    const off = await server.configure(false);
    assert.equal(off.running, false);
  } finally {
    await server.stop();
    meetings.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
