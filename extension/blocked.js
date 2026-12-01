(async () => {
  const $ = (id) => document.getElementById(id);
  const site = normalizeSite(new URLSearchParams(location.search).get("site")) || "this site";
  $("site").textContent = site;
  document.title = "Blocked: " + site;

  const { settings = {}, blockCount = {}, log = [], time = {}, pendingUnblock = {}, aimImage = "" } =
    await chrome.storage.local.get(["settings", "blockCount", "log", "time", "pendingUnblock", "aimImage"]);
  if (aimImage) {
    $("bg").style.backgroundImage = `url("${aimImage}")`;
    document.body.classList.add("has-pic");
  }

  const aim = (settings.aim || "").trim();
  if (aim) { $("aim").textContent = aim; $("aimbox").hidden = false; } else $("nogoal").hidden = false;

  blockCount[site] = (blockCount[site] || 0) + 1;
  chrome.storage.local.set({ blockCount });

  const fact = (label, value) => {
    const d = document.createElement("div");
    d.append(label + " ");
    const b = document.createElement("b"); b.textContent = value; d.append(b);
    $("facts").append(d);
  };
  fact("Times you've tried to open it:", blockCount[site]);
  const st = siteStats(site, log, time);
  if (st.all.secs) fact("Time it took from you before:", `${fmtSecs(st.all.secs)} over ${st.all.visits} ${st.all.visits === 1 ? "open" : "opens"}`);

  const at = pendingUnblock[site];
  if (at) $("pending").textContent = `Unblock requested. It takes effect in ${fmtSecs((at - Date.now()) / 1000)}. You can cancel it on the history page.`;

  $("leave").onclick = () => chrome.runtime.sendMessage({ type: "leave" });
})();
