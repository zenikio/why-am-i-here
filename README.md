# why am i here

a browser extension that asks **what you came to do** before a distracting site loads, keeps your answer on screen while you browse, and checks in when your time is up. it never blocks anything. it only makes you decide.

## how it works

1. **ask:** on a watched site (youtube, reddit, x, ...), an overlay asks what you're here for and how many minutes you'll give it (you type the number). it also shows how much time and how many opens that site has already cost you today, over 7 days and overall. media is paused until you answer.
2. **pause:** "go" stays locked for a few seconds (15 by default) so you can't type something and rush through. you can type while it counts down. change it, or set it to 0, in the settings on the history page.
3. **remind:** a small draggable banner shows your reason and the time you have left.
4. **check in:** when your time is up, you get your own words back ("you came here to: ...") and choose to take 10 more minutes or finish.
5. **reflect:** when you finish, you say whether you did what you came for.

your time budget counts **active time**, not the clock. it only runs while the tab is visible, the window is focused, and you're interacting or watching something. background tabs add nothing.

## the toolbar popup

click the toolbar icon for today's summary: visits, how often you did what you came for, active minutes, any session running now, and your last few visits. from there you can open the full history page.

## the history page

- a range switcher (today, 7 days, 30 days, all) that scopes everything below it
- summary cards and an outcome bar (did it, partly, no)
- time per site, and a stacked per-day chart for the last 7 or 30 days
- a compact table of sites with time, opens, how often you did what you came for, and your latest reason
- the full log, with search and site and outcome filters, paginated
- settings: watched sites, the pause length, json export, clear log

the prompt, popup and history page follow your browser's light or dark theme and use jetbrains mono.

## install (development)

1. clone this repo.
2. open `chrome://extensions` (chrome, brave, edge) and enable **Developer mode**.
3. click **Load unpacked** and select the `extension/` folder.

## notes

- everything is stored locally in `chrome.storage.local`. nothing leaves your browser.
- a session is shared across tabs of the same site and ends after 30 minutes of inactivity (logged as `unrecorded`).
- visits logged before active-time tracking have no reliable duration, so they show as `–` and are left out of the planned vs used stats.
- the content script runs on all pages and checks the hostname against your list, which is what keeps the list editable.
- the manifest `key` pins the extension id, so your data survives moving the folder.
- firefox would need small manifest changes (not tested).

## support

if this is useful to you, you can support the project: https://razorpay.me/@zenik

## credits

- [jetbrains mono](https://github.com/JetBrains/JetBrainsMono), licensed under the sil open font license 1.1 (see `extension/fonts/OFL.txt`).

## license

mit
