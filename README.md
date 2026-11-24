# why am i here

a browser extension that asks **what you came to do** before a distracting site loads, keeps your answer on screen while you browse, and checks in when your time is up. it never blocks anything. it only makes you decide.

## how it works

1. **ask:** on a watched site (youtube, reddit, x, ...), an overlay asks what you're here for and how long you'll give it. it also shows how much time and how many opens that site has already cost you today, this week and overall. media is paused until you answer.
2. **remind:** a small draggable banner shows your reason and the time left.
3. **check in:** when time is up, you get your own words back ("You came here to: ...") and choose to take 10 more minutes or finish.
4. **reflect:** when you finish, you say whether you did what you came for.

the toolbar icon opens a small popup with today's summary. from there you can open the full history page, which has:

- a daily time chart and a 7-day view, by site
- a card for every site: time, opens, how often you did what you came for, and your recent reasons
- the full log, the watched-site list, and a json export

time only counts while the tab is visible, the window is focused, and you're actually interacting or watching something. background tabs add nothing.

everything is stored locally in `chrome.storage.local`. nothing leaves your browser.

## install (development)

1. clone this repo.
2. open `chrome://extensions` (chrome, brave, edge) and enable **Developer mode**.
3. click **Load unpacked** and select the `extension/` folder.

## notes

- a session is shared across tabs of the same site and lapses after 30 minutes of inactivity (logged as `unrecorded`).
- the content script runs on all pages and checks the hostname against your list, which is what keeps the list editable.
- the manifest `key` pins the extension id, so your data survives moving the folder.
- firefox would need small manifest changes (not tested).

## license

mit
