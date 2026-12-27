const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

const $ = (id) => document.getElementById(id);

let appState = { watches: [], settings: {}, history: [] };
let detectedPage = null;
let selectedDate = todayIso();
let calMonth = { year: new Date().getFullYear(), month: new Date().getMonth() };
let selectedTheaters = [];
let suggestedTheaters = [];

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function formatDate(iso) {
  try {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString("en-IN", {
      weekday: "short", day: "numeric", month: "short", year: "numeric",
    });
  } catch {
    return iso;
  }
}

function timeAgo(iso) {
  if (!iso) return "Not checked yet";
  const sec = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (sec < 45) return "Checked just now";
  const min = Math.round(sec / 60);
  if (min < 60) return `Checked ${min}m ago`;
  const hr = Math.round(min / 60);
  return `Checked ${hr}h ago`;
}

function buildDateUrl(baseUrl, dateIso) {
  const ymd = dateIso.replaceAll("-", "");
  try {
    const u = new URL(baseUrl);
    if (/\/buytickets\/[^/]+\/\d{8}/i.test(u.pathname)) {
      u.pathname = u.pathname.replace(/(\/buytickets\/[^/]+\/)\d{8}/i, `$1${ymd}`);
      return u.toString();
    }
    if (/\/buytickets\/[^/]+\/?$/i.test(u.pathname)) {
      u.pathname = `${u.pathname.replace(/\/$/, "")}/${ymd}`;
      return u.toString();
    }
    return baseUrl;
  } catch {
    return baseUrl;
  }
}

function rpc(msg) {
  return new Promise((resolve) => chrome.runtime.sendMessage(msg, resolve));
}

function switchTab(name) {
  document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${name}`));
}

function showMsg(el, text, ok = true) {
  el.textContent = text;
  el.className = `msg ${ok ? "ok" : "err"}`;
  el.classList.remove("hidden");
}

function hideMsg(el) {
  el.classList.add("hidden");
}

// ---------------------------------------------------------------- Calendar
function renderCalendar() {
  const mount = $("calendarMount");
  const today = todayIso();
  const { year, month } = calMonth;
  const todayY = Number(today.slice(0, 4));
  const todayM = Number(today.slice(5, 7)) - 1;
  const canPrev = year > todayY || (year === todayY && month > todayM);

  const firstDow = new Date(Date.UTC(year, month, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

  mount.innerHTML = "";
  const head = document.createElement("div");
  head.className = "cal-head";

  const prevBtn = document.createElement("button");
  prevBtn.type = "button";
  prevBtn.className = "btn sm";
  prevBtn.textContent = "‹";
  prevBtn.disabled = !canPrev;
  prevBtn.onclick = () => {
    const d = new Date(Date.UTC(year, month - 1, 1));
    calMonth = { year: d.getUTCFullYear(), month: d.getUTCMonth() };
    renderCalendar();
  };

  const label = document.createElement("span");
  label.textContent = `${MONTH_NAMES[month]} ${year}`;

  const nextBtn = document.createElement("button");
  nextBtn.type = "button";
  nextBtn.className = "btn sm";
  nextBtn.textContent = "›";
  nextBtn.onclick = () => {
    const d = new Date(Date.UTC(year, month + 1, 1));
    calMonth = { year: d.getUTCFullYear(), month: d.getUTCMonth() };
    renderCalendar();
  };

  head.append(prevBtn, label, nextBtn);
  mount.append(head);

  const grid = document.createElement("div");
  grid.className = "cal-grid";
  for (const dow of WEEKDAYS) {
    const el = document.createElement("div");
    el.className = "cal-dow";
    el.textContent = dow;
    grid.append(el);
  }
  for (let i = 0; i < firstDow; i++) {
    grid.append(document.createElement("div"));
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const iso = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cal-day";
    btn.textContent = String(day);
    if (iso < today) btn.disabled = true;
    if (iso === today) btn.classList.add("today");
    if (iso === selectedDate) btn.classList.add("selected");
    btn.onclick = () => {
      selectedDate = iso;
      renderCalendar();
    };
    grid.append(btn);
  }
  mount.append(grid);
  $("selectedDateText").textContent = `Selected: ${formatDate(selectedDate)}`;
}

// ---------------------------------------------------------------- Theaters chips
function renderTheaterChips() {
  const box = $("theaterChips");
  box.innerHTML = "";
  const allNames = [...new Set([...suggestedTheaters, ...selectedTheaters])];
  for (const name of allNames) {
    const isSelected = selectedTheaters.some((x) => x.toLowerCase() === name.toLowerCase());
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `chip${isSelected ? " selected" : ""}`;
    btn.textContent = isSelected ? `${name} ✓` : name;
    btn.onclick = () => {
      if (isSelected) {
        selectedTheaters = selectedTheaters.filter((x) => x.toLowerCase() !== name.toLowerCase());
      } else {
        selectedTheaters = [...selectedTheaters, name];
      }
      renderTheaterChips();
    };
    box.append(btn);
  }
}

function addTypedTheater() {
  const input = $("fTheaterInput");
  const name = input.value.trim();
  if (!name) return;
  if (!selectedTheaters.some((x) => x.toLowerCase() === name.toLowerCase())) {
    selectedTheaters.push(name);
  }
  input.value = "";
  renderTheaterChips();
}

let lastLoadedUrl = "";
let urlLoadTimer = null;

function titleCase(slug) {
  return decodeURIComponent(slug || "")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

function quickParseBmsUrl(raw) {
  try {
    const u = new URL(raw.trim());
    if (!u.hostname.endsWith("bookmyshow.com")) return null;
    const parts = u.pathname.split("/").filter(Boolean);
    const moviesIdx = parts.indexOf("movies");
    if (moviesIdx < 0) return null;
    const citySlug = parts[moviesIdx + 1] || "";
    const movieSlug = parts[moviesIdx + 2] || "";
    const btIdx = parts.indexOf("buytickets");
    let eventCode = "";
    let urlDate = null;
    if (btIdx >= 0) {
      eventCode = parts[btIdx + 1] || "";
      const maybeDate = parts[btIdx + 2] || "";
      if (/^\d{8}$/.test(maybeDate)) {
        urlDate = `${maybeDate.slice(0, 4)}-${maybeDate.slice(4, 6)}-${maybeDate.slice(6, 8)}`;
      }
    } else {
      const maybeCode = parts[moviesIdx + 3] || parts[parts.length - 1] || "";
      if (/^ET\d+$/i.test(maybeCode)) eventCode = maybeCode;
    }
    const baseUrl =
      citySlug && movieSlug && eventCode
        ? `https://in.bookmyshow.com/movies/${citySlug}/${movieSlug}/buytickets/${eventCode}`
        : raw.trim();
    return {
      movie: titleCase(movieSlug),
      city: titleCase(citySlug),
      eventCode,
      urlDate,
      baseUrl,
    };
  } catch {
    return null;
  }
}

