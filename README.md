# Still Watching

A Chrome and Firefox extension that stops YouTube from pausing with
"Video paused. Continue watching?". Works on YouTube and YouTube Music.

![The popup in light and dark mode](docs/popup.png)

## What it does

- **Prevents the prompt.** YouTube shows it only when its own idle clock gets
  too old. While something is playing, the extension keeps that clock fresh, so
  playback is not interrupted.
- **Answers it if it still appears.** It presses the button and resumes the video.
- **Leaves other dialogs alone.** YouTube uses the same dialog for things like
  "Delete playlist?". The extension checks that a dialog is the idle prompt
  before it presses anything.
- **Leaves your pauses alone.** It resumes a video only after answering a prompt,
  so the pause button and media keys work as usual.
- **Can stop when you are away.** Optional: pause after 1, 2, 4 or 8 hours
  without any mouse or keyboard input in the tab.

It works in any language, because it does not look at the text of the prompt.

## Install

Download or clone this repository first.

**Chrome, Chromium, Edge, Brave** (111 or later)

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `extension` folder.

**Firefox** (128 or later)

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on** and choose `extension/manifest.json`.

Firefox removes temporary add-ons when it closes. A permanent install needs a
version signed by Mozilla, which does not exist yet.

Reload any YouTube tabs that were already open.

## Privacy

No network requests, no analytics. The only permission is `storage`, for your
settings and a count of answered prompts. Both stay in your browser.

## How it works

| File | Role |
| --- | --- |
| `extension/page.js` | Runs inside the page. Keeps `window._lact` fresh and answers prompts. |
| `extension/bridge.js` | Passes settings and status between the page and the extension. |
| `extension/popup.*` | The popup. |

There is no build step and there are no dependencies.

## Test

```sh
node test/live.mjs
```

Needs Node 22 or later, Chromium and a network connection. It opens the real
YouTube and YouTube Music in headless Chromium.

- **YouTube:** the page gets an idle prompt with short delays. The test checks
  that the prompt appears without the extension, is prevented with it, and is
  answered when prevention is switched off.
- **YouTube Music:** the test checks that the idle clock stays fresh, then opens
  the prompt directly and checks that it is answered.
- **Other dialogs:** the test checks that they stay open.

## Licence

[MIT](LICENSE). Not affiliated with YouTube or Google.
