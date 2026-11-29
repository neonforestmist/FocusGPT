# FocusGPT v1.0

**BUILT FOR THE OPENAI DISCORD CHALLENGE: TEN PROMPT BUILD**

Tell Pip, Miso, or Boba what you’re working on and start the timer. Your pixel buddy checks whether the active Chrome tab fits that task. A lecture on YouTube might help with homework. A game of 2048 during the same session might earn a nudge.

[![FocusGPT’s desk with a pixel buddy and session setup](docs/focus-desk.webp)](docs/setup-and-whitelist.mp4)

## Watch it work

| Chrome recording | What to look for |
| --- | --- |
| [Set up a session and whitelist Discord](docs/setup-and-whitelist.mp4) | Add a site, review the sound preference, and see how a trusted visit appears in the recap. |
| [Hear a nudge and see a page lock](docs/alarms-and-locks.mp4) | The red glow, two different alerts, and the bypass that lets you keep working. |
| [Watch a live Google Decisions trial](docs/philosophy-live.mp4) | A philosophy reading, a report draft, a detour to 2048, and the three sites in the recap. |

The first two demos use sample sites and simulated decisions so the interactions are reproducible. The live trial used a real Google AI Studio key in an earlier build. [Read the eight-prompt build write-up](docs/challenge.md).

## Install

1. With Chrome 120+ and Node.js 22.9+, run `npm run build` in this folder.
2. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select **dist/FocusGPT**.
3. Open FocusGPT from the toolbar. In **Settings**, choose a provider, save your key, and click **Test connection**. The timer and buddy also work offline.

## Bring one API key

| Provider | Key and pricing |
| --- | --- |
| Google AI Studio · `gemini-decision-1` | The Gemini Decisions API is **free within the free-tier limits**. Paid-tier usage has separate pricing. [Create a Google key](https://aistudio.google.com/app/apikey) · [Gemini Decision 1 pricing](https://aistudio.google.com/docs/pricing#gemini-decision) |
| OpenAI · `gpt-6-luna` | OpenAI charges $0.10 per million uncached input tokens for Decisions. Output is free. [Create an OpenAI key](https://platform.openai.com/api-keys) · [Decisions pricing](https://developers.openai.com/api/docs/guides/decisions#pricing-and-availability) |

Alternatively, copy `.env.example` to `.env`, set `GEMINI_API_KEY` or `OPENAI_API_KEY`, and run `npm start` to use the local relay. A saved key in Settings takes precedence for that provider. Git ignores local env files. The extension build includes only its packaged code and assets.

## During a session

- **Whitelisted sites** lets you trust a domain and its subdomains. Enter `discord` or `discord.com` and select **Add**. The recap marks those visits **Allowed by you** and the buddy skips checks and locks there.
- The buddy recognizes a return to work, several focused check-ins in a row, and repeated detours. An off-task nudge adds a red glow and a short alarm. A page lock has its own sound.
- **Lock off-task pages** lets your buddy pause a page after an off-task decision. You can bypass a mistaken decision, close the tab, or switch off locking. **Settings** has a separate sound switch.
- **Pause** stops the clock. **End session** opens a recap with time per site and check results. Open **History** to revisit a session or delete it through its **•••** menu.

## What leaves your browser

Your selected provider receives the task, current hostname and title. Live checks include elapsed active minutes, up to four recent verdict labels, and a small image of the visible tab when available. A title or image can contain document contents. FocusGPT discards images after each check and skips capture on Chrome internal pages, private windows, and whitelisted sites. Saved keys and the last 60 recaps stay in local extension storage.

## Development and license

The Chrome build is **v1.0 alpha**. Run `npm test` for the unit and worker tests. For the browser suite, install `playwright-core`, build the extension, and run `CHROME_PATH=/path/to/chrome node tests/chrome.smoke.mjs` with Chrome for Testing.

FocusGPT is released under the [Apache License 2.0](LICENSE). Kenney’s seven sound effects carry a CC0 public-domain dedication. The two fonts use the SIL Open Font License. [Sound credits](assets/sounds/SOURCES.txt) · [Bricolage Grotesque](assets/fonts/bricolage-OFL.txt) · [Pixelify Sans](assets/fonts/pixelify-OFL.txt) · [Pixel artwork](docs/artwork.md).