async function autoLoadFromUrl(rawUrl, force = false) {
  const info = quickParseBmsUrl(rawUrl);
  if (!info) return;

  // Instant 0ms fill of Movie, City, Date, and any cached theaters for this city
  if (info.movie) $("fMovie").value = info.movie;
  if (info.city) {
    $("fCity").value = info.city;
    const cached = (appState.cityTheaters || {})[info.city.toLowerCase().trim()] || [];
    if (cached.length) {
      suggestedTheaters = [...new Set([...suggestedTheaters, ...cached])];
      renderTheaterChips();
    }
  }
  if (info.urlDate && info.urlDate >= todayIso()) {
    selectedDate = info.urlDate;
    calMonth = { year: Number(selectedDate.slice(0, 4)), month: Number(selectedDate.slice(5, 7)) - 1 };
    renderCalendar();
  }

  if (!force && lastLoadedUrl === info.baseUrl) return;
  lastLoadedUrl = info.baseUrl;

  const statusEl = $("urlLoadStatus");
  const loadBtn = $("loadUrlBtn");
  statusEl.textContent = "🔄 Auto-loading movie & theaters from BookMyShow…";
  statusEl.classList.remove("hidden");
  loadBtn.disabled = true;
  loadBtn.textContent = "…";

  try {
    const res = await rpc({ type: "INSPECT_URL", url: info.baseUrl });
    if (res?.ok) {
      if (res.movie) $("fMovie").value = res.movie;
      if (res.city) $("fCity").value = res.city;
      if (res.baseUrl) $("fUrl").value = res.baseUrl;
      const names = res.allTheaterNames?.length ? res.allTheaterNames : (res.theaters || []).map((t) => t.name);
      if (names.length) {
        suggestedTheaters = [...new Set([...names, ...suggestedTheaters])];
        renderTheaterChips();
        statusEl.textContent = `✓ Loaded ${res.movie || info.movie} · ${names.length} theater${names.length === 1 ? "" : "s"} found — click to select below.`;
      } else {
        statusEl.textContent = `✓ Loaded ${res.movie || info.movie} (${res.city || info.city}). No theaters listed right now — choose 'Any theater' or type one.`;
      }
    } else if (res?.blocked) {
      statusEl.textContent = "⚠️ BookMyShow asked for verification — open the URL once in a tab, then click Load.";
    } else {
      statusEl.textContent = `✓ Filled ${info.movie} (${info.city}). Click Load to fetch theaters.`;
    }
  } catch {
    statusEl.textContent = `✓ Filled ${info.movie} (${info.city}).`;
  } finally {
    loadBtn.disabled = false;
    loadBtn.textContent = "Load";
  }
}

