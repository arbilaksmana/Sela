import { randomUUID } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';

export function smartBrowserChannel({ authenticate, validate, isActive, onStatus }) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 100_000, perMessageDeflate: false });
  let client;
  let pending;

  function finish(result = null) {
    if (!pending) return;
    const { resolve, timer } = pending;
    pending = undefined;
    clearTimeout(timer);
    resolve(result);
  }
  function detach(ws) {
    if (client !== ws) return;
    client = undefined;
    finish();
    onStatus();
  }
  return {
    ready: () => client?.readyState === WebSocket.OPEN,
    upgrade(req, socket, head) {
      sockets.handleUpgrade(req, socket, head, ws => {
        let authed = false;
        const timeout = setTimeout(() => ws.terminate(), 2_000);
        const expiry = () => ws.terminate();
        ws.on('error', expiry);
        ws.once('close', () => {
          clearTimeout(timeout);
          detach(ws);
        });
        ws.on('message', (bytes, binary) => {
          if (binary || (!authed && bytes.length > 256)) return expiry();
          let message;
          try { message = JSON.parse(bytes.toString('utf8')); }
          catch { return expiry(); }
          if (!authed) {
            if (message?.type !== 'auth' || !authenticate(req.headers.origin, message.token)) {
              ws.close(1008, 'Pairing required');
              return;
            }
            authed = true;
            clearTimeout(timeout);
            client?.terminate();
            finish();
            client = ws;
            ws.send('{"type":"ready"}');
            onStatus();
            return;
          }
          if (ws !== client) return expiry();
          if (message?.type !== 'capture-result' || !pending || message.requestId !== pending.requestId) return;
          let result = null;
          if (message.result && isActive(pending.id)) {
            try { result = validate(message.result); } catch { /* Ignore captures outside the approved page scope. */ }
          }
          finish(result);
        });
      });
    },
    request(id, timeout = 1_200) {
      if (client?.readyState !== WebSocket.OPEN || !isActive(id)) return Promise.resolve(null);
      if (pending) return pending.id === id ? pending.promise : Promise.resolve(null);
      const requestId = randomUUID();
      const ws = client;
      let resolve;
      const promise = new Promise(done => { resolve = done; });
      pending = { requestId, id, promise, resolve, timer: setTimeout(() => finish(), timeout) };
      ws.send(JSON.stringify({ type: 'capture', requestId }), error => {
        if (error && pending?.requestId === requestId) finish();
      });
      return promise;
    },
    reset() {
      finish();
      for (const ws of sockets.clients) ws.terminate();
      if (client) detach(client);
    },
  };
}
