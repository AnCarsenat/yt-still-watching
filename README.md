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

**Firefox, LibreWolf** (128 or later)

1. Download [still-watching-1.0.0-signed.xpi](https://github.com/AnCarsenat/yt-still-watching/releases/download/v1.0.0/still-watching-1.0.0-signed.xpi).
   It is signed by Mozilla, so it stays installed.
2. If the browser does not offer to install it, press Ctrl+O and open the file.

The [addons.mozilla.org page](https://addons.mozilla.org/firefox/addon/still-watching@ancarsenat.github.io/)
is waiting for Mozilla's review. The link works once it is approved.

**Chrome, Chromium, Edge, Brave** (111 or later)

1. Download [still-watching-1.0.0.zip](https://github.com/AnCarsenat/yt-still-watching/releases/download/v1.0.0/still-watching-1.0.0.zip)
   and unzip it into a folder you will keep.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose that folder.

It is not on the Chrome Web Store.

Reload any YouTube tabs that were already open. All versions are on the
[releases page](https://github.com/AnCarsenat/yt-still-watching/releases).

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

## Publish a new version

1. Raise `version` in `extension/manifest.json` and push.
2. Run the [Upload to Mozilla](https://github.com/AnCarsenat/yt-still-watching/actions/workflows/amo.yml)
   workflow. It needs the repository secrets `AMO_KEY` and `AMO_SECRET`.

## Licence

[MIT](LICENSE). Not affiliated with YouTube or Google.