// ---------------------------------------------------------------- Detect current BookMyShow tab
async function detectCurrentTab() {
  try {
    const tabs = await chrome.tabs.query({ currentWindow: true });
    // Prefer active tab if it's BookMyShow, otherwise find any open BookMyShow movie tab
    const tab =
      tabs.find((t) => t.active && t.url?.startsWith("https://in.bookmyshow.com/")) ||
      tabs.find((t) => t.url?.startsWith("https://in.bookmyshow.com/movies/"));
    if (!tab?.id || !tab.url) {
      detectedPage = null;
      $("detectedBanner").classList.add("hidden");
      return null;
    }
    let res = null;
    try {
      res = await chrome.tabs.sendMessage(tab.id, { type: "PARSE_BMS" });
    } catch {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
      res = await chrome.tabs.sendMessage(tab.id, { type: "PARSE_BMS" });
    }
    const fallbackInfo = quickParseBmsUrl(tab.url);
    const merged = res?.ok
      ? {
          ...res,
          movie: res.movie || fallbackInfo?.movie || "",
          city: res.city || fallbackInfo?.city || "",
          baseUrl: res.baseUrl || fallbackInfo?.baseUrl || tab.url,
        }
      : fallbackInfo
        ? { ok: true, ...fallbackInfo, theaters: [] }
        : null;

    if (merged && (merged.movie || merged.baseUrl)) {
      detectedPage = merged;
      $("detectedTitle").textContent = merged.movie || "BookMyShow Movie";
      const parts = [
        merged.city,
        merged.urlDate ? formatDate(merged.urlDate) : null,
        merged.theaters?.length ? `${merged.theaters.length} theaters visible` : null,
      ].filter(Boolean);
      $("detectedMeta").textContent = parts.join(" · ");
      $("detectedBanner").classList.remove("hidden");
      return merged;
    }
  } catch (e) {
    console.warn("Tab detect skipped:", e);
  }
  detectedPage = null;
  $("detectedBanner").classList.add("hidden");
  return null;
}

function applyDetectedToForm(page) {
  if (!page) return;
  if (page.movie) $("fMovie").value = page.movie;
  if (page.city) $("fCity").value = page.city;
  if (page.baseUrl) $("fUrl").value = page.baseUrl;
  if (page.urlDate && page.urlDate >= todayIso()) {
    selectedDate = page.urlDate;
    calMonth = { year: Number(selectedDate.slice(0, 4)), month: Number(selectedDate.slice(5, 7)) - 1 };
    renderCalendar();
  }
  if (page.theaters?.length) {
    suggestedTheaters = page.theaters.map((t) => t.name);
    lastLoadedUrl = page.baseUrl || "";
    renderTheaterChips();
    const statusEl = $("urlLoadStatus");
    statusEl.textContent = `✓ Loaded ${page.movie} · ${page.theaters.length} theaters found — click to select below.`;
    statusEl.classList.remove("hidden");
  } else if (page.baseUrl) {
    // If tab was on the movie info page (/ET...) with no theaters yet, auto-load theaters from buytickets!
    autoLoadFromUrl(page.baseUrl);
  }
}

