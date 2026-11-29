# How we built FocusGPT

**OPENAI DISCORD CHALLENGE: TEN PROMPT BUILD**

The starting question was whether a buddy could tell the difference between watching a video *for* an assignment and watching one to put it off. Each session begins with the person’s own description of the work. A Decisions API compares a page with that description, and the extension handles the timer, dialogue, animations, and history locally.

## Eight prompts so far

| Prompt | What changed |
| --- | --- |
| 1 | Built the Chrome extension, task templates, two provider options, and three original pixel buddies. |
| 2 | Made saved-key status visible, put the draggable buddy on webpages, and added a per-site recap. |
| 3 | Switched to start/stop timing, made checks respond to navigation, tightened the recap, and added history deletion. |
| 4 | Made visual checks standard, expanded the buddies’ reactions, and added an optional page lock with a bypass. |
| 5 | Kept development on v1.0 alpha, aligned History with the desk, and rewrote the dialogue around task relevance. |
| 6 | Added drag and landing motion, a native Chrome side panel for New Tab, and single-session delete controls. |
| 7 | Moved deletion into a row menu and split petting from tucking. Six quick taps earn a pixel rainbow. |
| 8 | Added a site whitelist, timing-aware dialogue, sound controls and alerts, public setup instructions, and recordings. |

## One decision that shaped the product

Early check-ins could correctly label a tab and still say something unrelated to the work. Keeping the verdict and dialogue separate lets Pip welcome someone back from a detour or acknowledge several focused checks in a row. The classifier can use active minutes and recent verdicts to interpret an ambiguous page, but it needs evidence from the current page to call it off task. A user’s whitelist takes precedence. That matters for Discord, where the same domain can hold both the class discussion and the distraction.

## What we tested

In a live trial, Google classified an Aristotle reading and the report draft as on task. When the active tab switched to 2048, the buddy reacted and the game appeared as off task in the recap. [Watch the live trial](philosophy-live.mp4).

For repeatable interaction tests, we also used a separate Chrome profile with synthetic sites and provider responses. That let us check false-positive bypass, muting, and whitelist behavior without recording anyone’s browsing or credentials. [Whitelist walkthrough](setup-and-whitelist.mp4) · [Alarm and lock walkthrough](alarms-and-locks.mp4).
