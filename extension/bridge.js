// Carries settings from extension storage to page.js, and status back.
// Event details are strings because Firefox does not share objects across worlds.
(() => {
  'use strict';

  const DEFAULTS = { enabled: true, limitHours: 0 };

  async function sendSettings() {
    const detail = JSON.stringify(await chrome.storage.local.get(DEFAULTS));
    document.dispatchEvent(new CustomEvent('still-watching:settings', { detail }));
  }

  document.addEventListener('still-watching:ready', sendSettings);
  sendSettings();

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.enabled || changes.limitHours) sendSettings();
  });

  document.addEventListener('still-watching:answered', async () => {
    const { answered } = await chrome.storage.local.get({ answered: 0 });
    chrome.storage.local.set({ answered: answered + 1 });
  });

  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message !== 'status') return;
    let status = null;
    const receive = (e) => (status = JSON.parse(e.detail));
    document.addEventListener('still-watching:status', receive, { once: true });
    document.dispatchEvent(new CustomEvent('still-watching:ask')); // answered synchronously
    document.removeEventListener('still-watching:status', receive);
    reply(status);
  });
})();
