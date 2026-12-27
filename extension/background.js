// Background service worker (Manifest V3)
// Persists watches, runs auto-scheduled background BookMyShow checks,
// fires/updates persistent PC notifications with a "Book Now" button + alarm chime,
// and optionally syncs alerts to Email / Phone Push / Telegram via moviestatus.netlify.app.

const DEFAULT_SETTINGS = {
  pcNotifications: true,
  soundEnabled: true,
  keepCheckingAfterOpen: true,
  syncUrl: "https://moviestatus.netlify.app",
  syncSecret: "",
  syncEmail: false,
  syncPush: false,
  syncTelegram: false,
};

const ICON_PATH = "icons/icon-128.png";

// Serialize checks so at most one background tab opens at a time.
let checkQueue = Promise.resolve();

function todayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function normalizeBaseUrl(rawUrl) {
  try {
    const u = new URL(rawUrl.trim());
    const parts = u.pathname.split("/").filter(Boolean);
    const moviesIdx = parts.indexOf("movies");
    if (moviesIdx >= 0) {
      const city = parts[moviesIdx + 1];
      const slug = parts[moviesIdx + 2];
      const btIdx = parts.indexOf("buytickets");
      if (btIdx >= 0 && parts[btIdx + 1]) {
        return `https://in.bookmyshow.com/movies/${city}/${slug}/buytickets/${parts[btIdx + 1]}`;
      }
      // Movie detail page: /movies/<city>/<slug>/<ETcode>
      const maybeCode = parts[moviesIdx + 3] || parts[parts.length - 1];
      if (city && slug && /^ET\d+$/i.test(maybeCode || "")) {
        return `https://in.bookmyshow.com/movies/${city}/${slug}/buytickets/${maybeCode}`;
      }
    }
    return rawUrl.trim();
  } catch {
    return String(rawUrl || "").trim();
  }
}

function buildDateUrl(baseUrl, dateIso) {
  const normalized = normalizeBaseUrl(baseUrl);
  const ymd = dateIso.replaceAll("-", "");
  try {
    const u = new URL(normalized);
    if (/\/buytickets\/[^/]+\/\d{8}/i.test(u.pathname)) {
      u.pathname = u.pathname.replace(/(\/buytickets\/[^/]+\/)\d{8}/i, `$1${ymd}`);
      return u.toString();
    }
    if (/\/buytickets\/[^/]+\/?$/i.test(u.pathname)) {
      u.pathname = `${u.pathname.replace(/\/$/, "")}/${ymd}`;
      return u.toString();
    }
    return normalized;
  } catch {
    return normalized;
  }
}

function formatDateShort(iso) {
  try {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString("en-IN", {
      weekday: "short",
      day: "numeric",
      month: "short",
    });
  } catch {
    return iso;
  }
}

function timeSlotOf(hhmm) {
  const h = Number(hhmm.slice(0, 2));
  if (h < 12) return "morning";
  if (h < 16) return "matinee";
  if (h < 20) return "evening";
  return "night";
}

