// ---------- block list enforcement ----------
// `blocked` is the active list. `pendingUnblock` maps site -> timestamp when it
// stops being blocked. Unblocking is deliberately slow; see UNBLOCK_DELAY_MS in stats.js.
let running = Promise.resolve();
function sync() {
  running = running.then(doSync).catch((e) => console.error("sync failed", e));
  return running;
}

async function doSync() {
  const { blocked = [], pendingUnblock = {} } = await chrome.storage.local.get(["blocked", "pendingUnblock"]);
  const now = Date.now();
  let list = [...blocked];
  const pend = { ...pendingUnblock };
  let changed = false;

  for (const [site, at] of Object.entries(pend)) {
    if (!list.includes(site)) { delete pend[site]; changed = true; }
    else if (at <= now) { list = list.filter((s) => s !== site); delete pend[site]; changed = true; }
  }
  if (changed) await chrome.storage.local.set({ blocked: list, pendingUnblock: pend });

  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: existing.map((r) => r.id),
    addRules: list.map((site, i) => ({
      id: i + 1,
      priority: 1,
      action: { type: "redirect", redirect: { extensionPath: `/blocked.html?site=${encodeURIComponent(site)}` } },
      condition: { requestDomains: [site], resourceTypes: ["main_frame"] },
    })),
  });

  const times = Object.values(pend);
  if (times.length) chrome.alarms.create("unblock", { when: Math.min(...times) + 1000 });
  else chrome.alarms.clear("unblock");
}

chrome.runtime.onInstalled.addListener(sync);
chrome.runtime.onStartup.addListener(sync);
chrome.alarms.onAlarm.addListener(sync);
chrome.storage.onChanged.addListener((c, area) => {
  if (area === "local" && (c.blocked || c.pendingUnblock)) sync();
});
sync();

// ---------- messages ----------
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (!msg) return;
  if (msg.type === "tab" && sender.tab && typeof msg.site === "string") {
    tabQueue = tabQueue.then(async () => {
      const { tabs = {} } = await chrome.storage.session.get("tabs");
      tabs[sender.tab.id] = msg.site;
      await chrome.storage.session.set({ tabs });
    }).catch(() => {});
  } else if (msg.type === "leave" && sender.tab) {
    chrome.tabs.update(sender.tab.id, { url: "chrome://newtab" });
  } else if (msg.type === "block" && typeof msg.site === "string") {
    (async () => {
      const { blocked = [], pendingUnblock = {} } = await chrome.storage.local.get(["blocked", "pendingUnblock"]);
      if (!blocked.includes(msg.site)) blocked.push(msg.site);
      delete pendingUnblock[msg.site];
      await chrome.storage.local.set({ blocked, pendingUnblock });
      await sync();
      respond({ ok: true });
    })();
    return true; // async response
  }
});

// ---------- closed tabs ----------
// Closing a tab can't be intercepted, but we're told right after. If it was the last
// tab on a site you were tracked on, end that visit and ask how it went in a small window.
let tabQueue = Promise.resolve();
chrome.tabs.onRemoved.addListener((tabId, info) => {
  tabQueue = tabQueue.then(() => tabClosed(tabId, info)).catch((e) => console.error("tab close failed", e));
});

async function tabClosed(tabId, info) {
  const { tabs = {} } = await chrome.storage.session.get("tabs");
  const site = tabs[tabId];
  if (!site) return;
  delete tabs[tabId];
  await chrome.storage.session.set({ tabs });
  if (info.isWindowClosing) return;                  // browser quitting: the next page asks instead
  if (Object.values(tabs).includes(site)) return;    // still open in another tab

  const { sessions = {}, log = [] } = await chrome.storage.local.get(["sessions", "log"]);
  const s = sessions[site];
  if (!s || (s.used || 0) < 30000) return;           // too short to be worth asking about
  if (!log.some((l) => l.site === site && l.start === s.start))
    log.push({ site, reason: s.reason, estMin: s.estMin, added: s.added || 0, start: s.start, end: s.last,
               active: Math.round((s.used || 0) / 1000), outcome: "unrecorded", rating: null });
  delete sessions[site];
  await chrome.storage.local.set({ sessions, log });
  chrome.windows.create({
    url: `rate.html?site=${encodeURIComponent(site)}&start=${s.start}`,
    type: "popup", width: 420, height: 300, focused: true,
  });
}