// ---------------------------------------------------------------- Render watches & history
function renderWatches() {
  const list = $("watchesList");
  const watches = appState.watches || [];
  $("watchCountBadge").textContent = String(watches.length);

  const openCount = watches.filter((w) => w.isActive && w.status === "open").length;
  const activeCount = watches.filter((w) => w.isActive).length;
  const dot = $("liveDot");
  if (openCount > 0) {
    dot.textContent = `${openCount} OPEN`;
    dot.className = "live-pill open";
  } else if (activeCount > 0) {
    dot.textContent = `${activeCount} Watching`;
    dot.className = "live-pill watching";
  } else {
    dot.textContent = "Idle";
    dot.className = "live-pill idle";
  }

  $("emptyWatches").classList.toggle("hidden", watches.length > 0);
  list.innerHTML = "";

  for (const w of watches) {
    const card = document.createElement("article");
    const isOpen = w.status === "open" && (w.snapshot?.length || 0) > 0;
    card.className = `watch-card${isOpen ? " is-open" : ""}`;

    const totalShows = (w.snapshot || []).reduce((n, t) => n + (t.shows?.length || 0), 0);
    const statusText = isOpen
      ? `OPEN · ${totalShows} show${totalShows === 1 ? "" : "s"}`
      : w.status === "blocked"
        ? "Verify tab"
        : w.isActive
          ? "Watching"
          : "Paused";
    const statusClass = isOpen ? "open" : w.status === "blocked" ? "blocked" : w.isActive ? "waiting" : "paused";

    const head = document.createElement("div");
    head.className = "watch-head";
    const title = document.createElement("h3");
    title.className = "watch-title";
    title.textContent = w.movie || "Movie";
    const pill = document.createElement("span");
    pill.className = `status-tag ${statusClass}`;
    pill.textContent = statusText;
    head.append(title, pill);

    const meta = document.createElement("div");
    meta.className = "watch-meta";
    const theaterDesc = w.theaterMode === "any" ? "Any theater" : (w.theaters || []).join(", ");
    const repeatDesc = (w.repeatCount || 1) > 1 ? ` · Repeat ${w.repeatCount}× every ${w.repeatIntervalMin}m` : "";
    meta.innerHTML = `
      <div><strong>${escapeHtml(formatDate(w.date))}</strong>${w.city ? ` · ${escapeHtml(w.city)}` : ""}</div>
      <div>${escapeHtml(theaterDesc)}</div>
      <div>Every ${w.intervalMin} min${repeatDesc} · ${escapeHtml(timeAgo(w.lastCheckedAt))}</div>
    `;

    card.append(head, meta);

    if (w.lastError) {
      const err = document.createElement("p");
      err.className = "msg err";
      err.textContent = w.lastError;
      card.append(err);
    }

    if (isOpen) {
      const showsBox = document.createElement("div");
      showsBox.className = "shows-box";
      for (const t of w.snapshot) {
        const block = document.createElement("div");
        const tName = document.createElement("div");
        tName.className = "theater-name";
        tName.textContent = t.name;
        const pills = document.createElement("div");
        pills.className = "show-pills";
        for (const s of t.shows) {
          const sp = document.createElement("span");
          sp.className = `show-pill${s.status === "fast_filling" ? " fast" : ""}`;
          sp.textContent = `${s.displayTime}${s.format && s.format !== "2D" ? ` · ${s.format}` : ""}`;
          pills.append(sp);
        }
        block.append(tName, pills);
        showsBox.append(block);
      }
      card.append(showsBox);
    }

    const actions = document.createElement("div");
    actions.className = "actions-row";

    const bookBtn = document.createElement("button");
    bookBtn.type = "button";
    bookBtn.className = `btn sm ${isOpen ? "book" : ""}`;
    bookBtn.textContent = "🎟️ Book Now";
    bookBtn.onclick = () => chrome.tabs.create({ url: buildDateUrl(w.baseUrl, w.date), active: true });

    const checkBtn = document.createElement("button");
    checkBtn.type = "button";
    checkBtn.className = "btn sm";
    checkBtn.textContent = "Check now";
    checkBtn.onclick = async () => {
      checkBtn.disabled = true;
      checkBtn.textContent = "Checking…";
      await rpc({ type: "CHECK_NOW", id: w.id });
      await refreshState();
    };

    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "btn sm";
    toggleBtn.textContent = w.isActive ? "Pause" : "Resume";
    toggleBtn.onclick = async () => {
      toggleBtn.disabled = true;
      await rpc({ type: "TOGGLE_WATCH", id: w.id });
      await refreshState();
    };

    const testBtn = document.createElement("button");
    testBtn.type = "button";
    testBtn.className = "btn sm";
    testBtn.textContent = "Test";
    testBtn.onclick = async () => {
      testBtn.disabled = true;
      testBtn.textContent = "Sent!";
      await rpc({ type: "TEST_NOTIFICATION", id: w.id, includeOptional: false });
      setTimeout(() => {
        testBtn.disabled = false;
        testBtn.textContent = "Test";
      }, 1500);
    };

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn sm danger";
    delBtn.textContent = "Delete";
    delBtn.onclick = async () => {
      delBtn.disabled = true;
      await rpc({ type: "DELETE_WATCH", id: w.id });
      await refreshState();
    };

    actions.append(bookBtn, checkBtn, toggleBtn, testBtn, delBtn);
    card.append(actions);
    list.append(card);
  }

  // History
  const hist = appState.history || [];
  $("historyBox").classList.toggle("hidden", hist.length === 0);
  const hList = $("historyList");
  hList.innerHTML = "";
  for (const h of hist.slice(0, 12)) {
    const li = document.createElement("li");
    li.className = "history-item";
    li.innerHTML = `<strong>${escapeHtml(h.title)}</strong><div>${escapeHtml((h.message || "").split("\n")[0])}</div><span class="time">${escapeHtml(new Date(h.at).toLocaleString("en-IN"))}</span>`;
    hList.append(li);
  }
}

