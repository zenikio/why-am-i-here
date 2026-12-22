// Small window opened right after you close a tab you were tracked on.
const q = new URLSearchParams(location.search);
const site = q.get("site"), start = Number(q.get("start"));

async function patch(fields) {
  const { log = [] } = await chrome.storage.local.get("log");
  const hit = log.find((l) => l.site === site && l.start === start);
  if (hit) Object.assign(hit, fields);
  await chrome.storage.local.set({ log });
  window.close();
}

(async () => {
  const { log = [] } = await chrome.storage.local.get("log");
  const e = log.find((l) => l.site === site && l.start === start);
  if (!e || e.rating) return window.close();
  document.getElementById("meta").textContent = `${site} · ${fmtSecs(e.active)}`;
  document.getElementById("why").textContent = `"${e.reason}"`;
  const box = document.getElementById("btns");
  for (const [v, label] of RATINGS) {
    const b = document.createElement("button");
    b.textContent = label;
    b.onclick = () => patch({ rating: v });
    box.append(b);
  }
  box.firstChild.focus();
  document.getElementById("skip").onclick = () => patch({ noAsk: true });
})();
