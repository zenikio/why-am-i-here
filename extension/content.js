(() => {
  const IDLE_MS = 30 * 60 * 1000; // session lapses after 30 min of no activity
  const TICK_MS = 15 * 1000;
  const DEFAULT_SITES = [
    "youtube.com", "reddit.com", "x.com", "twitter.com", "instagram.com",
    "facebook.com", "tiktok.com", "netflix.com", "twitch.tv", "news.ycombinator.com"
  ];

  const host = location.hostname.replace(/^www\./, "");
  let site = null;     // matched entry from the watched list
  let host_ui = null;  // shadow host element
  let shadow = null;
  let mode = null;     // "gate" | "banner" | "overtime" | "outcome"
  let pauser = null;
  let bannerPos = null; // {x, y} in px from top-left, once the user drags it
  let dragging = false;

  const store = chrome.storage.local;

  // After the extension is reloaded or updated, tabs that were already open keep running
  // this (now orphaned) copy, and every chrome.* call throws "Extension context invalidated".
  // Detect that, stop all timers and remove our overlay so the page is left usable.
  const timers = [];
  const alive = () => { try { return !!(chrome.runtime && chrome.runtime.id); } catch (_) { return false; } };
  function shutdown() {
    timers.forEach(clearInterval);
    timers.length = 0;
    stopPausing();
    if (host_ui) host_ui.remove();
  }

  // A blocked site wins over everything else. The browser already redirects fresh
  // navigations; this catches tabs that were open when the block was added (single-page
  // sites never trigger a new navigation) and covers the case where a rule didn't install.
  function blockedHit(list) {
    return (list || []).find((s) => host === s || host.endsWith("." + s));
  }
  function goBlocked(hit) {
    if (!alive()) return;
    location.replace(chrome.runtime.getURL("blocked.html?site=" + encodeURIComponent(hit)));
  }

  async function init() {
    const { sites = DEFAULT_SITES, bannerPos: bp = null, blocked = [] } =
      await store.get(["sites", "bannerPos", "blocked"]);
    const hit = blockedHit(blocked);
    if (hit) return goBlocked(hit);
    chrome.storage.onChanged.addListener((c, area) => {
      if (!alive()) return shutdown();
      if (area === "local" && c.blocked) { const h = blockedHit(c.blocked.newValue); if (h) goBlocked(h); }
    });
    bannerPos = bp;
    site = sites.find((s) => host === s || host.endsWith("." + s));
    if (!site) return;
    chrome.storage.onChanged.addListener((c, area) => {
      if (!alive()) return shutdown();
      if (area === "local" && c.sessions) render();
    });
    timers.push(setInterval(tick, TICK_MS));
    trackAttention();
    document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });
    render();
  }

  // ---------- state ----------
  async function getSession() {
    const { sessions = {} } = await store.get("sessions");
    let s = sessions[site];
    if (s && Date.now() - s.last > IDLE_MS) {
      await finish(s, "unrecorded", s.last);
      s = null;
    }
    return s || null;
  }

  async function setSession(s) {
    const { sessions = {} } = await store.get("sessions");
    if (s) sessions[site] = s; else delete sessions[site];
    await store.set({ sessions });
  }

  // read-modify-write on the live session, one at a time, so the heartbeat,
  // the active-time flush and the "more time" button can't overwrite each other
  let queue = Promise.resolve();
  function patchSession(fn) {
    queue = queue.then(async () => {
      const { sessions = {} } = await store.get("sessions");
      const s = sessions[site];
      if (!s) return;
      fn(s);
      await store.set({ sessions });
    }).catch(() => {});
    return queue;
  }

  async function finish(s, outcome, endTs = Date.now()) {
    const { log = [], sessions = {} } = await store.get(["log", "sessions"]);
    log.push({ site, reason: s.reason, estMin: s.estMin, start: s.start, end: endTs,
               active: Math.round((s.used || 0) / 1000), outcome });
    delete sessions[site];
    await store.set({ log, sessions });
  }

  async function tick() {
    if (!alive()) return shutdown();
    if (document.hidden) return;
    const s = await getSession();
    if (!s) return render();
    await patchSession((x) => { x.last = Date.now(); }); // triggers render via storage listener
  }

  // ---------- time tracking (active attention only) ----------
  // Counts time only while the tab is visible, the window is focused, and you're
  // interacting (or a video is playing). Background tabs add nothing.
  const INPUT_WINDOW_MS = 60 * 1000;
  const SAMPLE_MS = 5 * 1000;
  const FLUSH_MS = 30 * 1000;
  let lastInput = 0;
  let lastSample = Date.now();
  let pendingMs = 0;

  function dayKey(d = new Date()) {
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function mediaPlaying() {
    return [...document.querySelectorAll("video,audio")].some((m) => !m.paused && !m.ended && m.readyState > 2);
  }

  function trackAttention() {
    ["mousemove", "keydown", "scroll", "click", "wheel", "touchstart"].forEach((e) =>
      window.addEventListener(e, () => { lastInput = Date.now(); }, { passive: true, capture: true }));
    timers.push(setInterval(sample, SAMPLE_MS));
    timers.push(setInterval(flush, FLUSH_MS));
    document.addEventListener("visibilitychange", () => { sample(); if (document.hidden) flush(); });
    window.addEventListener("pagehide", flush);
  }

  function sample() {
    if (!alive()) return shutdown();
    const now = Date.now();
    const delta = Math.min(now - lastSample, SAMPLE_MS * 2);
    lastSample = now;
    if (mode === "gate" || mode === "overtime" || mode === "outcome") return; // answering a prompt, not browsing
    if (document.hidden || !document.hasFocus()) return;
    if (now - lastInput < INPUT_WINDOW_MS || mediaPlaying()) pendingMs += delta;
  }

  async function flush() {
    if (!alive()) return shutdown();
    if (!site || pendingMs < 1000) return;
    const ms = pendingMs;
    const secs = Math.round(ms / 1000);
    pendingMs = 0;
    const { time = {} } = await store.get("time");
    const day = time[dayKey()] || (time[dayKey()] = {});
    day[site] = (day[site] || 0) + secs;
    await store.set({ time });
    // the same active time counts against this session's budget
    await patchSession((s) => { s.used = (s.used || 0) + ms; s.last = Date.now(); });
  }

  // ---------- rendering ----------
  function loadFont() {
    if (document.getElementById("waih-font")) return;
    const url = (f) => chrome.runtime.getURL("fonts/" + f);
    const st = document.createElement("style");
    st.id = "waih-font";
    st.textContent =
      `@font-face{font-family:"WAIH Mono";font-weight:400;src:url(${url("jetbrains-mono-400.woff2")}) format("woff2")}` +
      `@font-face{font-family:"WAIH Mono";font-weight:600;src:url(${url("jetbrains-mono-600.woff2")}) format("woff2")}`;
    (document.head || document.documentElement).append(st);
  }

  function ensureUI() {
    if (host_ui && host_ui.isConnected) return;
    loadFont();
    host_ui = document.createElement("div");
    host_ui.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;";
    shadow = host_ui.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = CSS;
    shadow.append(style);
    (document.documentElement || document).append(host_ui);
    // keep site hotkeys (YouTube etc.) from firing while typing in our UI
    ["keydown", "keyup", "keypress"].forEach((e) =>
      host_ui.addEventListener(e, (ev) => ev.stopPropagation()));
  }

  function clearUI() {
    if (shadow) [...shadow.children].forEach((c) => c.tagName !== "STYLE" && c.remove());
  }

  function el(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    Object.assign(n, props);
    kids.forEach((k) => n.append(k));
    return n;
  }

  async function render() {
    if (!site) return;
    if (!alive()) return shutdown();
    if (mode === "outcome") return; // don't clobber the check-in question
    const s = await getSession();
    ensureUI();
    if (!s) return showGate();
    const usedMin = ((s.used || 0) + pendingMs) / 60000; // active time, not wall-clock
    if (usedMin > s.estMin) return showOvertime(s, usedMin);
    showBanner(s, usedMin);
  }

  function modal(...kids) {
    clearUI();
    const wrap = el("div", { className: "wrap" }, el("div", { className: "card" }, ...kids));
    shadow.append(wrap);
    return wrap;
  }

  async function showGate() {
    if (mode === "gate") return;
    mode = "gate";
    const { settings = {} } = await store.get("settings");
    if (mode !== "gate") return; // another tab started a session while we were loading
    const delaySec = Number.isFinite(settings.delaySec) ? settings.delaySec : 15;

    const aim = (settings.aim || "").trim();
    const input = el("input", { type: "text", placeholder: "e.g. watch the React hooks talk", maxLength: 140 });
    const mins = el("input", { type: "number", className: "mins", min: 1, max: 600, step: 1, value: settings.lastMin || 15 });
    const err = el("div", { className: "err" });
    const reality = el("div", { className: "reality" });
    fillReality(reality);
    const go = el("button", { className: "primary", textContent: delaySec > 0 ? `Go (${delaySec})` : "Go", disabled: delaySec > 0 });
    const leave = el("button", { className: "ghost", textContent: "Never mind, leave" });
    const blockBtn = el("button", { className: "ghost", textContent: "Block this site" });
    let armed = false;
    blockBtn.onclick = async () => {
      if (!armed) { armed = true; blockBtn.textContent = "Sure? Undoing takes 24h"; return; }
      clearInterval(countdown);
      await chrome.runtime.sendMessage({ type: "block", site });
      location.reload();
    };

    // forced pause: you can type meanwhile, but can't continue until it runs out
    let remaining = delaySec;
    const countdown = setInterval(() => {
      if (!go.isConnected) return clearInterval(countdown);
      if (document.hidden) return; // only counts while you're actually looking at it
      remaining--;
      if (remaining <= 0) { clearInterval(countdown); go.disabled = false; go.textContent = "Go"; err.textContent = ""; }
      else go.textContent = `Go (${remaining})`;
    }, 1000);

    const submit = async () => {
      if (remaining > 0) { err.textContent = `Take a moment. You can continue in ${remaining}s.`; return; }
      const reason = input.value.trim();
      if (reason.length < 3) { err.textContent = "Give yourself an actual reason."; return; }
      const n = Math.floor(Number(mins.value));
      if (!(n >= 1 && n <= 600)) { err.textContent = "Enter a time between 1 and 600 minutes."; return; }
      const now = Date.now();
      clearInterval(countdown);
      mode = null;
      stopPausing();
      store.set({ settings: { ...settings, lastMin: n } });
      await setSession({ reason, estMin: n, start: now, last: now, used: 0 });
    };
    go.onclick = submit;
    input.onkeydown = mins.onkeydown = (e) => { if (e.key === "Enter") submit(); };
    leave.onclick = () => { clearInterval(countdown); chrome.runtime.sendMessage({ type: "leave" }); };

    modal(
      el("h1", { textContent: `What are you here to do on ${site}?` }),
      ...(aim ? [el("p", { className: "aim", textContent: `Your aim: ${aim}` })] : []),
      reality,
      input,
      el("div", { className: "row" }, el("span", { textContent: "Minutes I'll give it:" }), mins),
      err,
      el("div", { className: "row end" }, blockBtn, leave, go)
    );
    startPausing();
    setTimeout(() => input.focus(), 50);
  }

  // reality check: how much time and how many opens this site has already cost you
  async function fillReality(box) {
    const { log = [], time = {} } = await store.get(["log", "time"]);
    const st = siteStats(site, log, time);
    if (!st.all.visits && !st.all.secs) { box.textContent = "No history on this site yet."; return; }
    [["Today", st.today], ["7 days", st.week], ["All time", st.all]].forEach(([label, v]) => {
      box.append(el("div", { className: "rc" },
        el("b", { textContent: fmtSecs(v.secs) }),
        el("span", { textContent: label }),
        el("small", { textContent: `${v.visits} ${v.visits === 1 ? "open" : "opens"}` })));
    });
  }

  function showBanner(s, usedMin) {
    if (dragging) return;
    mode = "banner";
    stopPausing();
    clearUI();
    const left = Math.max(0, Math.ceil(s.estMin - usedMin));
    const done = el("button", { className: "mini", textContent: "Done" });
    done.onclick = () => askOutcome(s);
    const bar = el("div", { className: "banner" },
      el("span", { className: "lbl", textContent: "Here for:" }),
      el("span", { className: "why", textContent: s.reason, title: s.reason }),
      el("span", { className: "left", textContent: `${left}m left` }),
      done
    );
    placeBanner(bar);
    makeDraggable(bar);
    shadow.append(bar);
  }

  function placeBanner(bar) {
    if (!bannerPos) return; // default: bottom-left via CSS
    const x = Math.min(Math.max(0, bannerPos.x), window.innerWidth - 80);
    const y = Math.min(Math.max(0, bannerPos.y), window.innerHeight - 40);
    bar.style.left = x + "px";
    bar.style.top = y + "px";
    bar.style.bottom = "auto";
  }

  function makeDraggable(bar) {
    bar.title = "Drag to move";
    bar.addEventListener("mousedown", (e) => {
      if (e.target.tagName === "BUTTON") return;
      e.preventDefault();
      dragging = true;
      const r = bar.getBoundingClientRect();
      const dx = e.clientX - r.left, dy = e.clientY - r.top;
      const move = (ev) => {
        bannerPos = { x: ev.clientX - dx, y: ev.clientY - dy };
        placeBanner(bar);
      };
      const up = async () => {
        document.removeEventListener("mousemove", move, true);
        document.removeEventListener("mouseup", up, true);
        dragging = false;
        await store.set({ bannerPos });
      };
      document.addEventListener("mousemove", move, true);
      document.addEventListener("mouseup", up, true);
    });
  }

  function showOvertime(s, usedMin) {
    mode = "overtime";
    const actual = Math.round(usedMin);
    const more = el("button", { className: "ghost", textContent: "10 more minutes" });
    const done = el("button", { className: "primary", textContent: "I'm done" });
    more.onclick = async () => { mode = null; await patchSession((x) => { x.estMin = Math.ceil(usedMin) + 10; }); };
    done.onclick = () => askOutcome(s);
    modal(
      el("h1", { textContent: "Time check" }),
      el("p", { textContent: `You came here to: "${s.reason}"` }),
      el("p", { className: "dim", textContent: `You planned ${s.estMin} min and have actually spent ${actual} here.` }),
      el("div", { className: "row end" }, more, done)
    );
    startPausing();
  }

  function askOutcome(s) {
    mode = "outcome";
    const pick = async (outcome) => {
      await flush(); // fold in time not yet saved, so the log gets the real total
      const { sessions = {} } = await store.get("sessions");
      await finish(sessions[site] || s, outcome);
      mode = null;
      stopPausing();
      chrome.runtime.sendMessage({ type: "leave" });
    };
    const btn = (label, v) => el("button", { className: "ghost", textContent: label, onclick: () => pick(v) });
    modal(
      el("h1", { textContent: "Did you do what you came for?" }),
      el("p", { className: "dim", textContent: `"${s.reason}"` }),
      el("div", { className: "row end" }, btn("No", "no"), btn("Partly", "partly"), btn("Yes", "yes"))
    );
    startPausing();
  }

  // pause any media behind the modal
  function startPausing() {
    if (pauser) return;
    const p = () => document.querySelectorAll("video,audio").forEach((m) => { try { m.pause(); } catch (_) {} });
    p(); pauser = setInterval(p, 500);
  }
  function stopPausing() { clearInterval(pauser); pauser = null; }

  const CSS = `
    .wrap,.banner{--card:#fff;--fg:#1d1f27;--dim:#6b7080;--field:#f1f2f7;--line:#d9dce6;--accent:#4f46e5;--accent-fg:#fff;--bad:#c53030;--mini:#e8eaf2;--backdrop:rgba(235,237,244,.94)}
    @media (prefers-color-scheme:dark){
      .wrap,.banner{--card:#1b1b22;--fg:#eee;--dim:#9a9aa8;--field:#121218;--line:#3a3a48;--accent:#5b7cfa;--accent-fg:#fff;--bad:#ff7b7b;--mini:#2a2a35;--backdrop:rgba(10,10,14,.92)}
    }
    *{box-sizing:border-box;font-family:"WAIH Mono",ui-monospace,Menlo,Consolas,monospace}
    .wrap{position:fixed;inset:0;background:var(--backdrop);display:flex;align-items:center;justify-content:center;pointer-events:auto}
    .card{background:var(--card);color:var(--fg);border-radius:14px;padding:28px;width:min(460px,90vw);box-shadow:0 10px 40px #0004}
    h1{font-size:20px;margin:0 0 16px;font-weight:600}
    p{margin:0 0 10px;font-size:15px} .dim{color:var(--dim)}
    input{width:100%;padding:10px 12px;border-radius:8px;border:1px solid var(--line);background:var(--field);color:var(--fg);font-size:15px}
    .row{display:flex;gap:10px;align-items:center;margin-top:14px;font-size:14px;color:var(--dim)}
    .row.end{justify-content:flex-end;flex-wrap:wrap}
    .aim{color:var(--accent);font-size:13px;font-weight:600;margin:-6px 0 14px}
    button{cursor:pointer;border-radius:8px;padding:9px 16px;font-size:14px;border:1px solid var(--line)}
    .primary{background:var(--accent);border-color:var(--accent);color:var(--accent-fg)}
    .ghost{background:transparent;color:var(--fg)}
    .reality{display:flex;gap:8px;margin:0 0 16px;color:var(--dim);font-size:12px}
    .rc{flex:1;background:var(--field);border-radius:8px;padding:8px 10px}
    .rc b{display:block;font-size:18px;color:var(--fg);font-weight:600}
    .rc span,.rc small{display:block} .rc small{margin-top:1px}
    .mins{width:90px}
    button:disabled{opacity:.45;cursor:not-allowed}
    .err{color:var(--bad);font-size:13px;margin-top:8px;min-height:1em}
    .banner{position:fixed;bottom:14px;left:14px;cursor:grab;user-select:none;max-width:min(420px,80vw);display:flex;gap:8px;align-items:center;
      background:var(--card);color:var(--fg);padding:7px 10px;border-radius:999px;font-size:13px;pointer-events:auto;
      box-shadow:0 2px 12px #0004;border:1px solid var(--line)}
    .lbl{color:var(--dim)} .why{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .left{color:var(--dim);white-space:nowrap}
    .mini{padding:3px 10px;font-size:12px;background:var(--mini);color:var(--fg);border-radius:999px}
  `;


  init();
})();
