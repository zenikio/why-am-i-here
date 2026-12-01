const DEFAULT_SITES = ["youtube.com","reddit.com","x.com","twitter.com","instagram.com","facebook.com","tiktok.com","netflix.com","twitch.tv","news.ycombinator.com"];
const PAGE_SIZE = 15;
const $ = (id) => document.getElementById(id);
const state = { range: "7", page: 0, q: "", site: "", outcome: "" };
let DATA = { log: [], time: {}, sites: DEFAULT_SITES, blocked: [], pendingUnblock: {}, settings: {} };
let sitesLoaded = false;

const color = (site) => {
  let h = 0;
  for (const c of site) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 55% 52%)`;
};
const sumVals = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0);
const pct = (n, d) => (d ? Math.round((100 * n) / d) + "%" : "–");
const OUTCOME_VAR = { yes: "--yes", partly: "--partly", no: "--no", unrecorded: "--unrec" };

function h(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  Object.assign(n, props);
  kids.forEach((k) => n.append(k));
  return n;
}

// ---------- range ----------
function startMs() {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  if (state.range === "today") return d.getTime();
  if (state.range === "all") return 0;
  d.setDate(d.getDate() - (Number(state.range) - 1));
  return d.getTime();
}
const startKey = () => (startMs() ? dayKeyOf(new Date(startMs())) : "");
const logRange = () => DATA.log.filter((l) => l.start >= startMs());

function timeBySite() {
  const out = {}, from = startKey();
  for (const [day, sites] of Object.entries(DATA.time)) {
    if (day < from) continue;
    for (const [s, v] of Object.entries(sites)) out[s] = (out[s] || 0) + v;
  }
  return out;
}

// ---------- summary ----------
function renderSummary() {
  const logs = logRange();
  const rec = logs.filter((l) => l.outcome !== "unrecorded");
  const cnt = (o) => rec.filter((l) => l.outcome === o).length;
  const secs = sumVals(timeBySite());
  const timed = rec.filter((l) => entrySecs(l) !== null); // old entries have no real duration
  const over = timed.filter((l) => entrySecs(l) / 60 > l.estMin).length;
  const avg = (a) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : 0);

  const cards = [
    ["Time spent", fmtSecs(secs), "active"],
    ["Opens", logs.length, "sessions"],
    ["Did what I came for", pct(cnt("yes"), rec.length), `${cnt("yes")} of ${rec.length}`],
    ["Went over time", pct(over, timed.length), "used more than planned"],
    ["Planned / used", timed.length ? `${avg(timed.map((l) => l.estMin))} / ${avg(timed.map((l) => Math.round(entrySecs(l) / 60)))} min` : "–", "average per open"],
  ];
  $("cards").replaceChildren(...cards.map(([k, v, sub]) =>
    h("div", { className: "stat" }, h("b", { textContent: v }), h("span", { textContent: k }), h("small", { textContent: sub }))));

  const total = logs.length;
  $("outbar").replaceChildren();
  $("outlegend").replaceChildren();
  ["yes", "partly", "no", "unrecorded"].forEach((o) => {
    const n = logs.filter((l) => l.outcome === o).length;
    if (!n) return;
    const seg = h("div", { title: `${o}: ${n}` });
    seg.style.cssText = `width:${(100 * n) / total}%;background:var(${OUTCOME_VAR[o]})`;
    $("outbar").append(seg);
    const dot = h("span", { className: "dot" }); dot.style.background = `var(${OUTCOME_VAR[o]})`;
    $("outlegend").append(h("span", {}, dot, `${o} ${n}`));
  });
}

// ---------- charts ----------
function renderSiteBars() {
  const data = Object.entries(timeBySite()).sort((a, b) => b[1] - a[1]);
  const box = $("sitebars");
  if (!data.length) return box.replaceChildren(h("div", { className: "empty", textContent: "No tracked time in this range." }));
  const max = data[0][1];
  box.replaceChildren(...data.map(([site, secs]) => {
    const fill = h("div", { className: "fill" });
    fill.style.cssText = `width:${(secs / max) * 100}%;background:${color(site)}`;
    return h("div", { className: "bar-row" },
      h("span", { className: "n", textContent: site }),
      h("div", { className: "track" }, fill),
      h("span", { className: "v", textContent: fmtSecs(secs) }));
  }));
}

function renderByDay() {
  $("bydaywrap").hidden = state.range === "today";
  if (state.range === "today") return;
  const n = state.range === "7" ? 7 : 30;
  $("bydaylabel").textContent = `last ${n} days`;
  const days = [];
  for (let i = n - 1; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); days.push(d); }
  const maxTotal = Math.max(1, ...days.map((d) => sumVals(DATA.time[dayKeyOf(d)])));
  const seen = new Set();

  $("byday").replaceChildren(...days.map((d, i) => {
    const data = DATA.time[dayKeyOf(d)] || {};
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
    const rec = mine.filter((l) => l.outcome !== "unrecorded");
    const last = mine.length ? mine.reduce((a, b) => (b.start > a.start ? b : a)) : null;
    return { site, secs: tbs[site] || 0, opens: mine.length, did: pct(rec.filter((l) => l.outcome === "yes").length, rec.length), last };
  }).sort((a, b) => b.secs - a.secs || b.opens - a.opens);

  const body = $("siterows");
  if (!rows.length) return body.replaceChildren(h("tr", {}, h("td", { colSpan: 5, className: "empty", textContent: "Nothing in this range." })));
  body.replaceChildren(...rows.map((r) => {
    const dot = h("span", { className: "dot" }); dot.style.background = color(r.site);
    const tr = h("tr", { className: "click", title: "Filter the log to this site" },
      h("td", {}, dot, r.site),
      h("td", { className: "num", textContent: fmtSecs(r.secs) }),
      h("td", { className: "num", textContent: r.opens }),
      h("td", { className: "num", textContent: r.did }),
      h("td", { className: "reason", textContent: r.last ? r.last.reason : "" }));
    tr.onclick = () => { state.site = r.site; state.page = 0; $("fsite").value = r.site; renderLog(); $("loghead").scrollIntoView({ behavior: "smooth" }); };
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
    .filter((l) => (!state.site || l.site === state.site) && (!state.outcome || l.outcome === state.outcome) && (!q || l.reason.toLowerCase().includes(q)))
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
    h("td", { className: "num", textContent: `${l.estMin}m → ${entrySecs(l) === null ? "–" : fmtSecs(entrySecs(l))}`,
      title: entrySecs(l) === null ? "Logged before active-time tracking, so no reliable duration" : "" }),
    h("td", {}, h("span", { className: "pill " + l.outcome, textContent: l.outcome })))));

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

function renderAll() { renderBlocked(); renderSummary(); renderSiteBars(); renderByDay(); renderSites(); syncSiteFilter(); renderLog(); }

// ---------- data + wiring ----------
async function load() {
  const { log = [], time = {}, sites = DEFAULT_SITES, settings = {}, blocked = [], pendingUnblock = {} } =
    await chrome.storage.local.get(["log", "time", "sites", "settings", "blocked", "pendingUnblock"]);
  DATA = { log, time, sites, blocked, pendingUnblock, settings };
  if (!sitesLoaded) {
    $("sites").value = sites.join("\n");
    $("delay").value = Number.isFinite(settings.delaySec) ? settings.delaySec : 15;
    $("aim").value = settings.aim || "";
    sitesLoaded = true;
  }
  renderAll();
}

document.querySelectorAll("#range button").forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll("#range button").forEach((x) => x.classList.toggle("on", x === b));
    state.range = b.dataset.r; state.page = 0;
    renderAll();
  };
});
$("fq").oninput = (e) => { state.q = e.target.value; state.page = 0; renderLog(); };
$("fsite").onchange = (e) => { state.site = e.target.value; state.page = 0; renderLog(); };
$("fout").onchange = (e) => { state.outcome = e.target.value; state.page = 0; renderLog(); };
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
load();
