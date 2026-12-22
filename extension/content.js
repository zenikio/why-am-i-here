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
  let trackKey = null; // what active time is filed under: the watched entry, or the hostname
  let bannerPos = null; // {x, y} in px from top-left, once the user drags it
  let dragging = false;
  let announced = null;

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
    const { sites = DEFAULT_SITES, bannerPos: bp = null, blocked = [], settings = {}, skip = [] } =
      await store.get(["sites", "bannerPos", "blocked", "settings", "skip"]);
    const hit = blockedHit(blocked);
    if (hit) return goBlocked(hit);
    chrome.storage.onChanged.addListener((c, area) => {
      if (!alive()) return shutdown();
      if (area === "local" && c.blocked) { const h = blockedHit(c.blocked.newValue); if (h) goBlocked(h); }
    });
    bannerPos = bp;
    if (skip.some((s) => host === s || host.endsWith("." + s))) return; // "never ask" list
    const watched = sites.find((s) => host === s || host.endsWith("." + s));
    const askAll = settings.askEverywhere === true; // default: off, only the sites you chose
    if (watched) site = watched;
    else if (askAll) {
      // Leave local dev servers alone, and sign-in / payment pop-ups (opened by another
      // window) so they can finish without a prompt in the way.
      if (isLocalHost(host) || window.opener) return;
      site = baseDomain(host);
    } else return;
    trackKey = site;
    if (window === window.top) rateLater(); // only on pages we're already active on, never on e.g. a payment page
    trackAttention();
    chrome.storage.onChanged.addListener((c, area) => {
      if (!alive()) return shutdown();
      if (area === "local" && c.sessions) render();
    });
    timers.push(setInterval(tick, TICK_MS));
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

  async function finish(s, outcome, endTs = Date.now(), rating = null) {
    const { log = [], sessions = {} } = await store.get(["log", "sessions"]);
    if (!log.some((l) => l.site === site && l.start === s.start))
      log.push({ site, reason: s.reason, estMin: s.estMin, added: s.added || 0, start: s.start, end: endTs,
                 active: Math.round((s.used || 0) / 1000), outcome, rating });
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
  const SAMPLE_MS = 1000; // one-second steps so the hover countdown ticks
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
    const delta = Math.min(now - lastSample, 5000);
    lastSample = now;
    if (mode === "gate" || mode === "overtime" || mode === "outcome") return; // answering a prompt, not browsing
    if (document.hidden || !document.hasFocus()) return;
    if (now - lastInput < INPUT_WINDOW_MS || mediaPlaying()) pendingMs += delta;
    updateBanner();
    // show the time check as soon as the budget runs out, not at the next save
    if (mode === "banner" && liveSession && (liveSession.used || 0) + pendingMs >= budgetMin(liveSession) * 60000) flush();
  }

  async function flush() {
    if (!alive()) return shutdown();
    if (!trackKey || pendingMs < 1000) return;
    const ms = pendingMs;
    const secs = Math.round(ms / 1000);
    pendingMs = 0;
    if (liveSession) liveSession.used = (liveSession.used || 0) + ms; // keep the countdown from jumping back while saving
    const { time = {} } = await store.get("time");
    const day = time[dayKey()] || (time[dayKey()] = {});
    day[trackKey] = (day[trackKey] || 0) + secs;
    await store.set({ time });
    // the same active time counts against this session's budget
    if (site) await patchSession((s) => { s.used = (s.used || 0) + ms; s.last = Date.now(); });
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
    if (announced !== site) { // tell the background which tab is on this site, so it can ask when the tab closes
      announced = site;
      try { chrome.runtime.sendMessage({ type: "tab", site }); } catch (_) {}
    }
    const usedMin = ((s.used || 0) + pendingMs) / 60000; // active time, not wall-clock
    if (usedMin >= budgetMin(s)) return showOvertime(s, usedMin);
    showBanner(s);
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
    const weekAgo = new Date().setHours(0, 0, 0, 0) - 6 * 86400000;
    const wasted = log.filter((l) => l.site === site && l.rating === "wasted" && l.start >= weekAgo)
      .reduce((a, l) => a + (entrySecs(l) || 0), 0);
    if (wasted) box.append(el("div", { className: "wasted", textContent: `You called ${fmtSecs(wasted)} of this week here wasted.` }));
  }

  // planned minutes plus whatever was added later; estMin itself stays the original plan
  const budgetMin = (s) => s.estMin + (s.added || 0);
  let widget = null;     // banner nodes, updated in place so hovering/clicking isn't interrupted
  let liveSession = null;

  function extend(minutes) {
    return patchSession((x) => {
      // count from now if the budget is already used up, so "+1" really gives one more minute
      const used = Math.ceil((x.used || 0) / 60000);
      x.added = Math.max(budgetMin(x), used) + minutes - x.estMin;
    });
  }

  function buildBanner() {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 44 44");
    const circle = (cls) => {
      const n = document.createElementNS(NS, "circle");
      Object.entries({ class: cls, cx: 22, cy: 22, r: 19 }).forEach(([k, v]) => n.setAttribute(k, v));
      svg.append(n);
      return n;
    };
    circle("track");
    const arc = circle("arc");
    const num = el("span", { className: "num" });
    const why = el("div", { className: "why" });
    const left = el("div", { className: "left" });
    const plus = (m) => el("button", { className: "mini", textContent: `+${m} min`, onclick: () => extend(m) });
    const done = el("button", { className: "mini", textContent: "Done", onclick: () => askOutcome(liveSession) });
    const panel = el("div", { className: "panel" },
      el("div", { className: "pbox" },
        el("div", { className: "lbl", textContent: "Here for" }), why, left,
        el("div", { className: "acts" }, plus(1), plus(5), done)));
    const root = el("div", { className: "banner" }, el("div", { className: "ring" }, svg, num), panel);
    return { root, arc, num, why, left };
  }

  function updateBanner() {
    if (mode !== "banner" || !widget || !liveSession) return;
    const budget = budgetMin(liveSession);
    const used = ((liveSession.used || 0) + pendingMs) / 60000;
    const remaining = Math.max(0, budget - used); // minutes
    const secs = Math.ceil(remaining * 60);
    const clock = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
    const length = 2 * Math.PI * 19;
    widget.arc.style.strokeDasharray = length;
    widget.arc.style.strokeDashoffset = length * (1 - Math.min(1, remaining / budget));
    const lastMinute = secs <= 60;
    widget.num.textContent = lastMinute ? secs : Math.ceil(remaining); // minutes at rest, seconds at the end
    widget.left.textContent = `${clock} of ${budget} min left`;
    widget.why.textContent = liveSession.reason;
    widget.root.classList.toggle("low", lastMinute);
  }

  function showBanner(s) {
    liveSession = s;
    mode = "banner";
    stopPausing();
    if (!widget || !widget.root.isConnected) {
      clearUI();
      widget = buildBanner();
      shadow.append(widget.root);
      makeDraggable(widget.root);
      placeBanner(widget.root);
    }
    updateBanner();
  }

  function placeBanner(bar) {
    if (!bannerPos) return; // default: bottom-left via CSS
    const x = Math.min(Math.max(0, bannerPos.x), window.innerWidth - 56);
    const y = Math.min(Math.max(0, bannerPos.y), window.innerHeight - 56);
    bar.style.left = x + "px";
    bar.style.top = y + "px";
    bar.style.bottom = "auto";
    // open the hover panel toward the middle of the screen so it never runs off the edge
    bar.classList.toggle("flip-x", x > window.innerWidth / 2);
    bar.classList.toggle("flip-y", y < window.innerHeight / 2);
  }

  function makeDraggable(bar) {
    bar.addEventListener("mousedown", (e) => {
      if (e.target.closest("button")) return;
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
    const done = el("button", { className: "primary", textContent: "I'm done" });
    done.onclick = () => askOutcome(s);
    const give = async (m) => { mode = null; stopPausing(); await extend(m); };
    const quick = (m) => el("button", { className: "ghost", textContent: `+${m} min`, onclick: () => give(m) });
    const own = el("input", { type: "number", className: "mins", min: 1, max: 600, step: 1, placeholder: "min" });
    const add = el("button", { className: "ghost", textContent: "Add" });
    const addOwn = () => { const m = Math.floor(Number(own.value)); if (m >= 1 && m <= 600) give(m); else own.focus(); };
    add.onclick = addOwn;
    own.onkeydown = (e) => { if (e.key === "Enter") addOwn(); };
    modal(
      el("h1", { textContent: "Time check" }),
      el("p", { textContent: `You came here to: "${s.reason}"` }),
      el("p", { className: "dim", textContent: `You planned ${s.estMin} min${s.added ? ` (+${s.added} added)` : ""} and have actually spent ${actual} here.` }),
      el("div", { className: "row" }, el("span", { textContent: "Need more?" }), quick(1), quick(5), own, add),
      el("div", { className: "row end" }, done)
    );
    startPausing();
  }

  function askOutcome(s) {
    mode = "outcome";
    const finishWith = async (outcome, rating) => {
      await flush(); // fold in time not yet saved, so the log gets the real total
      const { sessions = {} } = await store.get("sessions");
      await finish(sessions[site] || s, outcome, Date.now(), rating);
      mode = null;
      stopPausing();
      chrome.runtime.sendMessage({ type: "leave" });
    };
    // misclicked "Done": go back without logging anything
    const back = () => { mode = null; stopPausing(); render(); };

    const ask = (title, choices) => {
      const backBtn = el("button", { className: "ghost back", textContent: "← Keep going", onclick: back });
      const wrap = modal(
        el("h1", { textContent: title }),
        el("p", { className: "dim", textContent: `"${s.reason}"` }),
        el("div", { className: choices.length > 3 ? "choices two" : "choices" },
          ...choices.map(([value, label, onclick]) => el("button", { className: "ghost", textContent: label, onclick }))),
        el("div", { className: "row" }, backBtn)
      );
      wrap.onkeydown = (e) => { if (e.key === "Escape") back(); };
      backBtn.focus();
    };
    ask("How was that time?", RATINGS.map(([v, label]) => [v, label, () => finishWith("done", v)]));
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
    .row{flex-wrap:wrap} .row.end{justify-content:flex-end}
    .choices{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:14px} .choices.two{grid-template-columns:repeat(2,1fr)}
    .aim{color:var(--accent);font-size:13px;font-weight:600;margin:-6px 0 14px}
    button{cursor:pointer;border-radius:8px;padding:9px 16px;font-size:14px;border:1px solid var(--line)}
    .primary{background:var(--accent);border-color:var(--accent);color:var(--accent-fg)}
    .ghost{background:transparent;color:var(--fg)}
    .reality{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 16px;color:var(--dim);font-size:12px}
    .wasted{flex-basis:100%;color:var(--bad);font-weight:600}
    .rc{flex:1;background:var(--field);border-radius:8px;padding:8px 10px}
    .rc b{display:block;font-size:18px;color:var(--fg);font-weight:600}
    .rc span,.rc small{display:block} .rc small{margin-top:1px}
    .mins{width:90px}
    button:disabled{opacity:.45;cursor:not-allowed}
    .err{color:var(--bad);font-size:13px;margin-top:8px;min-height:1em}
    .banner{position:fixed;bottom:14px;left:14px;width:48px;height:48px;pointer-events:auto;cursor:grab;user-select:none;color:var(--fg)}
    .ring{position:relative;width:48px;height:48px;border-radius:50%;background:var(--card);box-shadow:0 2px 12px #0005}
    .ring svg{display:block;width:48px;height:48px;transform:rotate(-90deg)}
    .ring circle{fill:none;stroke-width:4}
    .track{stroke:var(--line)} .arc{stroke:var(--accent);stroke-linecap:round;transition:stroke-dashoffset 1s linear}
    .low .arc{stroke:var(--bad)}
    .num{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:600}
    .panel{display:none;position:absolute;left:100%;bottom:0;padding-left:8px}
    .banner:hover .panel,.banner:focus-within .panel{display:block}
    .flip-x .panel{left:auto;right:100%;padding-left:0;padding-right:8px}
    .flip-y .panel{bottom:auto;top:0}
    .pbox{width:250px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px 12px;box-shadow:0 4px 18px #0005;font-size:12px;cursor:default}
    .lbl,.left{color:var(--dim)}
    .left{font-variant-numeric:tabular-nums}
    .why{font-weight:600;font-size:13px;margin:2px 0;overflow-wrap:anywhere}
    .acts{display:flex;gap:6px;margin-top:8px}
    .mini{padding:4px 8px;font-size:12px;background:var(--mini);color:var(--fg);border-radius:999px;white-space:nowrap}
  `;

  // ---------- rate earlier visits ----------
  // Closing a tab skips the finish question. So the next time any page opens, ask
  // about the visits that ended without a rating: one click, or skip.
  const RATE_WINDOW_MS = 3 * 24 * 3600 * 1000;
  async function rateLater() {
    try {
      // log sessions that were left behind (tab closed), once, even across tabs
      const { sessions = {}, log = [] } = await store.get(["sessions", "log"]);
      const stale = Object.entries(sessions).filter(([, x]) => Date.now() - x.last > IDLE_MS);
      if (stale.length) {
        const fresh = await store.get(["sessions", "log"]);
        const sess = fresh.sessions || {}, lg = fresh.log || [];
        for (const [k, x] of stale) {
          if (!sess[k] || sess[k].start !== x.start) continue; // another tab got there first
          if (!lg.some((l) => l.site === k && l.start === x.start))
            lg.push({ site: k, reason: x.reason, estMin: x.estMin, added: x.added || 0, start: x.start, end: x.last,
                      active: Math.round((x.used || 0) / 1000), outcome: "unrecorded", rating: null });
          delete sess[k];
        }
        await store.set({ sessions: sess, log: lg });
      }
      const pending = () => store.get("log").then(({ log: lg = [] }) =>
        lg.filter((l) => l.outcome === "unrecorded" && !l.rating && !l.noAsk && l.active > 30 && l.end > Date.now() - RATE_WINDOW_MS)
          .sort((p, q) => q.end - p.end));
      if (!(await pending()).length) return;

      const holder = document.createElement("div");
      holder.style.cssText = "all:initial;position:fixed;right:14px;bottom:14px;z-index:2147483647;";
      const root = holder.attachShadow({ mode: "closed" });
      const css = document.createElement("style");
      css.textContent = `
        *{box-sizing:border-box;font-family:ui-monospace,"JetBrains Mono",Menlo,Consolas,monospace}
        .box{--card:#fff;--fg:#1d1f27;--dim:#6b7080;--line:#d9dce6;--accent:#4f46e5}
        @media (prefers-color-scheme:dark){.box{--card:#1b1b22;--fg:#eee;--dim:#9a9aa8;--line:#3a3a48;--accent:#8b85ff}}
        .box{width:290px;background:var(--card);color:var(--fg);border:1px solid var(--line);border-radius:12px;padding:12px 14px;box-shadow:0 6px 24px #0005;font-size:12px}
        .t{color:var(--dim)} .w{font-weight:600;font-size:13px;margin:2px 0 10px;overflow-wrap:anywhere}
        .g{display:grid;grid-template-columns:1fr 1fr;gap:6px}
        button{cursor:pointer;border-radius:8px;padding:6px 8px;font-size:12px;border:1px solid var(--line);background:transparent;color:var(--fg)}
        button:hover{border-color:var(--accent)}
        .s{margin-top:8px;display:flex;justify-content:space-between;color:var(--dim)}
        .s button{border:0;padding:2px 0;color:var(--dim);text-decoration:underline}`;
      root.append(css);
      ["keydown", "keyup", "keypress"].forEach((e) => holder.addEventListener(e, (ev) => ev.stopPropagation()));
      (document.documentElement || document).append(holder);

      const patch = async (entry, fields) => {
        const { log: lg = [] } = await store.get("log");
        const hit = lg.find((l) => l.site === entry.site && l.start === entry.start);
        if (hit) Object.assign(hit, fields);
        await store.set({ log: lg });
      };
      const next = async () => {
        if (!alive()) return holder.remove();
        const list = await pending();
        root.querySelectorAll(".box").forEach((n) => n.remove());
        if (!list.length) return holder.remove();
        const e = list[0];
        const grid = el("div", { className: "g" }, ...RATINGS.map(([v, label]) =>
          el("button", { textContent: label, onclick: async () => { await patch(e, { rating: v }); next(); } })));
        const skipOne = el("button", { textContent: "skip", onclick: async () => { await patch(e, { noAsk: true }); next(); } });
        const foot = el("div", { className: "s" }, skipOne);
        if (list.length > 1) {
          foot.append(el("button", { textContent: `skip all ${list.length}`, onclick: async () => {
            const { log: lg = [] } = await store.get("log");
            list.forEach((x) => { const h = lg.find((l) => l.site === x.site && l.start === x.start); if (h) h.noAsk = true; });
            await store.set({ log: lg }); holder.remove();
          } }));
        }
        root.append(el("div", { className: "box" },
          el("div", { className: "t", textContent: `Earlier on ${e.site} · ${fmtSecs(e.active)}${list.length > 1 ? ` · 1 of ${list.length}` : ""}` }),
          el("div", { className: "w", textContent: `"${e.reason}" — how was that time?` }),
          grid, foot));
      };
      next();
    } catch (_) {}
  }

  init();
  // "Track this website" in the popup: start on this tab straight away, no reload needed
  chrome.storage.onChanged.addListener((c, area) => {
    if (alive() && area === "local" && c.sites && !site) init();
  });
})();
