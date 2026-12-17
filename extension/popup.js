'use strict';

const $ = (id) => document.getElementById(id);

function awayFor(ms) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return null;
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

async function askTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    return await chrome.tabs.sendMessage(tab.id, 'status');
  } catch {
    return null; // not a YouTube tab, or opened before the extension was installed
  }
}

function describe(enabled, status) {
  if (!enabled) return ['Off', 'YouTube can pause your video.'];
  if (!status) return ['No YouTube in this tab', 'On YouTube already? Reload it.'];
  if (status.stoppedByLimit) return ['Stopped, you were away', 'Press play to carry on.'];
  if (!status.playing) return ['Ready', 'Nothing is playing in this tab.'];
  const away = awayFor(status.idleMs);
  return ['Keeping this tab playing', away ? `You have been away ${away}.` : 'You are here.'];
}

async function render() {
  const { enabled, limitHours, answered } = await chrome.storage.local.get({
    enabled: true,
    limitHours: 0,
    answered: 0,
  });
  const status = await askTab();
  const [headline, detail] = describe(enabled, status);

  $('enabled').checked = enabled;
  $('limit').disabled = !enabled;
  document.querySelector(`[name=limit][value="${limitHours}"]`).checked = true;
  $('headline').textContent = headline;
  $('detail').textContent = detail;
  $('status').classList.toggle('lit', Boolean(enabled && status?.playing));
  $('answered').hidden = answered === 0;
  $('answered').textContent = `${answered} ${answered === 1 ? 'prompt' : 'prompts'} answered for you`;
}

$('enabled').addEventListener('change', (e) =>
  chrome.storage.local.set({ enabled: e.target.checked }),
);
$('limit').addEventListener('change', (e) =>
  chrome.storage.local.set({ limitHours: Number(e.target.value) }),
);

chrome.storage.onChanged.addListener(render);
setInterval(render, 5_000);
render();