function normalize(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function coreTheaterName(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/\b(4k|2k|3d|rgb|dolby|atmos|dts|laser|imax|cinemas?|theatres?|theaters?|cineplex|multiplex|miniplex|screen)\b/g, " ")
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

function theaterMatchesFilter(theaterName, filters) {
  if (!filters || !filters.length) return true;
  const normName = normalize(theaterName);
  const coreName = coreTheaterName(theaterName);
  return filters.some((f) => {
    const nf = normalize(f);
    if (!nf) return false;
    if (normName.includes(nf) || nf.includes(normName)) return true;
    const cf = coreTheaterName(f);
    return cf.length >= 4 && coreName.length >= 4 && (coreName.includes(cf) || cf.includes(coreName));
  });
}

function filterTheaters(rawTheaters, watch) {
  const out = [];
  for (const t of rawTheaters || []) {
    if (watch.theaterMode === "specific" && !theaterMatchesFilter(t.name, watch.theaters)) {
      continue;
    }
    const shows = (t.shows || []).filter((s) => {
      if (s.status === "sold_out") return false;
      if (watch.timeSlots?.length && !watch.timeSlots.includes(timeSlotOf(s.time))) return false;
      if (watch.formats?.length) {
        const fmt = `${s.format || "2D"}`.toUpperCase();
        if (!watch.formats.some((f) => fmt.includes(f.toUpperCase()))) return false;
      }
      return true;
    });
    if (shows.length) {
      out.push({ name: t.name, url: t.url || buildDateUrl(watch.baseUrl, watch.date), shows });
    }
  }
  return out;
}

function snapshotSignature(theaters) {
  return theaters
    .map((t) => `${normalize(t.name)}:[${t.shows.map((s) => `${s.time}|${s.format}|${s.status}`).join(",")}]`)
    .sort()
    .join(";");
}

function diffSnapshots(prevTheaters, nextTheaters) {
  const prevCount = (prevTheaters || []).reduce((n, t) => n + (t.shows?.length || 0), 0);
  const nextCount = (nextTheaters || []).reduce((n, t) => n + (t.shows?.length || 0), 0);
  if (nextCount === 0) return { kind: "none" };
  if (prevCount === 0) return { kind: "open", summary: "Booking is now open!" };

  const prevSet = new Map();
  for (const t of prevTheaters || []) {
    for (const s of t.shows || []) {
      prevSet.set(`${normalize(t.name)}|${s.time}|${s.format}`, s.status);
    }
  }

  let addedShows = 0;
  let becameFastFilling = 0;
  for (const t of nextTheaters) {
    for (const s of t.shows) {
      const k = `${normalize(t.name)}|${s.time}|${s.format}`;
      if (!prevSet.has(k)) addedShows++;
      else if (prevSet.get(k) !== "fast_filling" && s.status === "fast_filling") becameFastFilling++;
    }
  }

  if (addedShows > 0) {
    return { kind: "new_show", summary: `${addedShows} new showtime${addedShows === 1 ? "" : "s"} added!` };
  }
  if (becameFastFilling > 0) {
    return { kind: "status_change", summary: `${becameFastFilling} show${becameFastFilling === 1 ? "" : "s"} now Fast Filling!` };
  }
  if (snapshotSignature(prevTheaters) !== snapshotSignature(nextTheaters)) {
    return { kind: "new_show", summary: "Showtimes updated!" };
  }
  return { kind: "none" };
}

function addDaysIso(iso, days) {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

async function rememberCityTheaters(city, theaters) {
  if (!city || !theaters?.length) return;
  const key = city.toLowerCase().trim();
  const data = await chrome.storage.local.get(["cityTheaters"]);
  const map = data.cityTheaters || {};
  const existing = Array.isArray(map[key]) ? map[key] : [];
  const merged = [...new Set([...theaters.map((t) => t.name), ...existing])].slice(0, 40);
  map[key] = merged;
  await chrome.storage.local.set({ cityTheaters: map });
}

async function getCachedCityTheaters(city) {
  if (!city) return [];
  const data = await chrome.storage.local.get(["cityTheaters"]);
  return (data.cityTheaters || {})[city.toLowerCase().trim()] || [];
}

async function loadState() {
  const data = await chrome.storage.local.get(["watches", "settings", "history", "cityTheaters"]);
  return {
    watches: Array.isArray(data.watches) ? data.watches : [],
    settings: { ...DEFAULT_SETTINGS, ...(data.settings || {}) },
    history: Array.isArray(data.history) ? data.history : [],
    cityTheaters: data.cityTheaters || {},
  };
}

async function saveState(patch) {
  await chrome.storage.local.set(patch);
}

async function updateBadge() {
  const { watches } = await loadState();
  const openCount = watches.filter((w) => w.isActive && w.status === "open").length;
  const activeCount = watches.filter((w) => w.isActive).length;
  if (openCount > 0) {
    await chrome.action.setBadgeText({ text: "OPEN" });
    await chrome.action.setBadgeBackgroundColor({ color: "#16a34a" });
  } else if (activeCount > 0) {
    await chrome.action.setBadgeText({ text: String(activeCount) });
    await chrome.action.setBadgeBackgroundColor({ color: "#b81d3c" });
  } else {
    await chrome.action.setBadgeText({ text: "" });
  }
}

async function syncAlarms() {
  const { watches } = await loadState();
  const existing = await chrome.alarms.getAll();
  const activeCheckNames = new Set();
  for (const w of watches) {
    if (!w.isActive) continue;
    const name = `check:${w.id}`;
    activeCheckNames.add(name);
    const period = Math.max(1, Number(w.intervalMin) || 5);
    const prev = existing.find((a) => a.name === name);
    if (!prev || prev.periodInMinutes !== period) {
      chrome.alarms.create(name, { delayInMinutes: period, periodInMinutes: period });
    }
  }
  for (const a of existing) {
    if (a.name.startsWith("check:") && !activeCheckNames.has(a.name)) {
      await chrome.alarms.clear(a.name);
    }
  }
  await updateBadge();
}

async function playAlarmChime(urgent = true) {
  const { settings } = await loadState();
  if (!settings.soundEnabled) return;
  try {
    const hasDoc = await chrome.offscreen.hasDocument?.();
    if (!hasDoc) {
      await chrome.offscreen.createDocument({
        url: "offscreen.html",
        reasons: ["AUDIO_PLAYBACK"],
        justification: "Play booking alert chime when movie tickets open.",
      });
    }
    await chrome.runtime.sendMessage({ type: "PLAY_CHIME", urgent });
  } catch (e) {
    console.warn("Chime failed:", e);
  }
}

function buildNotificationMessage(watch, theaters, note) {
  const lines = [];
  if (note) lines.push(note);
  for (const t of theaters.slice(0, 3)) {
    const times = t.shows
      .slice(0, 6)
      .map((s) => `${s.displayTime}${s.status === "fast_filling" ? " (Fast)" : ""}`)
      .join(", ");
    const extra = t.shows.length > 6 ? ` +${t.shows.length - 6}` : "";
    lines.push(`${t.name}: ${times}${extra}`);
  }
  if (theaters.length > 3) lines.push(`+${theaters.length - 3} more theaters`);
  return lines.join("\n").slice(0, 480);
}

async function showPcNotification(watch, title, message, { allowMute = true, urgent = true } = {}) {
  const { settings } = await loadState();
  if (!settings.pcNotifications) return;

  const notifId = `watch:${watch.id}`;
  // Clear first so Windows always pops the updated banner back to the foreground!
  await new Promise((resolve) => chrome.notifications.clear(notifId, () => resolve()));

  const buttons = [{ title: "🎟️ Book Now" }];
  if (allowMute && (watch.repeatCount || 1) > 1 && !watch.muted) {
    buttons.push({ title: "Mute Repeats" });
  }

  await new Promise((resolve) => {
    chrome.notifications.create(
      notifId,
      {
        type: "basic",
        iconUrl: chrome.runtime.getURL(ICON_PATH),
        title,
        message,
        priority: 2,
        requireInteraction: true,
        buttons,
      },
      () => resolve(),
    );
  });

  await playAlarmChime(urgent);
}

async function forwardToOptionalChannels(watch, kind, theaters, note) {
  const { settings } = await loadState();
  const channels = {
    email: Boolean(settings.syncEmail),
    push: Boolean(settings.syncPush),
    telegram: Boolean(settings.syncTelegram),
  };
  if (!channels.email && !channels.push && !channels.telegram) return;

  const endpoint = `${(settings.syncUrl || DEFAULT_SETTINGS.syncUrl).replace(/\/$/, "")}/api/extension-alert`;
  try {
    await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(settings.syncSecret ? { "x-extension-secret": settings.syncSecret } : {}),
      },
      body: JSON.stringify({
        kind,
        movie: watch.movie,
        city: watch.city || "BookMyShow",
        date: watch.date,
        note,
        channels,
        theaters: theaters.map((t) => ({
          name: t.name,
          url: t.url || buildDateUrl(watch.baseUrl, watch.date),
          shows: t.shows.map((s) => ({
            time: s.time,
            format: s.format || "2D",
            status: s.status === "fast_filling" ? "filling_fast" : "available",
          })),
        })),
      }),
    });
  } catch (e) {
    console.warn("Optional web sync failed:", e);
  }
}

