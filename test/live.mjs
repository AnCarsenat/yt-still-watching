// Runs the extension against live YouTube. Needs Chromium, Node 22+ and network.
//   node test/live.mjs
//
// YouTube normally shows the prompt after hours. The test adds the same data
// YouTube would send to the page, with short delays, so YouTube's own code
// decides when to show the prompt.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, sleep } from './cdp.mjs';

const EXTENSION = join(import.meta.dirname, '..', 'extension');
// YouTube cuts off playback in headless browsers after about 45 s, with or
// without the extension, so everything must be over before that.
const PROMPT_AT_S = 22;
const CHECK_AT_S = 34;
const IDLE_MS = 17_000; // must exceed the extension's 15 s tick

const text = (t) => ({ runs: [{ text: t }] });
const button = (t) => ({
  buttonRenderer: { style: 'STYLE_BLUE_TEXT', size: 'SIZE_DEFAULT', text: text(t) },
});
const dialog = (extra) => ({
  openPopupAction: { popup: { confirmDialogRenderer: extra }, popupType: 'DIALOG' },
});
const www = [
  {
    youThereRenderer: {
      configData: {
        youThereData: {
          lactThresholdMs: String(IDLE_MS),
          promptDelaySec: PROMPT_AT_S,
          playbackPauseDelayMs: 0,
          showPausedActions: [
            dialog({
              trackingParams: 'idle-prompt',
              dialogMessages: [text('Video paused. Continue watching?')],
              confirmButton: button('Yes'),
            }),
          ],
        },
      },
    },
  },
];
const musicPrompt = {
  openPopupAction: {
    popupType: 'DIALOG',
    popup: {
      youThereRenderer: {
        configData: {
          youThereData: {
            userPromptAfterPauseText: text('Video paused. Continue watching?'),
            actionButton: button('Yes'),
          },
        },
      },
    },
  },
};

// Copy of the extension that never reports activity, so the prompt does appear.
function fallbackOnly() {
  const dir = mkdtempSync(join(tmpdir(), 'still-watching-ext-'));
  cpSync(EXTENSION, dir, { recursive: true });
  const file = join(dir, 'page.js');
  const source = readFileSync(file, 'utf8');
  const patched = source.replace('function reportActivity() {', '$& return;');
  if (patched === source) throw new Error('could not patch page.js');
  writeFileSync(file, patched);
  return dir;
}

// The real prompt comes with a pause; on www that is not part of our data, so add it.
// Also log when YouTube reads the delay to start its prompt timer, to be sure
// that a run without a prompt was really a run where one was due.
const WATCH = `window.__log = [];
  {
    let response;
    Object.defineProperty(window, 'ytInitialPlayerResponse', {
      configurable: true,
      get: () => response,
      set(value) {
        response = value;
        const data = value?.messages?.[0]?.youThereRenderer?.configData.youThereData;
        if (data) Object.defineProperty(data, 'promptDelaySec', {
          enumerable: true,
          get() {
            if (!__log.includes('armed')) __log.push('armed');
            return ${PROMPT_AT_S};
          },
        });
      },
    });
  }
  document.addEventListener('yt-popup-opened', () => {
    __log.push('prompt');
    const text = document.querySelector('yt-confirm-dialog-renderer')?.textContent ?? '';
    if (text.includes('Continue watching')) document.querySelector('#movie_player')?.pauseVideo();
  }, true);
  document.addEventListener('still-watching:answered', () => __log.push('answered'), true);
  document.addEventListener('pause', () => __log.push('pause'), true);`;
const OPEN = `[...document.querySelectorAll('yt-confirm-dialog-renderer, ytmusic-you-there-renderer')]
  .some((e) => e.closest('tp-yt-paper-dialog')?.opened ?? e.getClientRects().length > 0)`;
const STATE = `JSON.stringify({
  log: __log, open: ${OPEN},
  playing: [...document.querySelectorAll('video')].some((v) => !v.paused),
  time: Math.round(document.querySelector('video')?.currentTime ?? -1) })`;

