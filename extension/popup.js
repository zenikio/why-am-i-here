const $ = (id) => document.getElementById(id);

function item(main, meta, rating) {
  const d = document.createElement("div"); d.className = "item";
  const a = document.createElement("div"); a.textContent = main;
  const b = document.createElement("div"); b.className = "meta"; b.textContent = meta;
  if (rating) { const o = document.createElement("span"); o.className = { productive: "yes", life: "partly", wasted: "no" }[rating] || ""; o.textContent = " · " + (Object.fromEntries(RATINGS)[rating] || rating); b.append(o); }
  d.append(a, b);
  return d;
}

(async () => {
  const { log = [], sessions = {}, time = {} } = await chrome.storage.local.get(["log", "sessions", "time"]);
  const t = new Date(), pad = (n) => String(n).padStart(2, "0");
  const timeToday = time[`${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`] || {};
  const midnight = new Date().setHours(0, 0, 0, 0);
  const today = log.filter((l) => l.start >= midnight);
  const mins = (l) => (entrySecs(l) === null ? null : Math.round(entrySecs(l) / 60));
  const split = ratingSplit(today, Object.values(timeToday).reduce((a, b) => a + b, 0));

  [["Productive", fmtSecs(split.productive)],
   ["Wasted", fmtSecs(split.wasted)],
   ["Active min", Math.round(Object.values(timeToday).reduce((a, b) => a + b, 0) / 60)]].forEach(([k, v]) => {
    const d = document.createElement("div"); d.className = "stat";
    d.innerHTML = "<b></b><span></span>";
    d.querySelector("b").textContent = v; d.querySelector("span").textContent = k;
    $("stats").append(d);
  });

  const live = Object.entries(sessions).filter(([, s]) => Date.now() - s.last < 30 * 60000);
  if (!live.length) $("active").innerHTML = '<div class="empty">No active sessions.</div>';
  live.forEach(([site, s]) =>
    $("active").append(item(s.reason, `${site} · ${Math.round((s.used || 0) / 60000)} of ${s.estMin + (s.added || 0)} min`)));

  const recent = [...log].reverse().slice(0, 3);
  if (!recent.length) $("recent").innerHTML = '<div class="empty">Nothing yet.</div>';
  recent.forEach((l) => $("recent").append(item(l.reason, l.site + (mins(l) === null ? "" : ` · ${mins(l)}m`), l.rating)));

  const { settings = {} } = await chrome.storage.local.get("settings");
  $("trackall").checked = settings.askEverywhere === true;
  $("trackall").onchange = async (e) => {
    const { settings: cur = {} } = await chrome.storage.local.get("settings");
    await chrome.storage.local.set({ settings: { ...cur, askEverywhere: e.target.checked } });
  };

  // track (or stop tracking) the website of the current tab
  const DEFAULT_SITES = ["youtube.com","reddit.com","x.com","twitter.com","instagram.com","facebook.com","tiktok.com","netflix.com","twitch.tv","news.ycombinator.com"];
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let tabHost = "";
  try { const u = new URL(tab.url); if (/^https?:$/.test(u.protocol)) tabHost = u.hostname.replace(/^www\./, ""); } catch (_) {}
  if (tabHost && !isLocalHost(tabHost)) {
    const btn = $("trackthis"), wide = $("trackwide"), root = baseDomain(tabHost);
    const covers = (s) => tabHost === s || tabHost.endsWith("." + s);
    const add = async (name) => {
      const { sites: cur = DEFAULT_SITES } = await chrome.storage.local.get("sites");
      await chrome.storage.local.set({ sites: [...cur.filter((s) => s !== name), name] });
      paint();
    };
    const paint = async () => {
      const { sites = DEFAULT_SITES } = await chrome.storage.local.get("sites");
      const entry = sites.find(covers); // the watched entry that covers this page
      btn.hidden = false;
      btn.classList.toggle("on", !!entry);
      btn.textContent = entry ? `✓ Tracking ${entry} · stop` : `Track ${tabHost}`;
      btn.onclick = async () => {
        if (entry) {
          const { sites: cur = DEFAULT_SITES } = await chrome.storage.local.get("sites");
          await chrome.storage.local.set({ sites: cur.filter((s) => s !== entry) });
          paint();
        } else add(tabHost); // just this address, e.g. mail.google.com and not all of google.com
      };
      // offer the whole domain when you're on a subdomain and it isn't already covered
      wide.hidden = !(root !== tabHost && entry !== root && !(entry && root.endsWith("." + entry)));
      wide.textContent = `or all of ${root}`;
      wide.onclick = async () => {
        const { sites: cur = DEFAULT_SITES } = await chrome.storage.local.get("sites");
        // the whole domain replaces narrower entries under it
        await chrome.storage.local.set({ sites: [...cur.filter((s) => s !== root && !s.endsWith("." + root)), root] });
        paint();
      };
    };
    paint();
  }

  $("full").onclick = () => { chrome.runtime.openOptionsPage(); window.close(); };
})();
