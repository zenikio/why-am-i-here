const DEFAULT_SITES = ["youtube.com","reddit.com","x.com","twitter.com","instagram.com","facebook.com","tiktok.com","netflix.com","twitch.tv","news.ycombinator.com"];
const PAGE_SIZE = 15;
const $ = (id) => document.getElementById(id);
const state = { range: "today", day: "", page: 0, q: "", site: "" };
const SITE_LIMIT = 12;
let showAllSites = false;
let DATA = { log: [], time: {}, sites: DEFAULT_SITES, blocked: [], pendingUnblock: {}, settings: {} };
let sitesLoaded = false;

const color = (site) => {
  let h = 0;
  for (const c of site) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 55% 52%)`;
};
const sumVals = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0);
const pct = (n, d) => (d ? Math.round((100 * n) / d) + "%" : "–");
const RATE_VAR = { productive: "--yes", break: "--accent", life: "--partly", wasted: "--no", unrated: "--unrec" };
const RATE_LABEL = { ...Object.fromEntries(RATINGS), unrated: "Unrated" };

function h(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  Object.assign(n, props);
  kids.forEach((k) => n.append(k));
  return n;
}

// ---------- range ----------
// The selected range as timestamps plus the matching YYYY-MM-DD keys (both ends inclusive-exclusive for ms).
function bounds() {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  if (state.range === "all") return { from: 0, to: Infinity, fromKey: "", toKey: "9999-99-99" };
  if (state.range === "day") {
    const [y, m, dd] = state.day.split("-").map(Number);
    const from = new Date(y, m - 1, dd).getTime(), to = new Date(y, m - 1, dd + 1).getTime();
    return { from, to, fromKey: state.day, toKey: state.day };
  }
  if (state.range !== "today") d.setDate(d.getDate() - (Number(state.range) - 1));
  return { from: d.getTime(), to: Infinity, fromKey: dayKeyOf(d), toKey: "9999-99-99" };
}
const singleDay = () => state.range === "today" || state.range === "day";
const logRange = () => { const b = bounds(); return DATA.log.filter((l) => l.start >= b.from && l.start < b.to); };

function timeBySite() {
  const out = {}, b = bounds();
  for (const [day, sites] of Object.entries(DATA.time)) {
    if (day < b.fromKey || day > b.toKey) continue;
    for (const [s, v] of Object.entries(sites)) out[s] = (out[s] || 0) + v;
  }
  return out;
}

// ---------- summary ----------
function renderSummary() {
  const logs = logRange();
  const secs = sumVals(timeBySite());
  const timed = logs.filter((l) => entrySecs(l) !== null); // old entries have no real duration
  const over = timed.filter((l) => entrySecs(l) / 60 > l.estMin).length;
  const avg = (a) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : 0);

  const cards = [
    ["Time spent", fmtSecs(secs), "active"],
    ["Opens", logs.length, "sessions"],
    ["Went over time", pct(over, timed.length), "used more than planned"],
    ["Planned / used", timed.length ? `${avg(timed.map((l) => l.estMin))} / ${avg(timed.map((l) => Math.round(entrySecs(l) / 60)))} min` : "–", "average per open"],
  ];
  $("cards").replaceChildren(...cards.map(([k, v, sub]) =>
    h("div", { className: "stat" }, h("b", { textContent: v }), h("span", { textContent: k }), h("small", { textContent: sub }))));
}

// ---------- ratings ----------
// coloured segments for a { productive, break, wasted, unrated } split
function ratingSegments(split, sizeProp) {
  const total = sumVals(split);
  return Object.entries(split).filter(([, v]) => v > 0).map(([k, v]) => {
    const seg = h("div", { title: `${RATE_LABEL[k]}: ${fmtSecs(v)}` });
    seg.style.background = `var(${RATE_VAR[k]})`;
    seg.style[sizeProp] = `${(100 * v) / total}%`;
    return seg;
  });
}

function renderRatings() {
  const split = ratingSplit(logRange(), sumVals(timeBySite()));
  $("ratecards").replaceChildren(...Object.entries(split).map(([k, v]) => {
    const num = h("b", { textContent: fmtSecs(v) });
    num.style.color = `var(${RATE_VAR[k]})`;
    return h("div", { className: "stat" }, num, h("span", { textContent: RATE_LABEL[k] }),
      h("small", { textContent: pct(v, sumVals(split)) }));
  }));
  $("ratebar").replaceChildren(...ratingSegments(split, "width"));
}

function renderRatingDays(days) {
  const splits = days.map((d) => {
    const key = dayKeyOf(d);
    return ratingSplit(DATA.log.filter((l) => dayKeyOf(new Date(l.start)) === key), sumVals(DATA.time[key]));
  });
  const max = Math.max(1, ...splits.map(sumVals));
  $("byrating").replaceChildren(...days.map((d, i) => {
    const stack = h("div", { className: "stack" }, ...ratingSegments(splits[i], "height"));
    stack.style.height = `${(sumVals(splits[i]) / max) * 130}px`;
    const n = days.length;
    const label = n === 7
      ? d.toLocaleDateString(undefined, { weekday: "short" })
      : d.toLocaleDateString(undefined, { month: "numeric", day: "numeric" });
    const tip = Object.entries(splits[i]).filter(([, v]) => v).map(([k, v]) => `${RATE_LABEL[k]} ${fmtSecs(v)}`).join(", ");
    return h("div", { className: "day", title: `${d.toLocaleDateString()}: ${tip || "nothing"}` }, stack,
      h("div", { textContent: n === 7 || i % 5 === n % 5 || i === n - 1 ? label : "", style: "margin-top:4px;white-space:nowrap" }));
  }));
  $("ratelegend").replaceChildren(...Object.keys(RATE_VAR).map((k) => {
    const dot = h("span", { className: "dot" }); dot.style.background = `var(${RATE_VAR[k]})`;
    return h("span", {}, dot, RATE_LABEL[k]);
  }));
}

// change (or add) the rating of a logged visit
async function rate(entry, rating) {
  const { log = [] } = await chrome.storage.local.get("log");
  const found = log.find((l) => l.start === entry.start && l.site === entry.site);
  if (!found) return;
  found.rating = rating || null;
  await chrome.storage.local.set({ log });
}

function rateSelect(l) {
  const sel = h("select", { onchange: (e) => rate(l, e.target.value) },
    h("option", { value: "", textContent: "Unrated" }),
    ...RATINGS.map(([value, textContent]) => h("option", { value, textContent })));
  sel.value = l.rating || "";
  return sel;
}

// ---------- charts ----------
function renderSiteBars() {
  const data = Object.entries(timeBySite()).sort((a, b) => b[1] - a[1]);
  const box = $("sitebars");
  if (!data.length) return box.replaceChildren(h("div", { className: "empty", textContent: "No tracked time in this range." }));
  const max = data[0][1];
  const shown = showAllSites ? data : data.slice(0, SITE_LIMIT);
  box.replaceChildren(...shown.map(([site, secs]) => {
    const fill = h("div", { className: "fill" });
    fill.style.cssText = `width:${(secs / max) * 100}%;background:${color(site)}`;
    return h("div", { className: "bar-row" },
      h("span", { className: "n", textContent: site }),
      h("div", { className: "track" }, fill),
      h("span", { className: "v", textContent: fmtSecs(secs) }));
  }), ...moreButton(data.length));
}

// "show all N" / "show top 12" toggle shared by the bars and the table
function moreButton(total) {
  if (total <= SITE_LIMIT) return [];
  return [h("button", { className: "btn more", textContent: showAllSites ? `Show top ${SITE_LIMIT}` : `Show all ${total} sites`,
    onclick: () => { showAllSites = !showAllSites; renderSiteBars(); renderSites(); } })];
}

function renderByDay() {
  $("bydaywrap").hidden = singleDay();
  if (singleDay()) return;
  const n = state.range === "7" ? 7 : 30;
  $("bydaylabel").textContent = `last ${n} days`;
  const days = [];
  for (let i = n - 1; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); days.push(d); }
  renderRatingDays(days);
  const maxTotal = Math.max(1, ...days.map((d) => sumVals(DATA.time[dayKeyOf(d)])));
  const seen = new Set();
  // keep the 6 biggest sites of this period, fold everything else into "other"
  const totals = {};
  days.forEach((d) => Object.entries(DATA.time[dayKeyOf(d)] || {}).forEach(([s, v]) => { totals[s] = (totals[s] || 0) + v; }));
  const top = new Set(Object.entries(totals).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([s]) => s));
  const grouped = (data) => {
    const out = {};
    for (const [s, v] of Object.entries(data)) { const k = top.has(s) ? s : "other"; out[k] = (out[k] || 0) + v; }
    return out;
  };

  $("byday").replaceChildren(...days.map((d, i) => {
    const data = grouped(DATA.time[dayKeyOf(d)] || {});
    const stack = h("div", { className: "stack" });
    stack.style.height = `${(sumVals(data) / maxTotal) * 130}px`;
    Object.entries(data).sort((a, b) => b[1] - a[1]).forEach(([site, secs]) => {
      seen.add(site);
      const seg = h("div", { title: `${site}: ${fmtSecs(secs)}` });
      seg.style.cssText = `background:${color(site)};flex:${secs}`;
      stack.append(seg);
    });
    const showLabel = n === 7 || i % 5 === n % 5 || i === n - 1;
    const label = n === 7
      ? d.toLocaleDateString(undefined, { weekday: "short" })
      : d.toLocaleDateString(undefined, { month: "numeric", day: "numeric" });
    const col = h("div", { className: "day", title: `${d.toLocaleDateString()}: ${fmtSecs(sumVals(data))}` },
      h("div", { textContent: n === 7 && sumVals(data) ? fmtSecs(sumVals(data)) : "" }),
      stack,
      h("div", { textContent: showLabel ? label : "", style: "margin-top:4px;white-space:nowrap" }));
    return col;
  }));
  $("daylegend").replaceChildren(...[...seen].map((s) => {
    const dot = h("span", { className: "dot" }); dot.style.background = color(s);
    return h("span", {}, dot, s);
  }));
}

// ---------- sites table ----------
function renderSites() {
  const logs = logRange(), tbs = timeBySite();
  const names = new Set([...logs.map((l) => l.site), ...Object.keys(tbs)]);
  const rows = [...names].map((site) => {
    const mine = logs.filter((l) => l.site === site);
    const last = mine.length ? mine.reduce((a, b) => (b.start > a.start ? b : a)) : null;
    return { site, split: ratingSplit(mine, tbs[site] || 0), secs: tbs[site] || 0, opens: mine.length, last };
  }).sort((a, b) => b.secs - a.secs || b.opens - a.opens);

  const body = $("siterows");
  if (!rows.length) { $("sitemore").replaceChildren(); return body.replaceChildren(h("tr", {}, h("td", { colSpan: 5, className: "empty", textContent: "Nothing in this range." }))); }
  $("sitemore").replaceChildren(...moreButton(rows.length));
  const shownRows = showAllSites ? rows : rows.slice(0, SITE_LIMIT);
  body.replaceChildren(...shownRows.map((r) => {
    const dot = h("span", { className: "dot" }); dot.style.background = color(r.site);
    const tr = h("tr", r.opens ? { className: "click", title: "Filter the log to this site" } : {},
      h("td", {}, dot, r.site),
      h("td", { className: "num", textContent: fmtSecs(r.secs) }),
      h("td", { className: "num", textContent: r.opens || "–" }),
      h("td", { title: Object.entries(r.split).filter(([, v]) => v).map(([k, v]) => `${RATE_LABEL[k]} ${fmtSecs(v)}`).join(", ") },
        h("div", { className: "split" }, ...ratingSegments(r.split, "width"))),
      h("td", { className: "reason", textContent: r.last ? r.last.reason : "" }));
    if (r.opens) tr.onclick = () => { state.site = r.site; state.page = 0; $("fsite").value = r.site; renderLog(); $("loghead").scrollIntoView({ behavior: "smooth" }); };
    return tr;
  }));
}

// ---------- log (filtered + paginated) ----------
function syncSiteFilter() {
  const sel = $("fsite");
  const names = [...new Set(DATA.log.map((l) => l.site))].sort();
  sel.replaceChildren(h("option", { value: "", textContent: "All sites" }), ...names.map((s) => h("option", { value: s, textContent: s })));
  sel.value = names.includes(state.site) ? state.site : "";
  state.site = sel.value;
}

function renderLog() {
  const q = state.q.trim().toLowerCase();
  const rows = logRange()
    .filter((l) => (!state.site || l.site === state.site) && (!q || l.reason.toLowerCase().includes(q)))
    .sort((a, b) => b.start - a.start);

  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  state.page = Math.min(state.page, pages - 1);
  const from = state.page * PAGE_SIZE;
  const slice = rows.slice(from, from + PAGE_SIZE);

  $("loghead").textContent = `Log (${rows.length})`;
  const body = $("logrows");
  if (!slice.length) body.replaceChildren(h("tr", {}, h("td", { colSpan: 5, className: "empty", textContent: "No visits match." })));
  else body.replaceChildren(...slice.map((l) => h("tr", {},
    h("td", { textContent: new Date(l.start).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }), style: "white-space:nowrap" }),
    h("td", { textContent: l.site }),
    h("td", { className: "reason", textContent: l.reason, title: l.reason }),
    h("td", { className: "num", textContent: `${l.estMin}m${l.added ? ` (+${l.added})` : ""} → ${entrySecs(l) === null ? "–" : fmtSecs(entrySecs(l))}`,
      title: entrySecs(l) === null ? "Logged before active-time tracking, so no reliable duration" : "" }),
    h("td", {}, rateSelect(l)))));

  $("pageinfo").textContent = rows.length ? `${from + 1}–${from + slice.length} of ${rows.length}` : "";
  $("prev").disabled = state.page === 0;
  $("next").disabled = state.page >= pages - 1;
}

// ---------- blocked sites ----------
const btn = (label, onclick) => h("button", { className: "btn", textContent: label, onclick });

function renderBlocked() {
  const { blocked, pendingUnblock } = DATA;
  const box = $("blockedlist");
  if (!blocked.length) return box.replaceChildren(h("div", { className: "empty", textContent: "No sites blocked." }));
  box.replaceChildren(...blocked.map((site) => {
    const at = pendingUnblock[site];
    const row = h("div", { className: "brow" }, h("span", { className: "bsite", textContent: site }));
    if (at) {
      row.append(
        h("span", { className: "note", textContent: `unblocks in ${fmtSecs(Math.max(0, at - Date.now()) / 1000)}` }),
        btn("Cancel unblock", async () => {
          const { pendingUnblock: p = {} } = await chrome.storage.local.get("pendingUnblock");
          delete p[site];
          await chrome.storage.local.set({ pendingUnblock: p });
        }));
    } else {
      row.append(btn("Unblock…", async () => {
        const hrs = UNBLOCK_DELAY_MS / 3600000;
        if (!confirm(`${site} stays blocked for ${hrs} more hours, then it's unblocked. You can cancel any time before that. Continue?`)) return;
        const { pendingUnblock: p = {} } = await chrome.storage.local.get("pendingUnblock");
        p[site] = Date.now() + UNBLOCK_DELAY_MS;
        await chrome.storage.local.set({ pendingUnblock: p });
      }));
    }
    return row;
  }));
}