async function addHistory(entry) {
  const { history } = await loadState();
  const next = [{ id: crypto.randomUUID(), at: new Date().toISOString(), ...entry }, ...history].slice(0, 30);
  await saveState({ history: next });
}

function waitForTabComplete(tabId, timeoutMs = 18000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      clearTimeout(timer);
      resolve();
    };
    const onUpdated = (id, info) => {
      if (id === tabId && info.status === "complete") finish();
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
    const timer = setTimeout(finish, timeoutMs);
    chrome.tabs.get(tabId, (t) => {
      if (chrome.runtime.lastError || t?.status === "complete") finish();
    });
  });
}

async function pollTabDom(tabId, targetDate, maxWaitMs = 9500) {
  const started = Date.now();
  let lastResult = null;
  while (Date.now() - started < maxWaitMs) {
    try {
      const res = await chrome.tabs.sendMessage(tabId, { type: "PARSE_BMS", targetDate });
      if (res) {
        lastResult = res;
        if (res.blocked || res.ready) return res;
      }
    } catch {
      // Content script not attached yet — inject explicitly if needed
      try {
        await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
      } catch {
        // Ignore while tab is navigating
      }
    }
    await new Promise((r) => setTimeout(r, 900));
  }
  return lastResult;
}

async function loadAndParseBookMyShow(url, targetDate) {
  const tab = await chrome.tabs.create({ url, active: false });
  const tabId = tab.id;
  try {
    await waitForTabComplete(tabId, 18000);
    // Small settle delay for React hydration
    await new Promise((r) => setTimeout(r, 1200));
    const result = await pollTabDom(tabId, targetDate, 9500);
    return result || { ok: false, error: "Could not read BookMyShow page" };
  } finally {
    if (tabId != null) {
      await chrome.tabs.remove(tabId).catch(() => {});
    }
  }
}

