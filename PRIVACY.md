# Privacy policy

Dual Subtitles for YouTube doesn't collect, store or sell any personal data. The project has no servers of its own.

## What is stored, and where

These are stored in your browser's local extension storage (`chrome.storage.local`) and never leave your device unless described below:

- Your settings, including your Claude API key if you add one.
- Translated subtitle lines, cached so videos you rewatch don't need translating again. Use **Clear cache** in the settings to delete them.
- A running count of Claude tokens used, for the cost estimate in the settings. Use **reset** to delete it.

Removing the extension deletes all of the above.

## What is sent, and to whom

When you watch a YouTube video with the extension turned on:

- **Google Translate engine (default):** the caption text is sent to `translate.googleapis.com` to be translated. Google's [privacy policy](https://policies.google.com/privacy) applies.
- **Claude engine (optional):** the caption text, the video title, and your API key (as the request's authentication header) are sent to `api.anthropic.com`. Anthropic's [privacy policy](https://www.anthropic.com/legal/privacy) applies.
- **Word lookups:** when you hover over a word, that single word is sent to `translate.googleapis.com`, whichever engine you chose for the subtitles.

Nothing else is sent anywhere. The extension doesn't read your YouTube account, watch history or any other website.

## Permissions

| Permission | Why |
|---|---|
| `storage`, `unlimitedStorage` | Settings and the translation cache. |
| Access to `www.youtube.com` | To read the caption tracks the player downloads and to draw the subtitles. |
| Access to `translate.googleapis.com`, `api.anthropic.com` | To send caption text to the translation engine you chose. |
