// Shared by the content script and the history page (loaded before either).
function dayKeyOf(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function fmtSecs(secs) {
  const m = Math.round(secs / 60);
  if (secs > 0 && m < 1) return "<1m";
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}

// Totals for one site: active seconds and number of opens (sessions),
// for today, the last 7 days, and all time.
function siteStats(site, log, time) {
  const now = new Date();
  const weekStart = new Date(now);
  weekStart.setDate(weekStart.getDate() - 6);
  const todayKey = dayKeyOf(now), weekKey = dayKeyOf(weekStart);
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const weekMs = new Date(weekStart).setHours(0, 0, 0, 0);
  const out = { today: { secs: 0, visits: 0 }, week: { secs: 0, visits: 0 }, all: { secs: 0, visits: 0 } };

  for (const [day, sites] of Object.entries(time)) {
    const s = sites[site];
    if (!s) continue;
    out.all.secs += s;
    if (day >= weekKey) out.week.secs += s;
    if (day === todayKey) out.today.secs += s;
  }
  for (const l of log) {
    if (l.site !== site) continue;
    out.all.visits++;
    if (l.start >= weekMs) out.week.visits++;
    if (l.start >= midnight) out.today.visits++;
  }
  return out;
}

// Active seconds for a logged visit, or null for entries logged before active
// tracking existed (their wall-clock duration would be misleading, so we don't guess).
function entrySecs(l) {
  return l.active != null ? l.active : null;
}

// Registrable-ish domain used to group a site's subdomains into one session:
// docs.google.com -> google.com, foo.co.uk -> foo.co.uk. Good enough without a public-suffix list.
function baseDomain(host) {
  const p = String(host).split(".");
  if (p.length <= 2) return host;
  const second = new Set(["co", "com", "org", "net", "gov", "edu", "ac", "or", "ne", "go"]);
  const n = p[p.length - 1].length === 2 && second.has(p[p.length - 2]) ? 3 : 2;
  return p.slice(-n).join(".");
}

// Addresses we never prompt on: local dev servers, intranet and raw IPs.
function isLocalHost(host) {
  return host === "localhost" || host.includes(":") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
    /\.(local|localhost|internal|lan)$/.test(host);
}

// Unblocking a site takes this long. Fixed on purpose: a setting you can lower is a loophole.
const UNBLOCK_DELAY_MS = 24 * 60 * 60 * 1000;

// "https://www.YouTube.com/watch?v=1" -> "youtube.com"; "" if it isn't a domain.
function normalizeSite(input) {
  const s = String(input || "").trim().toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/^www\./, "").split(/[/?#:]/)[0];
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s) ? s : "";
}

// How the user felt about a session's time. Logs without a rating are "unrated".
const RATINGS = [["productive", "Productive"], ["break", "Good break"], ["life", "Life stuff"], ["wasted", "Wasted"]];

// Split `tracked` active seconds by rating, using the rated sessions in `logs`.
// Whatever no rated session covers is "unrated".
function ratingSplit(logs, tracked) {
  const out = { productive: 0, break: 0, life: 0, wasted: 0, unrated: 0 };
  for (const l of logs) if (l.rating in out) out[l.rating] += entrySecs(l) || 0;
  out.unrated = Math.max(0, tracked - out.productive - out.break - out.life - out.wasted);
  return out;
}
