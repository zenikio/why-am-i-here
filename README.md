# why am i here

a browser extension that asks **what you came to do** on the websites you choose, keeps your answer in view while you browse, and checks in when your time is up. it can also block the sites that give you nothing. want it everywhere? there's a switch for that, off by default.

## how it works

1. **ask:** open a site and an overlay asks what you're here for and how many minutes you'll give it. it shows your aim, plus how much time and how many opens that site has already cost you today, over 7 days and overall. media is paused until you answer.
2. **pause:** "go" stays locked for a few seconds (15 by default) so you can't type something and rush through.
3. **remind:** a small draggable ring shows the minutes left. hover it for your reason, a live countdown, **+1 min**, **+5 min** and **done**. in the last minute the ring turns red and counts seconds.
4. **check in:** when time is up, you get your own words back and choose **+1**, **+5**, your own number of minutes, or finish. added minutes are kept apart from your plan, so going over still shows.
5. **reflect:** when you finish, you say whether you did what you came for. clicked done by mistake? "keep going" (or esc) takes you back.

your time budget counts **active time**, not the clock. it only runs while the tab is visible, the window is focused, and you're interacting or watching something.

## every website, or only some

by default only your watched sites ask and are timed, so banking, payments and everything else is left alone. if you want it to ask everywhere, turn on **ask on every website** in the toolbar popup or in the settings.

when asking everywhere:

- a session covers a whole domain, so moving between subdomains doesn't ask again.
- local dev servers, raw ip addresses and windows opened by another page (such as sign-in pop-ups) are left alone.
- you can keep a **never ask** list for places like your bank. those sites get no prompt and no tracking.

## blocking

add a site under **blocked sites** on the history page, or use **block this site** on the prompt. it's strict:

- no pass and no "continue anyway".
- unblocking takes 24 hours. you can cancel the request at any time.
- the block page fills the screen with your aim, your picture, how often you've tried to open the site, and the time it took from you before.

## your aim

write what you're working toward, and optionally add a picture of something that matters to you: family, a dream house, anything. the picture is resized and stored only in your browser.

## popup and history

the toolbar icon shows today's summary and any session running now. the full history page has:

- today by default, plus 7 days, 30 days, all, or any specific day
- summary cards, outcomes, time per site and a per-day chart
- a table of sites, and a searchable, filterable log
- settings: your aim and picture, blocked, watched and never-ask lists, the pause length, json export and clear log

everything follows your browser's light or dark theme and uses jetbrains mono.

## install (development)

1. clone this repo.
2. open `chrome://extensions` (chrome, brave, edge) and enable **Developer mode**.
3. click **Load unpacked** and select the `extension/` folder.
4. reload any tabs that were already open.

## privacy and notes

- everything is stored in `chrome.storage.local`. nothing is uploaded. when asking on every website, that includes a record of the sites you spend time on.
- the extension needs access to all sites to show the prompt and to block.
- a session is shared across tabs and ends after 30 minutes of inactivity (logged as `unrecorded`).
- no extension can stop you from disabling it. blocking only protects you from the impulse.
- the manifest `key` pins the extension id, so your data survives moving the folder.
- firefox would need changes (not tested).

## support

if this is useful to you, you can support the project: https://razorpay.me/@zenik

## credits

- [jetbrains mono](https://github.com/JetBrains/JetBrainsMono), licensed under the sil open font license 1.1 (see `extension/fonts/OFL.txt`).

## license

mit
