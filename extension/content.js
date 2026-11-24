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

  async function init() {
    const { sites = DEFAULT_SITES, bannerPos: bp = null } = await store.get(["sites", "bannerPos"]);
    bannerPos = bp;
    site = sites.find((s) => host === s || host.endsWith("." + s));
    if (!site) return;
    chrome.storage.onChanged.addListener((c, area) => {
      if (area === "local" && c.sessions) render();
    });
    setInterval(tick, TICK_MS);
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

  async function finish(s, outcome, endTs = Date.now()) {
    const { log = [], sessions = {} } = await store.get(["log", "sessions"]);
    log.push({ site, reason: s.reason, estMin: s.estMin, start: s.start, end: endTs, outcome });
    delete sessions[site];
    await store.set({ log, sessions });
  }

  async function tick() {
    if (document.hidden) return;
    const s = await getSession();
    if (!s) return render();
    s.last = Date.now();
    await setSession(s); // triggers render via storage listener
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
    setInterval(sample, SAMPLE_MS);
    setInterval(flush, FLUSH_MS);
    document.addEventListener("visibilitychange", () => { sample(); if (document.hidden) flush(); });
    window.addEventListener("pagehide", flush);
  }

  function sample() {
    const now = Date.now();
    const delta = Math.min(now - lastSample, SAMPLE_MS * 2);
    lastSample = now;
    if (mode === "gate") return; // not browsing yet, still answering the prompt
    if (document.hidden || !document.hasFocus()) return;
    if (now - lastInput < INPUT_WINDOW_MS || mediaPlaying()) pendingMs += delta;
  }

  async function flush() {
    if (!site || pendingMs < 1000) return;
    const secs = Math.round(pendingMs / 1000);
    pendingMs = 0;
    const { time = {} } = await store.get("time");
    const day = time[dayKey()] || (time[dayKey()] = {});
    day[site] = (day[site] || 0) + secs;
    await store.set({ time });
  }

  // ---------- rendering ----------
  function ensureUI() {
    if (host_ui && host_ui.isConnected) return;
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
    if (mode === "outcome") return; // don't clobber the check-in question
    const s = await getSession();
    ensureUI();
    if (!s) return showGate();
    const elapsedMin = (Date.now() - s.start) / 60000;
    if (elapsedMin > s.estMin) return showOvertime(s, elapsedMin);
    showBanner(s, elapsedMin);
  }

  function modal(...kids) {
    clearUI();
    const wrap = el("div", { className: "wrap" }, el("div", { className: "card" }, ...kids));
    shadow.append(wrap);
    return wrap;
  }

  function showGate() {
    if (mode === "gate") return;
    mode = "gate";
    const input = el("input", { type: "text", placeholder: "e.g. watch the React hooks talk", maxLength: 140 });
    const mins = el("select");
    [5, 10, 15, 30, 45, 60].forEach((m) => mins.append(el("option", { value: m, textContent: `${m} min` })));
    mins.value = "15";
    const err = el("div", { className: "err" });
    const reality = el("div", { className: "reality" });
    fillReality(reality);
    const go = el("button", { className: "primary", textContent: "Go" });
    const leave = el("button", { className: "ghost", textContent: "Never mind, leave" });

    const submit = async () => {
      const reason = input.value.trim();
      if (reason.length < 3) { err.textContent = "Give yourself an actual reason."; return; }
      const now = Date.now();
      mode = null;
      stopPausing();
      await setSession({ reason, estMin: Number(mins.value), start: now, last: now });
    };
    go.onclick = submit;
    input.onkeydown = (e) => { if (e.key === "Enter") submit(); };
    leave.onclick = () => chrome.runtime.sendMessage({ type: "leave" });

    modal(
      el("h1", { textContent: `What are you here to do on ${site}?` }),
      reality,
      input,
      el("div", { className: "row" }, el("span", { textContent: "Time I'll give it:" }), mins),
      err,
      el("div", { className: "row end" }, leave, go)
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
        el("span", { textContent: `${label} · ${v.visits} ${v.visits === 1 ? "open" : "opens"}` })));
    });
  }

  function showBanner(s, elapsedMin) {
    if (dragging) return;
    mode = "banner";
    stopPausing();
    clearUI();
    const left = Math.max(0, Math.ceil(s.estMin - elapsedMin));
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

  function showOvertime(s, elapsedMin) {
    mode = "overtime";
    const actual = Math.round(elapsedMin);
    const more = el("button", { className: "ghost", textContent: "10 more minutes" });
    const done = el("button", { className: "primary", textContent: "I'm done" });
    more.onclick = async () => { mode = null; s.estMin = Math.ceil(elapsedMin) + 10; await setSession(s); };
    done.onclick = () => askOutcome(s);
    modal(
      el("h1", { textContent: "Time check" }),
      el("p", { textContent: `You came here to: "${s.reason}"` }),
      el("p", { className: "dim", textContent: `You planned ${s.estMin} min. It's been ${actual}.` }),
      el("div", { className: "row end" }, more, done)
    );
    startPausing();
  }

  function askOutcome(s) {
    mode = "outcome";
    const pick = async (outcome) => {
      await finish(s, outcome);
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
    *{box-sizing:border-box;font-family:system-ui,sans-serif}
    .wrap{position:fixed;inset:0;background:rgba(10,10,14,.92);display:flex;align-items:center;justify-content:center;pointer-events:auto}
    .card{background:#1b1b22;color:#eee;border-radius:14px;padding:28px;width:min(460px,90vw);box-shadow:0 10px 40px #0008}
    h1{font-size:20px;margin:0 0 16px;font-weight:600}
    p{margin:0 0 10px;font-size:15px} .dim{color:#9a9aa8}
    input,select{width:100%;padding:10px 12px;border-radius:8px;border:1px solid #3a3a48;background:#121218;color:#eee;font-size:15px}
    select{width:auto}
    .row{display:flex;gap:10px;align-items:center;margin-top:14px;font-size:14px;color:#bbb}
    .row.end{justify-content:flex-end}
    button{cursor:pointer;border-radius:8px;padding:9px 16px;font-size:14px;border:1px solid #3a3a48}
    .primary{background:#5b7cfa;border-color:#5b7cfa;color:#fff}
    .ghost{background:transparent;color:#ddd}
    .reality{display:flex;gap:8px;margin:0 0 16px;color:#9a9aa8;font-size:13px}
    .rc{flex:1;background:#121218;border-radius:8px;padding:8px 10px}
    .rc b{display:block;font-size:18px;color:#eee;font-weight:600}
    .err{color:#ff7b7b;font-size:13px;margin-top:8px;min-height:1em}
    .banner{position:fixed;bottom:14px;left:14px;cursor:grab;user-select:none;max-width:min(420px,80vw);display:flex;gap:8px;align-items:center;
      background:#1b1b22ee;color:#eee;padding:7px 10px;border-radius:999px;font-size:13px;pointer-events:auto;
      box-shadow:0 2px 12px #0006;border:1px solid #33333f}
    .lbl{color:#9a9aa8} .why{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .left{color:#9a9aa8;white-space:nowrap}
    .mini{padding:3px 10px;font-size:12px;background:#2a2a35;color:#eee;border-radius:999px}
  `;

  init();
})();