async function addBlock() {
  const site = normalizeSite($("blockin").value);
  if (!site) { alert("Enter a site like reddit.com"); return; }
  const { blocked = [], pendingUnblock = {} } = await chrome.storage.local.get(["blocked", "pendingUnblock"]);
  if (!blocked.includes(site)) blocked.push(site);
  delete pendingUnblock[site];
  await chrome.storage.local.set({ blocked, pendingUnblock });
  $("blockin").value = "";
}

function renderAll() { renderBlocked(); renderSummary(); renderRatings(); renderSiteBars(); renderByDay(); renderSites(); syncSiteFilter(); renderLog(); }

// ---------- data + wiring ----------
// A session left behind (tab closed) is normally logged on the next visit to that
// site. Log it here too, so it shows up and can be rated.
async function logLapsed() {
  const { sessions = {}, log = [] } = await chrome.storage.local.get(["sessions", "log"]);
  const stale = Object.entries(sessions).filter(([, s]) => Date.now() - s.last > 30 * 60000);
  if (!stale.length) return;
  for (const [site, s] of stale) {
    log.push({ site, reason: s.reason, estMin: s.estMin, added: s.added || 0, start: s.start, end: s.last,
               active: Math.round((s.used || 0) / 1000), outcome: "unrecorded", rating: null });
    delete sessions[site];
  }
  await chrome.storage.local.set({ sessions, log });
}

