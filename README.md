# FocusGPT

**BUILT FOR THE OPENAI DISCORD CHALLENGE: TEN PROMPT BUILD**

Tell Pip, Miso, or Boba what you’re working on. During a focus session, your pixel buddy checks whether the active Chrome tab fits that task. A video lecture might help with homework. A detour to 2048 might earn a nudge.

![The FocusGPT desk with Pip in the meadow and Discord on the whitelist](docs/focus-desk.webp)

## Install

1. Clone the repository to your device with `git clone https://github.com/neonforestmist/FocusGPT.git`.
2. Open `chrome://extensions/` in Chrome 120 or later, turn on **Developer mode**, and click **Load unpacked**. Select the **FocusGPT** folder you cloned, the one containing `manifest.json`.
3. Open FocusGPT from the extensions toolbar. In **Settings**, choose a provider, save its API key, and click **Test connection**.

| Provider | Get a key |
| --- | --- |
| Google AI Studio | Gemini Decisions has a free tier with usage limits. [Create a key](https://aistudio.google.com/app/apikey) · [Pricing](https://aistudio.google.com/docs/pricing#gemini-decision) |
| OpenAI | The Decisions API charges for input tokens. [Create a key](https://platform.openai.com/api-keys) · [Pricing](https://developers.openai.com/api/docs/guides/decisions#pricing-and-availability) |

## Use your buddy

- **Always Show Buddy** is on by default. Turn it off in the Buddy room to show your companion only during a running session. On regular webpages, you can drag the buddy or its tucked-away pocket. Click the pocket to bring your buddy back.
- **Start session** begins the timer and check-ins. After you switch to an eligible tab, FocusGPT gives it 2–5 seconds to settle before checking. The verdict arrives when your provider responds. Your buddy recognizes a return to work, a run of focused checks, and repeated detours.
- **Whitelisted sites** skips AI checks and page locks on domains you trust. Enter `discord` to allow `discord.com` and its subdomains. The recap labels those visits **Allowed by you**.
- **Lock off-task pages** pauses a page after an off-task decision. You can bypass the lock or close the tab. A nudge and a lock have distinct sounds, which you can mute in **Settings**.
- **Pause** stops the clock and checks. **End session** opens a recap with time per site. Revisit it in **History**, or delete it from its **•••** menu.

## Chrome recordings

### Live Google Decisions trial

Google checks a philosophy reading, a report draft, and a detour to 2048. This 48-second recording used a real Google AI Studio key.

https://github.com/user-attachments/assets/214622da-b184-44c9-a08a-f9d4a71456c9

### Setup and whitelist

Watch Discord go from a typed shortcut to an **Allowed by you** entry in the recap (19 seconds).

https://github.com/user-attachments/assets/3d117d04-b1ca-4714-9cf6-b67c4c40c158

### Off-task alarm and page lock

Turn on the player’s sound to hear the nudge and lock alerts, then watch the bypass restore the game (20 seconds).

https://github.com/user-attachments/assets/31411253-419f-448f-aff1-c3fb52316764

The two short demos use sample sites and simulated decisions. All three MP4s are also included in the cloned repository. [Recording files](docs/) · [Challenge write-up](docs/challenge.md)

## What leaves your browser

During a check, your selected provider receives the task, the current hostname and page title, and a small image of the visible tab when available. Live checks include active minutes and up to four recent verdicts. Titles and images may contain document contents. FocusGPT discards images after each check and skips capture on Chrome internal pages, private windows, and whitelisted sites. Keys and the last 60 recaps stay in local extension storage. Showing the buddy between sessions does not start browsing checks.

## License

FocusGPT is licensed under the [Apache License 2.0](LICENSE). [Licenses for bundled assets](docs/artwork.md#asset-licenses)