async function runSingleCheck(watchId) {
  const { watches, settings } = await loadState();
  const idx = watches.findIndex((w) => w.id === watchId);
  if (idx < 0) return { ok: false, error: "Watch not found" };
  const watch = watches[idx];

  // Auto-pause expired dates
  if (watch.date < todayIso()) {
    watch.isActive = false;
    watch.status = "paused";
    watch.lastError = "Target date has passed.";
    await saveState({ watches });
    await syncAlarms();
    return { ok: true, expired: true };
  }

  const targetUrl = buildDateUrl(watch.baseUrl, watch.date);
  const parsed = await loadAndParseBookMyShow(targetUrl, watch.date);
  const nowIso = new Date().toISOString();

  // Re-read state in case user edited/deleted while tab was loading
  const fresh = await loadState();
  const fIdx = fresh.watches.findIndex((w) => w.id === watchId);
  if (fIdx < 0) return { ok: false, error: "Watch removed" };
  const w = fresh.watches[fIdx];
  w.lastCheckedAt = nowIso;

  if (parsed.blocked) {
    w.status = "blocked";
    w.lastError = "BookMyShow asked for human verification. Open BookMyShow once in a normal tab, then resume.";
    w.isActive = false;
    await saveState({ watches: fresh.watches });
    await syncAlarms();
    await showPcNotification(
      w,
      `⚠️ Verification needed · ${w.movie}`,
      "Open BookMyShow once in Chrome to clear verification, then click Resume in the extension.",
      { allowMute: false, urgent: false },
    );
    return { ok: false, blocked: true };
  }

  if (!parsed.ok) {
    w.lastError = parsed.error || "Could not load BookMyShow.";
    await saveState({ watches: fresh.watches });
    return { ok: false, error: w.lastError };
  }

  w.lastError = null;
  if (parsed.movie && !w.movie) w.movie = parsed.movie;
  if (parsed.city && !w.city) w.city = parsed.city;
  if (parsed.theaters?.length) {
    await rememberCityTheaters(w.city || parsed.city, parsed.theaters);
  }

  const matched = parsed.dateMatches ? filterTheaters(parsed.theaters, w) : [];
  const diff = diffSnapshots(w.snapshot || [], matched);
  w.snapshot = matched;

  if (matched.length > 0) {
    w.status = "open";
    if (!settings.keepCheckingAfterOpen && diff.kind === "open") {
      w.isActive = false;
    }
  } else if (w.status !== "paused") {
    w.status = "waiting";
  }

  if (diff.kind === "open") {
    w.repeatsSent = 1;
    w.muted = false;
    const title = `🎟️ Booking OPEN · ${w.movie} (${formatDateShort(w.date)})`;
    const msg = buildNotificationMessage(w, matched, w.repeatCount > 1 ? `Alert 1 of ${w.repeatCount}` : "");
    await saveState({ watches: fresh.watches });
    await showPcNotification(w, title, msg, { allowMute: true, urgent: true });
    await forwardToOptionalChannels(w, "open", matched, "Detected live on BookMyShow by Chrome Extension.");
    await addHistory({ watchId: w.id, kind: "open", title, message: msg, url: targetUrl });

    if ((w.repeatCount || 1) > 1) {
      chrome.alarms.create(`repeat:${w.id}`, {
        delayInMinutes: Math.max(1, Number(w.repeatIntervalMin) || 2),
      });
    }
  } else if ((diff.kind === "new_show" || diff.kind === "status_change") && w.notifyOnUpdate !== false) {
    const icon = diff.kind === "status_change" ? "🔥" : "🆕";
    const title = `${icon} Updated · ${w.movie} (${formatDateShort(w.date)})`;
    const msg = buildNotificationMessage(w, matched, diff.summary);
    await saveState({ watches: fresh.watches });
    await showPcNotification(w, title, msg, { allowMute: true, urgent: diff.kind === "new_show" });
    await forwardToOptionalChannels(w, diff.kind, matched, diff.summary);
    await addHistory({ watchId: w.id, kind: diff.kind, title, message: msg, url: targetUrl });
  } else {
    await saveState({ watches: fresh.watches });
  }

  await syncAlarms();
  return { ok: true, status: w.status, matchedCount: matched.reduce((n, t) => n + t.shows.length, 0), theaters: matched };
}