async function openOnce(site, extension) {
  const browser = await launch(extension);
  const page = await browser.newPage();
  await page.send('Network.enable');
  await page.send('Network.setBypassServiceWorker', { bypass: true });
  await page.send('Network.setCookie', {
    name: 'SOCS', value: 'CAI', domain: '.youtube.com', path: '/', secure: true,
  });
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: WATCH });
  await page.send('Fetch.enable', {
    patterns: [{ urlPattern: '*://www.youtube.com/watch*', requestStage: 'Response' }],
  });
  page.on('Fetch.requestPaused', async ({ requestId, responseStatusCode, responseHeaders }) => {
    try {
      const { body, base64Encoded } = await page.send('Fetch.getResponseBody', { requestId });
      const start = 'var ytInitialPlayerResponse = {';
      const html = Buffer.from(body, base64Encoded ? 'base64' : 'utf8').toString();
      const out = html.replace(start, () => `${start}"messages":${JSON.stringify(www)},`);
      await page.send('Fetch.fulfillRequest', {
        requestId,
        responseCode: responseStatusCode,
        responseHeaders: responseHeaders.filter((h) => !/^content-(encoding|length)$/i.test(h.name)),
        body: Buffer.from(out).toString('base64'),
      });
    } catch {
      await page.send('Fetch.continueRequest', { requestId }).catch(() => {});
    }
  });
  await page.send('Page.navigate', {
    url: { www: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
           music: 'https://music.youtube.com/watch?v=dQw4w9WgXcQ' }[site],
  });
  for (let i = 0; i < 25; i++) {
    await sleep(1000);
    const started = await page.eval(`(() => {
      const v = document.querySelector('video');
      if (v && !v.paused && v.currentTime > 0) return true;
      document.querySelector('#movie_player')?.playVideo?.();
      return false;
    })()`).catch(() => false);
    if (started) return { browser, page };
  }
  await browser.close();
  return null;
}

// YouTube sometimes refuses to play in a fresh headless profile.
async function open(site, extension) {
  for (let i = 0; i < 6; i++) {
    const opened = await openOnce(site, extension).catch((e) => console.log(`      ${e.message}`));
    if (opened) return opened;
    console.log(`      (${site} did not start playing, retrying)`);
  }
  throw new Error(`${site} never started playing`);
}

async function idleRun(site, extension) {
  for (let i = 0; i < 6; i++) {
    const { browser, page } = await open(site, extension);
    await sleep(CHECK_AT_S * 1000);
    const state = JSON.parse(await page.eval(STATE));
    if (process.env.SHOTS) await page.screenshot(join(process.env.SHOTS, `${site}-${Date.now()}.png`));
    await browser.close();
    if (state.log.includes('armed')) return state;
    // Happens when the video did not autoplay and the test had to start it.
    console.log(`      (${site} never armed its prompt, retrying)`);
  }
  throw new Error(`${site} never armed its prompt`);
}

// Asks the app to open a popup the way YouTube's own code does.
const openPopup = (page, app, action) =>
  page.eval(`{
    const app = document.querySelector('${app}');
    app.dispatchEvent(new CustomEvent('yt-action', { bubbles: true, composed: true,
      detail: { actionName: 'yt-open-popup-action', args: [${JSON.stringify(action)}, app],
        optionalAction: false, returnValue: [] } }));
  }`);

// Music never arms its prompt after an ad, and signed-out sessions always start
// with one. So check the idle clock it compares, then open its prompt directly.
async function musicRun(extension) {
  const { browser, page } = await open('music', extension);
  await sleep(25_000);
  const idleClockMs = await page.eval('Date.now() - window._lact');
  await openPopup(page, 'ytmusic-app', musicPrompt);
  await sleep(4_000);
  const state = { idleClockMs, ...JSON.parse(await page.eval(STATE)) };
  if (process.env.SHOTS) await page.screenshot(join(process.env.SHOTS, `music-${Date.now()}.png`));
  await browser.close();
  return state;
}

// A dialog that is not the idle prompt must be left alone.
async function foreignDialog(withCancel) {
  const { browser, page } = await open('www', EXTENSION);
  await sleep(8_000); // let the app finish loading
  const action = dialog({
    trackingParams: 'something-else',
    dialogMessages: [text('Delete playlist?')],
    confirmButton: button('Delete'),
    ...(withCancel && { cancelButton: button('Cancel') }),
  });
  await openPopup(page, 'ytd-app', action);
  await sleep(18_000); // longer than one tick
  const state = JSON.parse(await page.eval(STATE));
  await browser.close();
  return state;
}

let failed = false;
function check(name, state, ok) {
  failed ||= !ok;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${JSON.stringify(state)}`);
}

const fallback = fallbackOnly();
try {
  let s = await idleRun('www', null);
  check('www: prompt appears without the extension', s, s.open && !s.playing);
  s = await idleRun('www', EXTENSION);
  check('www: prompt is prevented', s, !s.log.includes('prompt') && !s.open && s.playing);
  s = await idleRun('www', fallback);
  check('www: prompt is answered if it appears', s, s.log.includes('answered') && !s.open && s.playing);

  s = await musicRun(null);
  check('music: without the extension, idle clock runs and prompt stays', s,
    s.idleClockMs > IDLE_MS && s.open && !s.playing);
  s = await musicRun(EXTENSION);
  check('music: idle clock is kept fresh and prompt is answered', s,
    s.idleClockMs < IDLE_MS && s.log.includes('answered') && !s.open && s.playing);

  for (const withCancel of [true, false]) {
    const s = await foreignDialog(withCancel);
    check(`www: other dialog is left alone (cancel button: ${withCancel})`, s, s.open && !s.log.includes('answered'));
  }
} finally {
  rmSync(fallback, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
