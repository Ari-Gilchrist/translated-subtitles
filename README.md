# Dual Subtitles for YouTube

A Chrome extension that shows two lines of subtitles on YouTube: the original, with each word lighting up as it's spoken, and a translation underneath. It's meant for language learners.

Translations are free by default through Google Translate. If you add your own Claude API key, you get translations that handle slang, context and messy auto-generated captions much better, at a cost of roughly US$0.20 per 10 hours of video.

![Demo: words highlight as they are spoken, translation below](docs/demo.gif)

<p>
  <img src="docs/overlay.png" alt="Subtitles on a video" width="560">
  <img src="docs/settings.png" alt="Settings popup" width="230" align="top">
</p>

## Features

- **Follow-along highlighting.** Words change colour the moment they're spoken. The timing is exact on YouTube's auto-generated captions. On captions uploaded by the creator it's estimated (see [Limitations](#limitations)).
- **Translation with context.** Lines are translated in batches of 40, along with the lines around each batch, so an ambiguous word is read in context. For example, German *Werkstatt* comes out as "garage" when the conversation is about a car, not "workshop".
- **Free by default.** Google Translate needs no account or key.
- **Optional Claude engine.** Choose the model and effort level. The settings show an estimated cost and accuracy rating for each option. If Claude fails (bad key, no credit), the extension switches to Google so the subtitles keep going.
- **Cached.** Rewatching a video costs nothing and loads instantly.
- **Stays out of the way.** It replaces YouTube's own captions, works in fullscreen, hides during ads, and toggles with the normal **C** key or CC button.
- 34 target languages.

## Install

The extension isn't on the Chrome Web Store, so you load it yourself:

1. Download the latest `dual-subtitles-for-youtube.zip` from [Releases](../../releases), or clone this repo.
2. Unzip it somewhere permanent. Chrome loads the extension from that folder, so don't delete it.
3. Open `chrome://extensions` and turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the `extension` folder.
5. Pin the extension from the puzzle-piece menu so its settings are one click away.

It works in Chrome, Edge, Brave and other Chromium browsers (version 111 or later).

## Use

1. Open a YouTube video. Captions turn on automatically.
2. In YouTube's settings (gear icon → Subtitles), choose the **original-language** track, e.g. *German (auto-generated)*. Don't choose YouTube's *Auto-translate* option: the extension needs the original text and translates it itself.
3. Click the extension icon to pick your language, engine, and the size of the original and translated text.

Errors, such as an invalid key or a rate limit, appear briefly in the top-left corner of the player.

## Translation engines

| Engine | Cost per 10 h of video* | Accuracy guide** | Notes |
|---|---|---|---|
| Google Translate | Free | 2.5 / 5 | Default. Literal; struggles with slang and recognition errors. Uses Google's unofficial free endpoint, which may rate-limit heavy use. |
| Claude Haiku 5.5, low effort | ≈ $0.18 | 3.5 / 5 | Best value. |
| Claude Haiku 5.5, medium | ≈ $0.24 | 4 / 5 | |
| Claude Haiku 4.5 | ≈ $1.20 | 3 / 5 | Older model with no effort setting. |
| Claude Sonnet 5.5, low | ≈ $3.70 | 4 / 5 | |
| Claude Sonnet 5.5, medium | ≈ $4.80 | 4.5 / 5 | Highest quality. |

\* Assumes about 150 spoken words per minute, at Anthropic's list prices when this was written. Your real usage is shown at the bottom of the settings popup, and the [Claude Console](https://platform.claude.com) shows actual billing.
\** A rough guide based on model tier, not a measured benchmark.

### Getting a Claude API key

1. Sign in at [platform.claude.com](https://platform.claude.com) and add a few dollars of credit under Billing. API usage is billed separately from a Claude.ai subscription.
2. Go to **Settings → API keys → Create key**. A key starting with `sk-ant-api03-` works.
3. Paste it into the extension's settings, choose **Claude** as the engine, and click **Test key**.

To cap spending, set a monthly limit on a separate workspace for this key, or leave auto-reload off so your prepaid balance is the limit.

## Privacy

- Your settings and API key are stored only in your browser's extension storage.
- Caption text is sent directly from your browser to the engine you choose: `translate.googleapis.com` (Google) or `api.anthropic.com` (Claude). Nothing goes to any other server, and there is no analytics or tracking.
- See [PRIVACY.md](PRIVACY.md) for details.

## Limitations

- **Word timing:** YouTube only provides per-word timestamps for auto-generated captions. For captions uploaded by the creator, the highlight moves through each line at an estimated pace.
- **No captions, no subtitles:** the extension works from YouTube's caption tracks and doesn't transcribe audio.
- **YouTube changes:** the extension reads the caption data that YouTube's player downloads. If YouTube changes how that works, the subtitles may stop appearing until `extension/hook.js` is updated. Please open an issue if that happens.
- Desktop YouTube only (`www.youtube.com`), not Shorts or the mobile site.

## Development

```
extension/        the extension itself (load this folder unpacked)
  hook.js         copies YouTube's caption downloads (runs in the page)
  captions.js     parses caption formats into word-timed sentences
  content.js      overlay, highlighting, batching
  background.js   Google / Claude translation, retries, cache
  popup.*         settings
  shared.js       languages, models, price and accuracy estimates
tests/            unit tests and an end-to-end test with mocked YouTube, Google and Claude
scripts/          regenerates the README images
```

```bash
npm install
npx playwright install chromium
npm test                # caption parser unit tests + end-to-end test
npm run screenshots     # regenerate docs/ images (needs ffmpeg)
npm run package         # build dist/dual-subtitles-for-youtube.zip
```

The tests never contact YouTube, Google or Anthropic. Every network call is mocked.

## Disclaimer

This is an independent project. It isn't affiliated with or endorsed by YouTube, Google or Anthropic. YouTube is a trademark of Google LLC. Claude is a trademark of Anthropic PBC.

## License

[MIT](LICENSE)