function enqueueCheck(watchId) {
  const next = checkQueue.then(() => runSingleCheck(watchId));
  checkQueue = next.catch(() => {});
  return next;
}

async function handleRepeatAlarm(watchId) {
  const { watches } = await loadState();
  const w = watches.find((x) => x.id === watchId);
  if (!w || w.muted || !w.isActive || w.status !== "open" || !w.snapshot?.length) {
    await chrome.alarms.clear(`repeat:${watchId}`);
    return;
  }
  const total = Math.max(1, Number(w.repeatCount) || 1);
  const nextNum = (w.repeatsSent || 1) + 1;
  if (nextNum > total) {
    await chrome.alarms.clear(`repeat:${watchId}`);
    return;
  }
  w.repeatsSent = nextNum;
  await saveState({ watches });

  const title = `🔔 Reminder ${nextNum}/${total} · ${w.movie} (${formatDateShort(w.date)})`;
  const msg = buildNotificationMessage(w, w.snapshot, "Tickets are open — tap Book Now!");
  await showPcNotification(w, title, msg, { allowMute: nextNum < total, urgent: true });

  if (nextNum < total) {
    chrome.alarms.create(`repeat:${w.id}`, {
      delayInMinutes: Math.max(1, Number(w.repeatIntervalMin) || 2),
    });
  }
}