function renderSettings() {
  const s = appState.settings || {};
  $("sPcNotif").checked = s.pcNotifications !== false;
  $("sSound").checked = s.soundEnabled !== false;
  $("sKeepChecking").checked = s.keepCheckingAfterOpen !== false;
  $("sSyncPush").checked = Boolean(s.syncPush);
  $("sSyncEmail").checked = Boolean(s.syncEmail);
  $("sSyncTelegram").checked = Boolean(s.syncTelegram);
  $("sSyncUrl").value = s.syncUrl || "https://moviestatus.netlify.app";
  $("sSyncSecret").value = s.syncSecret || "";
}

function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

async function refreshState() {
  appState = await rpc({ type: "GET_STATE" });
  renderWatches();
  renderSettings();
}

// ---------------------------------------------------------------- Event wiring
document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

$("goToAddBtn").onclick = () => {
  if (detectedPage) applyDetectedToForm(detectedPage);
  switchTab("add");
};

$("useDetectedBtn").onclick = () => {
  applyDetectedToForm(detectedPage);
  switchTab("add");
};

$("autofillBtn").onclick = async () => {
  const page = await detectCurrentTab();
  if (page) {
    applyDetectedToForm(page);
    showMsg($("formMessage"), `Loaded "${page.movie}" from your BookMyShow tab.`, true);
  } else {
    showMsg($("formMessage"), "Open a BookMyShow movie page in Chrome or paste its URL above.", false);
  }
};

$("loadUrlBtn").onclick = () => autoLoadFromUrl($("fUrl").value, true);

$("fUrl").addEventListener("input", () => {
  const val = $("fUrl").value.trim();
  const info = quickParseBmsUrl(val);
  if (!info) return;
  if (info.movie) $("fMovie").value = info.movie;
  if (info.city) $("fCity").value = info.city;
  clearTimeout(urlLoadTimer);
  urlLoadTimer = setTimeout(() => autoLoadFromUrl(val, false), 450);
});

$("fUrl").addEventListener("paste", () => {
  setTimeout(() => autoLoadFromUrl($("fUrl").value, true), 50);
});

document.querySelectorAll("input[name='theaterMode']").forEach((r) => {
  r.addEventListener("change", () => {
    const mode = document.querySelector("input[name='theaterMode']:checked")?.value;
    $("specificTheaterBox").classList.toggle("hidden", mode === "any");
  });
});

$("addTheaterBtn").onclick = addTypedTheater;
$("fTheaterInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    addTypedTheater();
  }
});

// Sync repeat count radio chips <-> number input
document.querySelectorAll("input[name='repCount']").forEach((r) => {
  r.addEventListener("change", () => {
    $("fRepeatCount").value = r.value;
    $("repeatGapWrap").classList.toggle("hidden", Number(r.value) <= 1);
  });
});
$("fRepeatCount").addEventListener("input", () => {
  const v = Math.max(1, Math.min(20, Number($("fRepeatCount").value) || 1));
  document.querySelectorAll("input[name='repCount']").forEach((r) => (r.checked = Number(r.value) === v));
  $("repeatGapWrap").classList.toggle("hidden", v <= 1);
});

