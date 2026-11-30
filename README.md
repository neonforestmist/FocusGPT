# FocusGPT

**BUILT FOR THE OPENAI DISCORD CHALLENGE: TEN PROMPT BUILD**

FocusGPT is a Chrome extension with a pixel buddy that checks whether your active tab fits the task you set, using a Decisions API.

![The FocusGPT desk with Pip in the meadow and Discord on the whitelist](docs/focus-desk.webp)

<img src="docs/lock-screen.webp" alt="FocusGPT off-task lock screen" width="66%">

## How it works

- **Start session** begins the timer and check-ins. After you switch to a tab, FocusGPT gives a few seconds to settle before checking. The verdict arrives when your provider responds. Your buddy recognizes a return to work, a run of focused checks, and repeated detours/distractions.
- **Always Show Buddy** is on by default. Turn it off in the Buddy room to show your companion only during a running session. On regular websites, you can drag the buddy or its tucked-away pocket. Click the pocket icon to bring your buddy back.
- **Lock off-task pages** pauses a page after an off-task decision. You can bypass the lock or close the tab. A nudge and a lock have distinct sounds, which you can mute in **Settings**.
- **Whitelisted sites** skips AI checks and page locks on domains you trust. Enter (for example) `discord` to allow `discord.com` and its subdomains. The recap labels those visits **Allowed by you**.
- **Pause** stops the clock and checks. **End session** opens a recap with time per site. Revisit it in **History**.

## Chrome recordings

[Watch a live session demo](docs/example-demo.mp4)

## Install

1. Clone the repository to your device with `git clone https://github.com/neonforestmist/FocusGPT.git`.
2. Open `chrome://extensions/` in Google Chrome (should also work in recent versions of Opera, Microsoft Edge, and other browsers that support Chrome extensions), turn on **Developer mode**, and click **Load unpacked**. Select the **FocusGPT** folder you cloned, the one containing `manifest.json`.
3. Open FocusGPT from the extensions toolbar. In **Settings**, choose an AI provider, save its API key, and click **Test connection** for good measure.

| Provider | Get a key |
| --- | --- |
| Google AI Studio | Gemini Decisions has a free tier with usage limits. [Create a key](https://aistudio.google.com/app/apikey) · [Pricing](https://aistudio.google.com/docs/pricing#gemini-decision) |
| OpenAI | The Decisions API charges for input tokens. [Create a key](https://platform.openai.com/api-keys) · [Pricing](https://developers.openai.com/api/docs/guides/decisions#pricing-and-availability) |

## What leaves your browser

During a Decisions API check, your selected provider receives the task, the current hostname and page title, and a small image of the visible tab when available. Live checks include active minutes and up to four recent verdicts. Titles and images may contain document contents. FocusGPT discards images after each check and skips capture on Chrome internal pages, private windows, and whitelisted sites. FocusGPT stores your API key locally and sends it to your selected provider to authenticate requests. Your last 60 session recaps stay in local extension storage. Showing the buddy between sessions does not start browsing checks.

## License

FocusGPT is licensed under the [Apache License 2.0](LICENSE). [Licenses for bundled assets](docs/artwork.md#asset-licenses)
