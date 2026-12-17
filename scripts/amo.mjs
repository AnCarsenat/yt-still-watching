// Uploads the extension to addons.mozilla.org. Needs Node 22+ and `zip`.
//   AMO_KEY=... AMO_SECRET=... node scripts/amo.mjs unlisted|listed
// Normally run by .github/workflows/amo.yml, which takes both from repository
// secrets. Create them at https://addons.mozilla.org/developers/addon/api/key/
//
// Mozilla accepts each version number once, whatever the channel, so bump
// "version" in extension/manifest.json before every upload.
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const API = process.env.AMO_URL ?? 'https://addons.mozilla.org/api/v5/addons/';
const POLL_MS = Number(process.env.AMO_POLL_MS ?? 5_000);
const AMO_KEY = process.env.AMO_KEY?.trim();
const AMO_SECRET = process.env.AMO_SECRET?.trim();
const channel = process.argv[2];

const LISTING = {
  categories: ['photos-music-videos'],
  homepage: { 'en-US': 'https://github.com/AnCarsenat/yt-still-watching' },
  description: {
    'en-US': `YouTube pauses when it thinks you have left, and asks "Video paused. Continue watching?". This add-on keeps playback going on YouTube and YouTube Music.

- Prevents the prompt while something is playing, and answers it if it still appears.
- Works in any language.
- Leaves other YouTube dialogs alone, and never resumes a video you paused yourself.
- Can stop playback after 1, 2, 4 or 8 hours without mouse or keyboard input in the tab.
- Makes no network requests and collects no data.

Not affiliated with YouTube or Google.`,
  },
};

if (!['unlisted', 'listed'].includes(channel)) fail('Say which channel: unlisted or listed');
if (!AMO_KEY || !AMO_SECRET) fail('AMO_KEY and AMO_SECRET are not set');
// Describe a wrong value without printing it.
if (!/^user:\d+:\d+$/.test(AMO_KEY)) {
  const swapped = /^user:\d+:\d+$/.test(AMO_SECRET);
  fail(swapped ? 'AMO_KEY and AMO_SECRET are swapped' : 'AMO_KEY does not look like user:12345:67');
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

function token() {
  const encode = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const iat = Math.floor(Date.now() / 1000);
  const body = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({
    iss: AMO_KEY, jti: randomUUID(), iat, exp: iat + 120,
  })}`;
  return `${body}.${createHmac('sha256', AMO_SECRET).update(body).digest('base64url')}`;
}

async function request(url, options = {}) {
  const response = await fetch(new URL(url, API), {
    ...options,
    headers: { ...options.headers, Authorization: `JWT ${token()}` },
  });
  if (!response.ok) fail(`${response.status} from ${response.url}\n${await response.text()}`);
  return response;
}

const json = async (url, options) => (await request(url, options)).json();

async function poll(what, minutes, check) {
  const end = Date.now() + minutes * 60_000;
  while (Date.now() < end) {
    const result = await check();
    if (result) return result;
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  return console.log(`${what} is still pending after ${minutes} minutes.`);
}

const source = join(import.meta.dirname, '..', 'extension');
const manifest = JSON.parse(readFileSync(join(source, 'manifest.json'), 'utf8'));
const { version } = manifest;
const id = encodeURIComponent(manifest.browser_specific_settings.gecko.id);

const dir = mkdtempSync(join(tmpdir(), 'amo-'));
const file = join(dir, `still-watching-${version}.xpi`);
execFileSync('zip', ['-qr', file, '.'], { cwd: source });
const form = new FormData();
form.set('upload', new Blob([readFileSync(file)]), `still-watching-${version}.xpi`);
form.set('channel', channel);
rmSync(dir, { recursive: true });

console.log(`Uploading ${version} (${channel})`);
const { uuid } = await json('upload/', { method: 'POST', body: form });
const upload = await poll('Validation', 10, async () => {
  const u = await json(`upload/${uuid}/`);
  return u.processed && u;
});
if (!upload) process.exit(1);
for (const m of upload.validation?.messages ?? []) console.log(`  ${m.type}: ${m.message}`);
if (!upload.valid) fail('Mozilla rejected the file. Nothing was submitted.');

await json(`addon/${id}/`, {
  method: 'PUT',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(
    channel === 'listed'
      ? { ...LISTING, version: { upload: uuid, license: 'MIT' } }
      : { version: { upload: uuid } },
  ),
});
console.log('Submitted. Waiting for the signed file.');

const signed = await poll('Signing', 15, async () => {
  const v = await json(`addon/${id}/versions/v${version}/`);
  return v.file.status === 'public' && v.file;
});
if (signed) {
  const out = `still-watching-${version}-signed.xpi`;
  writeFileSync(out, Buffer.from(await (await request(signed.url)).arrayBuffer()));
  console.log(`Signed file: ${out}`);
}