// ---------------------------------------------------------------- Chrome events
chrome.runtime.onInstalled.addListener(() => {
  syncAlarms().catch(console.error);
});

chrome.runtime.onStartup.addListener(() => {
  syncAlarms().catch(console.error);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name.startsWith("check:")) {
    enqueueCheck(alarm.name.slice("check:".length)).catch(console.error);
  } else if (alarm.name.startsWith("repeat:")) {
    handleRepeatAlarm(alarm.name.slice("repeat:".length)).catch(console.error);
  }
});

async function openBookingForNotification(notifId) {
  if (!notifId.startsWith("watch:")) return;
  const watchId = notifId.slice("watch:".length);
  const { watches } = await loadState();
  const w = watches.find((x) => x.id === watchId);
  const url = w ? buildDateUrl(w.baseUrl, w.date) : "https://in.bookmyshow.com/";
  if (w) {
    w.muted = true;
    await saveState({ watches });
    await chrome.alarms.clear(`repeat:${watchId}`);
  }
  chrome.notifications.clear(notifId);
  await chrome.tabs.create({ url, active: true });
}

chrome.notifications.onClicked.addListener((notifId) => {
  openBookingForNotification(notifId).catch(console.error);
});

chrome.notifications.onButtonClicked.addListener(async (notifId, buttonIndex) => {
  if (buttonIndex === 0) {
    await openBookingForNotification(notifId);
  } else if (buttonIndex === 1 && notifId.startsWith("watch:")) {
    const watchId = notifId.slice("watch:".length);
    const { watches } = await loadState();
    const w = watches.find((x) => x.id === watchId);
    if (w) {
      w.muted = true;
      await saveState({ watches });
    }
    await chrome.alarms.clear(`repeat:${watchId}`);
    chrome.notifications.clear(notifId);
  }
});