async function load() {
  const { log = [], time = {}, sites = DEFAULT_SITES, settings = {}, blocked = [], pendingUnblock = {}, skip = [] } =
    await chrome.storage.local.get(["log", "time", "sites", "settings", "blocked", "pendingUnblock", "skip"]);
  DATA = { log, time, sites, blocked, pendingUnblock, settings };
  if (!sitesLoaded) {
    $("sites").value = sites.join("\n");
    $("delay").value = Number.isFinite(settings.delaySec) ? settings.delaySec : 15;
    $("aim").value = settings.aim || "";
    $("trackall").checked = settings.askEverywhere === true;
    $("skip").value = skip.join("\n");
    sitesLoaded = true;
  }
  renderAll();
}

document.querySelectorAll("#range button").forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll("#range button").forEach((x) => x.classList.toggle("on", x === b));
    $("daypick").value = ""; $("daypick").classList.remove("on");
    state.range = b.dataset.r; state.day = ""; state.page = 0;
    renderAll();
  };
});
$("daypick").max = dayKeyOf(new Date());
$("daypick").onchange = (e) => {
  if (!e.target.value) return;
  document.querySelectorAll("#range button").forEach((x) => x.classList.remove("on"));
  e.target.classList.add("on");
  state.range = "day"; state.day = e.target.value; state.page = 0;
  renderAll();
};
$("saveskip").onclick = async () => {
  const skip = [...new Set($("skip").value.split("\n").map(normalizeSite).filter(Boolean))];
  await chrome.storage.local.set({ skip });
  $("skip").value = skip.join("\n");
  alert("Saved. Applies to pages loaded after this.");
};
$("trackall").onchange = async (e) => {
  const { settings = {} } = await chrome.storage.local.get("settings");
  await chrome.storage.local.set({ settings: { ...settings, askEverywhere: e.target.checked } });
};
$("fq").oninput = (e) => { state.q = e.target.value; state.page = 0; renderLog(); };
$("fsite").onchange = (e) => { state.site = e.target.value; state.page = 0; renderLog(); };
$("prev").onclick = () => { state.page--; renderLog(); };
$("next").onclick = () => { state.page++; renderLog(); };