document.querySelectorAll("input[name='repGap']").forEach((r) => {
  r.addEventListener("change", () => ($("fRepeatGap").value = r.value));
});
$("fRepeatGap").addEventListener("input", () => {
  const v = Math.max(1, Math.min(60, Number($("fRepeatGap").value) || 2));
  document.querySelectorAll("input[name='repGap']").forEach((r) => (r.checked = Number(r.value) === v));
});

$("watchForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  hideMsg($("formMessage"));
  addTypedTheater();

  const movie = $("fMovie").value.trim();
  const city = $("fCity").value.trim();
  const baseUrl = $("fUrl").value.trim();
  const theaterMode = document.querySelector("input[name='theaterMode']:checked")?.value || "specific";
  const intervalMin = Number(document.querySelector("input[name='interval']:checked")?.value || 5);
  const repeatCount = Math.max(1, Math.min(20, Number($("fRepeatCount").value) || 1));
  const repeatIntervalMin = Math.max(1, Math.min(60, Number($("fRepeatGap").value) || 2));
  const timeSlots = [...document.querySelectorAll("input[name='slot']:checked")].map((x) => x.value);
  const formats = [...document.querySelectorAll("input[name='fmt']:checked")].map((x) => x.value);
  const notifyOnUpdate = $("fNotifyUpdate").checked;

  if (!baseUrl.startsWith("https://in.bookmyshow.com/")) {
    return showMsg($("formMessage"), "Please enter a valid https://in.bookmyshow.com/... movie URL.", false);
  }
  if (theaterMode === "specific" && selectedTheaters.length === 0) {
    return showMsg($("formMessage"), "Select or type at least one theater, or choose 'Any theater'.", false);
  }

  const btn = $("saveWatchBtn");
  btn.disabled = true;
  btn.textContent = "Saving & running first check…";

  const res = await rpc({
    type: "ADD_WATCH",
    watch: {
      movie,
      city,
      baseUrl,
      date: selectedDate,
      theaterMode,
      theaters: selectedTheaters,
      timeSlots,
      formats,
      intervalMin,
      repeatCount,
      repeatIntervalMin,
      notifyOnUpdate,
    },
  });

  btn.disabled = false;
  btn.textContent = "Start Watching Automatically";

  if (!res?.ok) {
    return showMsg($("formMessage"), res?.error || "Could not save watch.", false);
  }

  selectedTheaters = [];
  renderTheaterChips();
  await refreshState();
  switchTab("watches");
});

$("saveSettingsBtn").onclick = async () => {
  hideMsg($("settingsMsg"));
  const res = await rpc({
    type: "SAVE_SETTINGS",
    settings: {
      pcNotifications: $("sPcNotif").checked,
      soundEnabled: $("sSound").checked,
      keepCheckingAfterOpen: $("sKeepChecking").checked,
      syncPush: $("sSyncPush").checked,
      syncEmail: $("sSyncEmail").checked,
      syncTelegram: $("sSyncTelegram").checked,
      syncUrl: $("sSyncUrl").value.trim() || "https://moviestatus.netlify.app",
      syncSecret: $("sSyncSecret").value.trim(),
    },
  });
  if (res?.ok) {
    showMsg($("settingsMsg"), "Settings saved.", true);
    await refreshState();
  } else {
    showMsg($("settingsMsg"), "Could not save settings.", false);
  }
};

$("testPcBtn").onclick = async () => {
  hideMsg($("settingsMsg"));
  await rpc({ type: "TEST_NOTIFICATION", includeOptional: true });
  showMsg($("settingsMsg"), "Sent PC notification & chime! Check the bottom-right corner of Windows.", true);
};

$("clearHistoryBtn").onclick = async (e) => {
  e.preventDefault();
  e.stopPropagation();
  await rpc({ type: "CLEAR_HISTORY" });
  await refreshState();
};

// Live-refresh watches if background worker updates storage while popup is open!
chrome.storage.onChanged.addListener(() => {
  refreshState().catch(() => {});
});

// Boot
(async () => {
  renderCalendar();
  await Promise.all([refreshState(), detectCurrentTab()]);
  if (detectedPage) applyDetectedToForm(detectedPage);
})();
