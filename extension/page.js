// Runs in the page's own JavaScript world, because YouTube's idle clock and
// dialog data are not visible to a normal content script.
//
// 1. Prevent: YouTube shows the prompt only if `window._lact` (time of last
//    activity) is older than a threshold. While something plays, keep it fresh.
// 2. Fall back: if the prompt appears anyway, press its button and resume.
(() => {
  'use strict';

  const TICK_MS = 15_000;
  const RESUME_CHECK_MS = 800;
  // How closely a pause must precede an unidentified dialog to be its cause.
  const PAUSE_WINDOW_MS = 5_000;
  const DIALOGS = 'ytmusic-you-there-renderer, yt-confirm-dialog-renderer';

  let settings = null; // { enabled, limitHours }, null until bridge.js sends it
  let lastInput = Date.now();
  let lastAutoPause = 0; // last pause that did not follow user input
  let stoppedByLimit = false;
  const handled = new WeakSet(); // dialogs being answered right now

  const player = () => document.querySelector('#movie_player');
  const playingMedia = () =>
    [...document.querySelectorAll('video, audio')].find((m) => !m.paused && !m.ended);

  // --- 1. Prevent -----------------------------------------------------------

  function reportActivity() {
    // Leave it alone until YouTube has created it: setting it first would make
    // YouTube skip installing its own activity listeners.
    if (typeof window._lact !== 'number') return;
    window._lact = Date.now();
    // Same callback YouTube runs on a mouse move. Cancels a pending warning.
    try {
      window.ytglobal?.ytUtilActivityCallback_?.();
    } catch {}
  }

  function tick() {
    if (!settings?.enabled) return;
    const media = playingMedia();
    if (!media) {
      answerPrompts();
      return;
    }
    if (stoppedByLimit) {
      // Playing again after we stopped it, e.g. from a media key.
      stoppedByLimit = false;
      lastInput = Date.now();
    }
    if (settings.limitHours && Date.now() - lastInput >= settings.limitHours * 3_600_000) {
      stoppedByLimit = true;
      const p = player();
      if (p?.pauseVideo) p.pauseVideo();
      else media.pause();
      return;
    }
    reportActivity();
  }

  // --- 2. Fall back ---------------------------------------------------------

  const dataOf = (el) => el.data ?? el.polymerController?.data ?? el.inst?.data;

  function isOpen(el) {
    const overlay = el.closest('tp-yt-paper-dialog');
    // `opened` is right even in background tabs, where rendering is suspended.
    if (typeof overlay?.opened === 'boolean') return overlay.opened;
    return el.getClientRects().length > 0;
  }

  // Every confirm dialog that the current video's idle prompt can open.
  function idleDialogs() {
    const found = [];
    const visit = (node) => {
      if (!node || typeof node !== 'object') return;
      if (node.confirmDialogRenderer) found.push(node.confirmDialogRenderer);
      Object.values(node).forEach(visit);
    };
    try {
      const messages = player()?.getPlayerResponse?.()?.messages ?? [];
      messages.forEach((m) => visit(m.youThereRenderer));
    } catch {}
    return found;
  }

  // YouTube uses the same element for "Delete playlist?", so be sure first.
  function isIdlePrompt(el) {
    if (el.localName === 'ytmusic-you-there-renderer') return true;
    const data = dataOf(el);
    if (data) {
      const known = idleDialogs();
      if (known.length) {
        return known.some(
          (d) => d === data || (d.trackingParams && d.trackingParams === data.trackingParams),
        );
      }
      if (data.cancelButton) return false;
    }
    // YouTube gave us nothing to compare with: accept only a one-button one that arrived with a pause
    // the user did not cause, and that they have not touched since.
    const cancel = el.querySelector('#cancel-button');
    if (cancel && !cancel.hidden && cancel.getClientRects().length) return false;
    return Date.now() - lastAutoPause < PAUSE_WINDOW_MS && lastInput < lastAutoPause;
  }

  function answerPrompts() {
    if (!settings?.enabled || stoppedByLimit) return;
    for (const el of document.querySelectorAll(DIALOGS)) {
      if (handled.has(el) || !isOpen(el) || !isIdlePrompt(el)) continue;
      const holder = el.querySelector('#confirm-button') ?? el.querySelector('[dialog-confirm]');
      const button = holder?.querySelector('button, a, tp-yt-paper-button') ?? holder;
      if (!button) continue;

      handled.add(el);
      reportActivity();
      button.click();
      document.dispatchEvent(new CustomEvent('still-watching:answered'));
      const pressedAt = Date.now();
      setTimeout(() => {
        handled.delete(el);
        if (isOpen(el)) el.closest('tp-yt-paper-dialog')?.close?.();
        // Do not fight a user who came back and paused in the meantime.
        if (playingMedia() || lastInput > pressedAt) return;
        const p = player();
        if (p?.playVideo) p.playVideo();
        else document.querySelector('video')?.play().catch(() => {});
      }, RESUME_CHECK_MS);
    }
  }

  // --- Events ---------------------------------------------------------------

  for (const type of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) {
    window.addEventListener(
      type,
      (e) => {
        if (e.isTrusted) lastInput = Date.now();
      },
      { capture: true, passive: true },
    );
  }

  // The prompt always pauses the video, so a pause is the moment to look.
  document.addEventListener(
    'pause',
    () => {
      if (Date.now() - lastInput > 1_000) lastAutoPause = Date.now();
      for (const delay of [0, 300, 1_000, 3_000]) setTimeout(answerPrompts, delay);
    },
    true,
  );
  document.addEventListener('yt-popup-opened', () => setTimeout(answerPrompts, 0), true);

  document.addEventListener('still-watching:settings', (e) => {
    settings = JSON.parse(e.detail);
    tick();
  });

  document.addEventListener('still-watching:ask', () => {
    const detail = JSON.stringify({
      playing: Boolean(playingMedia()),
      stoppedByLimit,
      idleMs: Date.now() - lastInput,
    });
    document.dispatchEvent(new CustomEvent('still-watching:status', { detail }));
  });

  setInterval(tick, TICK_MS);
  document.dispatchEvent(new CustomEvent('still-watching:ready'));
})();