$("save").onclick = async () => {
  const sites = $("sites").value.split("\n").map((s) => s.trim().toLowerCase().replace(/^www\./, "")).filter(Boolean);
  await chrome.storage.local.set({ sites });
  alert("Saved. Reload open tabs to apply.");
};
$("blockadd").onclick = addBlock;
$("blockin").onkeydown = (e) => { if (e.key === "Enter") addBlock(); };
// picture for the block page: resized in the page, kept in chrome.storage.local only
function resizeToDataUrl(file, maxSide = 1920) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, maxSide / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("not an image")); };
    img.src = url;
  });
}
function showAimPreview(dataUrl) {
  $("aimpreview").hidden = !dataUrl;
  if (dataUrl) $("aimpreview").src = dataUrl;
}
$("aimfile").onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const aimImage = await resizeToDataUrl(f);
    await chrome.storage.local.set({ aimImage });
    showAimPreview(aimImage);
  } catch (_) { alert("Couldn't read that file as an image."); }
  e.target.value = "";
};
$("aimclear").onclick = async () => { await chrome.storage.local.remove("aimImage"); showAimPreview(null); };
chrome.storage.local.get("aimImage").then(({ aimImage }) => showAimPreview(aimImage));

$("saveaim").onclick = async () => {
  const { settings = {} } = await chrome.storage.local.get("settings");
  await chrome.storage.local.set({ settings: { ...settings, aim: $("aim").value.trim() } });
  alert("Saved.");
};
$("savedelay").onclick = async () => {
  const n = Math.max(0, Math.min(120, Math.floor(Number($("delay").value) || 0)));
  const { settings = {} } = await chrome.storage.local.get("settings");
  await chrome.storage.local.set({ settings: { ...settings, delaySec: n } });
  $("delay").value = n;
  alert("Saved. Applies the next time the prompt appears.");
};
$("export").onclick = async () => {
  const { log = [] } = await chrome.storage.local.get("log");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(log, null, 2)], { type: "application/json" }));
  a.download = "why-am-i-here-log.json"; a.click();
};
$("clear").onclick = async () => {
  if (confirm("Delete the whole log?")) { await chrome.storage.local.set({ log: [] }); load(); }
};

chrome.storage.onChanged.addListener((c, area) => { if (area === "local" && (c.log || c.time || c.blocked || c.pendingUnblock)) load(); });
logLapsed().then(load);
