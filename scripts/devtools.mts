import fs from 'node:fs';
import path from 'node:path';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const open = async (data: string) => {
  const file = path.join(data, 'DevToolsActivePort');
  for (let tries = 0; tries < 300; tries++) {
    try {
      const port = fs.readFileSync(file, 'utf8').split('\n')[0];
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as { type: string; webSocketDebuggerUrl: string }[];
      const page = targets.find((t) => t.type === 'page');
      if (page) { const socket = new WebSocket(page.webSocketDebuggerUrl); await new Promise((ok, no) => { socket.onopen = ok; socket.onerror = no; }); return socket; }
    } catch { /* still starting */ }
    await wait(200);
  }
  throw new Error('The window did not open within a minute.');
};

/** Talks to the window the way developer tools do. The app must run with GIT_BOARD_DATA=data and --remote-debugging-port=0. */
export const connect = async (data: string) => {
  const socket = await open(data);
  let last = 0;
  const waiting = new Map<number, (message: { result?: any; error?: { message: string } }) => void>();
  socket.onmessage = (e) => { const m = JSON.parse(String(e.data)); waiting.get(m.id)?.(m); waiting.delete(m.id); };
  const send = async (method: string, params = {}) => {
    const id = ++last;
    const m = await new Promise<{ result?: any; error?: { message: string } }>((resolve) => { waiting.set(id, resolve); socket.send(JSON.stringify({ id, method, params })); });
    if (m.error) throw new Error(`${method}: ${m.error.message}`);
    return m.result;
  };
  const page = async (code: string) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const until = async (code: string) => {
    for (let tries = 0; tries < 300; tries++) { if (await page(code)) return; await wait(100); }
    throw new Error(`Waited 30 seconds for ${code}`);
  };
  const picture = async (file: string) => fs.writeFileSync(file, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  return { send, page, until, picture };
};
