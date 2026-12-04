# Dual Subtitles for YouTube

Original and translated subtitles on YouTube, with spoken words highlighted.

![Demo: words highlight as they are spoken, translation below](docs/demo.gif)

<p>
  <img src="docs/overlay.png" alt="Subtitles on a video" width="560">
  <img src="docs/settings.png" alt="Settings popup" width="230" align="top">
</p>

<img src="docs/hover.png" alt="Hovering a word shows its translation" width="560">

## Features

- Highlights each word as it's spoken.
- Hover over the subtitles to pause the video, and over any word to see its translation with alternative meanings. Move away and it plays on.
- Translates for free with Google Translate. For better results, use Claude with your own API key (≈ $0.20 per 10 hours of video).
- Translates lines together with the ones around them, so a word like *Werkstatt* comes out as "garage" when the talk is about a car, not "workshop".
- Sets the size of the original and translated text separately, and the highlight colour. You can also turn the translation off to show only the original.
- Translates into 34 languages, and saves translations so rewatching a video costs nothing.

## Install

1. Clone this repo, or click **Code → Download ZIP** and unzip it.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and select the `extension` folder inside the project (the one containing `manifest.json`), not the project folder itself.

Works in Chrome, Edge, Brave and other Chromium browsers (version 111 or later).

## Use

1. Open a YouTube video. Captions turn on automatically.
2. In YouTube's subtitle settings, choose the **original-language** track, not *Auto-translate*.
3. Click the extension icon to choose your language, the translation engine and the text sizes.

To use Claude, create an API key at [platform.claude.com](https://platform.claude.com), paste it into the settings, and click **Test key**. If Claude fails, the extension switches to Google so the subtitles keep going.

## Privacy

Your settings and API key stay in your browser. Caption text goes only to the translation engine you choose, and words you hover over go to Google Translate. There are no analytics. See [PRIVACY.md](PRIVACY.md).

## Limitations

- Words are timed exactly only on auto-generated captions. On captions uploaded by the creator, the timing is estimated.
- The video needs YouTube captions, because the extension doesn't transcribe audio.
- Works only on desktop `www.youtube.com`, not on Shorts or the mobile site.

## Development

```bash
npm install && npx playwright install chromium
npm test                # unit + end-to-end tests (all network calls mocked)
npm run screenshots     # regenerate docs/ images (needs ffmpeg)
npm run package         # build dist/dual-subtitles-for-youtube.zip
```

## Credits

Built with help from Claude, Anthropic's AI model, using [Claude Code](https://claude.com/claude-code).

## License

[MIT](LICENSE). Independent project, not affiliated with YouTube, Google or Anthropic.
