// Minimal Chrome DevTools Protocol client, so the test needs no npm packages.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch(extension) {
  const profile = mkdtempSync(join(tmpdir(), 'still-watching-'));
  const child = spawn(
    process.env.CHROMIUM ?? 'chromium',
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--mute-audio',
      '--autoplay-policy=no-user-gesture-required',
      '--window-size=1280,900',
      // Headless Chromium announces itself, and YouTube then refuses to play.
      '--user-agent=Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
      ...(extension ? [`--load-extension=${extension}`] : []),
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  const url = await new Promise((resolve, reject) => {
    let log = '';
    child.stderr.on('data', (d) => {
      log += d;
      const m = log.match(/ws:\/\/\S+/);
      if (m) resolve(m[0]);
    });
    child.on('exit', () => reject(new Error(log)));
    setTimeout(() => reject(new Error('Chromium did not start')), 20_000).unref();
  });
  const ws = new WebSocket(url);
  await new Promise((r) => (ws.onopen = r));

  let lastId = 0;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (!m.id) return listeners.forEach((f) => f(m));
    const { resolve, reject } = pending.get(m.id);
    pending.delete(m.id); // settling twice after a timeout is harmless
    m.error ? reject(new Error(m.error.message)) : resolve(m.result);
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      pending.set(++lastId, { resolve, reject });
      setTimeout(() => reject(new Error(`${method} timed out`)), 20_000).unref();
      ws.send(JSON.stringify({ id: lastId, method, params, sessionId }));
    });

  async function attach(targetId) {
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const page = {
      send: (method, params) => send(method, params, sessionId),
      on: (method, f) =>
        listeners.push((m) => m.sessionId === sessionId && m.method === method && f(m.params)),
      async eval(expression) {
        const r = await page.send('Runtime.evaluate', {
          expression,
          awaitPromise: true,
          returnByValue: true,
        });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description);
        return r.result.value;
      },
      async screenshot(file) {
        const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
        writeFileSync(file, Buffer.from(data, 'base64'));
      },
    };
    await page.send('Page.enable');
    await page.send('Runtime.enable');
    return page;
  }

  return {
    send,
    attach,
    newPage: async () => attach((await send('Target.createTarget', { url: 'about:blank' })).targetId),
    async close() {
      const gone = new Promise((r) => child.once('exit', r));
      child.kill('SIGKILL');
      await gone;
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}