// ---------------------------------------------------------------- Popup RPC
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    switch (msg?.type) {
      case "GET_STATE": {
        sendResponse(await loadState());
        return;
      }
      case "INSPECT_URL": {
        const base = normalizeBaseUrl(msg.url);
        const today = todayIso();
        const tomorrow = addDaysIso(today, 1);
        // After 8 PM most of today's shows have ended, so try tomorrow first to list all town theaters!
        const tryDates = new Date().getHours() >= 20 ? [tomorrow, today] : [today, tomorrow];
        let best = null;
        for (const d of tryDates) {
          const parsed = await loadAndParseBookMyShow(buildDateUrl(base, d), null);
          if (parsed.blocked) {
            best = parsed;
            break;
          }
          if (!best || (parsed.theaters?.length || 0) > (best.theaters?.length || 0)) {
            best = parsed;
          }
          if ((best.theaters?.length || 0) >= 2) break;
        }
        const city = best?.city || "";
        if (best?.theaters?.length) {
          await rememberCityTheaters(city, best.theaters);
        }
        const cachedNames = await getCachedCityTheaters(city);
        const liveNames = (best?.theaters || []).map((t) => t.name);
        const allTheaterNames = [...new Set([...liveNames, ...cachedNames])];
        sendResponse({ ...(best || { ok: false }), baseUrl: base, allTheaterNames });
        return;
      }
      case "ADD_WATCH": {
        const { watches } = await loadState();
        const watch = {
          id: crypto.randomUUID(),
          movie: String(msg.watch.movie || "").trim(),
          city: String(msg.watch.city || "").trim(),
          baseUrl: normalizeBaseUrl(msg.watch.baseUrl || ""),
          date: String(msg.watch.date || todayIso()),
          theaterMode: msg.watch.theaterMode === "any" ? "any" : "specific",
          theaters: Array.isArray(msg.watch.theaters) ? msg.watch.theaters : [],
          timeSlots: Array.isArray(msg.watch.timeSlots) ? msg.watch.timeSlots : [],
          formats: Array.isArray(msg.watch.formats) ? msg.watch.formats : [],
          intervalMin: Math.max(1, Number(msg.watch.intervalMin) || 5),
          repeatCount: Math.max(1, Math.min(20, Number(msg.watch.repeatCount) || 1)),
          repeatIntervalMin: Math.max(1, Math.min(60, Number(msg.watch.repeatIntervalMin) || 2)),
          notifyOnUpdate: msg.watch.notifyOnUpdate !== false,
          isActive: true,
          status: "waiting",
          lastCheckedAt: null,
          lastError: null,
          snapshot: [],
          repeatsSent: 0,
          muted: false,
          createdAt: new Date().toISOString(),
        };
        watches.unshift(watch);
        await saveState({ watches });
        await syncAlarms();
        // Trigger an immediate first check right away!
        enqueueCheck(watch.id).catch(console.error);
        sendResponse({ ok: true, watch });
        return;
      }
      case "CHECK_NOW": {
        const result = await enqueueCheck(msg.id);
        sendResponse(result);
        return;
      }
      case "TOGGLE_WATCH": {
        const { watches } = await loadState();
        const w = watches.find((x) => x.id === msg.id);
        if (!w) return sendResponse({ ok: false, error: "Not found" });
        w.isActive = !w.isActive;
        w.status = w.isActive ? (w.snapshot?.length ? "open" : "waiting") : "paused";
        if (!w.isActive) {
          w.muted = true;
          await chrome.alarms.clear(`repeat:${w.id}`);
        }
        await saveState({ watches });
        await syncAlarms();
        sendResponse({ ok: true, watch: w });
        return;
      }
      case "DELETE_WATCH": {
        const { watches } = await loadState();
        const next = watches.filter((x) => x.id !== msg.id);
        await saveState({ watches: next });
        await chrome.alarms.clear(`check:${msg.id}`);
        await chrome.alarms.clear(`repeat:${msg.id}`);
        chrome.notifications.clear(`watch:${msg.id}`);
        await syncAlarms();
        sendResponse({ ok: true });
        return;
      }
      case "TEST_NOTIFICATION": {
        const { watches } = await loadState();
        const w = msg.id ? watches.find((x) => x.id === msg.id) : null;
        const sample = w || {
          id: "test",
          movie: "Athimanoharam",
          city: "Payyanur",
          date: todayIso(),
          baseUrl: "https://in.bookmyshow.com/",
          repeatCount: 1,
          muted: true,
        };
        const title = `✅ Test PC Alert · ${sample.movie} (${formatDateShort(sample.date)})`;
        const message = "PC notification is working! Click 'Book Now' below to open BookMyShow.";
        await showPcNotification(sample, title, message, { allowMute: false, urgent: false });
        if (msg.includeOptional) {
          await forwardToOptionalChannels(
            sample,
            "test",
            [{ name: sample.theaters?.[0] || "Test Theater", url: buildDateUrl(sample.baseUrl, sample.date), shows: [{ time: "18:00", format: "2D", status: "available" }] }],
            "Test alert from BookMyShow Chrome Extension.",
          );
        }
        sendResponse({ ok: true });
        return;
      }
      case "SAVE_SETTINGS": {
        const { settings } = await loadState();
        const next = { ...settings, ...(msg.settings || {}) };
        await saveState({ settings: next });
        sendResponse({ ok: true, settings: next });
        return;
      }
      case "CLEAR_HISTORY": {
        await saveState({ history: [] });
        sendResponse({ ok: true });
        return;
      }
      default:
        sendResponse({ ok: false, error: "Unknown command" });
    }
  })().catch((e) => sendResponse({ ok: false, error: String(e) }));
  return true;
});
