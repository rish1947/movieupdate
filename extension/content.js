// Content script running on https://in.bookmyshow.com/*
// Reads movie metadata, open dates, and live theater showtimes directly from the rendered DOM.

const TIME_RE = /\b(0?[1-9]|1[0-2]):([0-5]\d)\s*(AM|PM)\b/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function to24Hour(timeText) {
  const m = timeText.match(TIME_RE);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2];
  const ap = m[3].toUpperCase();
  if (ap === "PM" && h !== 12) h += 12;
  if (ap === "AM" && h === 12) h = 0;
  return `${String(h).padStart(2, "0")}:${min}`;
}

function titleCase(slug) {
  return decodeURIComponent(slug || "")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

function parseUrlInfo(href) {
  try {
    const u = new URL(href);
    const parts = u.pathname.split("/").filter(Boolean);
    // /movies/<city>/<movie-slug>/buytickets/<eventCode>/<YYYYMMDD?>
    const moviesIdx = parts.indexOf("movies");
    let city = "";
    let movieSlug = "";
    let eventCode = "";
    let urlDate = null;
    let isBuyTickets = false;

    if (moviesIdx >= 0) {
      city = titleCase(parts[moviesIdx + 1] || "");
      movieSlug = parts[moviesIdx + 2] || "";
      const btIdx = parts.indexOf("buytickets");
      if (btIdx >= 0) {
        isBuyTickets = true;
        eventCode = parts[btIdx + 1] || "";
        const maybeDate = parts[btIdx + 2] || "";
        if (/^\d{8}$/.test(maybeDate)) {
          urlDate = `${maybeDate.slice(0, 4)}-${maybeDate.slice(4, 6)}-${maybeDate.slice(6, 8)}`;
        }
      } else {
        const last = parts[parts.length - 1] || "";
        if (/^ET\d+$/i.test(last)) eventCode = last;
      }
    }

    // Build canonical base buytickets URL (without trailing YYYYMMDD) when possible
    let baseUrl = href;
    if (moviesIdx >= 0 && parts[moviesIdx + 1] && movieSlug && eventCode) {
      baseUrl = `https://in.bookmyshow.com/movies/${parts[moviesIdx + 1]}/${movieSlug}/buytickets/${eventCode}`;
    }

    return { city, movieSlug, eventCode, urlDate, isBuyTickets, baseUrl };
  } catch {
    return { city: "", movieSlug: "", eventCode: "", urlDate: null, isBuyTickets: false, baseUrl: href };
  }
}

function isChallengePage() {
  const title = (document.title || "").toLowerCase();
  if (title.includes("just a moment") || title.includes("attention required") || title.includes("access denied")) {
    return true;
  }
  if (document.querySelector("#challenge-running, #cf-challenge-running, iframe[src*='challenges.cloudflare.com']")) {
    return true;
  }
  const bodyText = (document.body?.innerText || "").slice(0, 500).toLowerCase();
  if (bodyText.includes("verify you are human") || bodyText.includes("checking your browser")) {
    return true;
  }
  return false;
}

function detectMovieTitle(urlInfo) {
  const h1 = document.querySelector("h1");
  const raw = (h1?.textContent || "").trim();
  if (raw && raw.length >= 2 && raw.length <= 120 && !/bookmyshow/i.test(raw)) {
    return raw.replace(/\s*-\s*\([^)]+\)\s*$/, "").trim();
  }
  return titleCase(urlInfo.movieSlug);
}

function detectStatus(el) {
  const text = (el.textContent || "").toLowerCase();
  const cls = String(el.className || "").toLowerCase();
  if (
    el.hasAttribute("disabled") ||
    el.getAttribute("aria-disabled") === "true" ||
    cls.includes("sold") ||
    cls.includes("disabled") ||
    text.includes("sold out")
  ) {
    return "sold_out";
  }
  if (cls.includes("fast") || cls.includes("filling")) {
    return "fast_filling";
  }

  // Inspect computed border / text color on the slot or its immediate child box
  const targets = [el, el.firstElementChild, el.parentElement].filter(Boolean);
  for (const node of targets) {
    const cs = getComputedStyle(node);
    const colors = [cs.borderColor, cs.borderLeftColor, cs.color];
    for (const c of colors) {
      const m = c && c.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (!m) continue;
      const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
      // Amber / orange / yellow = Fast Filling on BookMyShow
      if (r >= 190 && g >= 110 && g <= 210 && b <= 95 && r - b >= 110) {
        return "fast_filling";
      }
      // Green = Available on BookMyShow
      if (g >= 130 && g - r >= 35 && g - b >= 30) {
        return "available";
      }
    }
  }
  return "available";
}

function extractShowtimeSlot(el) {
  const fullText = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
  if (!fullText || fullText.length > 65) return null;
  const m = fullText.match(TIME_RE);
  if (!m) return null;
  const displayTime = `${m[1].padStart(2, "0")}:${m[2]} ${m[3].toUpperCase()}`;
  const time24 = to24Hour(displayTime);
  if (!time24) return null;

  const format = fullText
    .replace(m[0], "")
    .replace(/cancellation available/i, "")
    .replace(/non-cancellable/i, "")
    .replace(/\s+/g, " ")
    .trim();

  return {
    time: time24,
    displayTime,
    format: format || "2D",
    status: detectStatus(el),
  };
}

function findVenueHeader(container) {
  // Prefer direct BookMyShow cinema link inside the venue card
  const cinemaLink = container.querySelector("a[href*='/cinemas/'], a[href*='/buytickets/'][href*='cinema']");
  if (cinemaLink) {
    const name = (cinemaLink.textContent || "").replace(/\s+/g, " ").trim();
    if (name.length >= 3 && !TIME_RE.test(name)) {
      return { name, url: cinemaLink.href || null };
    }
  }
  // Fallback: prominent venue name text (not a showtime, not "Cancellation available")
  const candidates = container.querySelectorAll("a, span, div, h2, h3, h4");
  for (const node of candidates) {
    if (node.children.length > 2) continue;
    const text = (node.textContent || "").replace(/\s+/g, " ").trim();
    if (text.length < 4 || text.length > 110) continue;
    if (TIME_RE.test(text)) continue;
    if (/^(cancellation|non-cancellable|visited|info|m-ticket|food|sort by|price|special formats|preferred time|available|fast filling|late night|early morning)/i.test(text)) {
      continue;
    }
    if (/(cinema|cineplex|theatre|theater|multiplex|miniplex|inox|pvr|cinepolis|carnival|imax|film city|talkies|movies|plex|screens?|:\s*[a-z])/i.test(text)) {
      return { name: text, url: null };
    }
  }
  return null;
}

function parseTheatersFromDom() {
  // Collect leaf-ish clickable showtime boxes across the page
  const rawNodes = document.querySelectorAll("a, button, div[role='button'], li, div");
  const slotEls = [];
  const seenRects = new Set();

  for (const el of rawNodes) {
    // Keep only compact elements that represent a single showtime pill
    if (el.children.length > 5) continue;
    const text = (el.innerText || el.textContent || "").trim();
    if (!text || text.length > 65) continue;
    const matches = text.match(new RegExp(TIME_RE.source, "gi"));
    if (!matches || matches.length !== 1) continue;
    // Skip if a child element already holds the exact same single showtime (prefer outer pill with format label)
    const parentText = (el.parentElement?.innerText || "").trim();
    const parentMatches = parentText.match(new RegExp(TIME_RE.source, "gi"));
    if (parentMatches && parentMatches.length === 1 && parentText.length <= 65 && el.parentElement.children.length <= 5) {
      continue;
    }

    const rect = el.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 18) continue;
    const rectKey = `${Math.round(rect.left / 4)},${Math.round(rect.top / 4)}`;
    if (seenRects.has(rectKey)) continue;
    seenRects.add(rectKey);

    const parsed = extractShowtimeSlot(el);
    if (parsed) slotEls.push({ el, parsed });
  }

  // Group showtime pills by their enclosing venue row
  const venueMap = new Map();
  for (const { el, parsed } of slotEls) {
    let cur = el.parentElement;
    let foundVenue = null;
    for (let depth = 0; depth < 9 && cur && cur !== document.body; depth++) {
      // Stop if we climbed into the whole page wrapper holding many unrelated sections
      if (cur.querySelectorAll("h1").length > 0) break;
      const header = findVenueHeader(cur);
      if (header) {
        foundVenue = header;
        break;
      }
      cur = cur.parentElement;
    }

    const venueName = (foundVenue?.name || "Unknown Theater").replace(/\s+info$/i, "").trim();
    const key = venueName.toLowerCase();
    let entry = venueMap.get(key);
    if (!entry) {
      entry = { name: venueName, url: foundVenue?.url || location.href, shows: [] };
      venueMap.set(key, entry);
    }
    const showKey = `${parsed.time}|${parsed.format}`;
    if (!entry.shows.some((s) => `${s.time}|${s.format}` === showKey)) {
      entry.shows.push(parsed);
    }
  }

  const theaters = [...venueMap.values()].filter((t) => t.name !== "Unknown Theater" && t.shows.length > 0);
  for (const t of theaters) {
    t.shows.sort((a, b) => a.time.localeCompare(b.time) || a.format.localeCompare(b.format));
  }
  return theaters;
}

function checkTargetDateMatch(targetDate, urlInfo) {
  if (!targetDate) return true;
  if (urlInfo.urlDate) {
    return urlInfo.urlDate === targetDate;
  }
  // Fallback: verify the target day + month appear in the date strip
  const dayNum = String(Number(targetDate.slice(8, 10)));
  const monAbbr = MONTHS[Number(targetDate.slice(5, 7)) - 1];
  const bodyTop = (document.body?.innerText || "").slice(0, 1200).toLowerCase();
  return bodyTop.includes(dayNum) && bodyTop.includes(monAbbr);
}

function inspectPage(targetDate = null) {
  if (isChallengePage()) {
    return { ok: false, blocked: true, url: location.href };
  }
  const urlInfo = parseUrlInfo(location.href);
  const movie = detectMovieTitle(urlInfo);
  const dateMatches = checkTargetDateMatch(targetDate, urlInfo);
  const bodyText = (document.body?.innerText || "").toLowerCase();
  const explicitEmpty =
    bodyText.includes("no shows available") ||
    bodyText.includes("no theatres found") ||
    bodyText.includes("no cinemas found") ||
    bodyText.includes("oops! no shows");

  const theaters = dateMatches ? parseTheatersFromDom() : [];
  const ready =
    theaters.length > 0 ||
    explicitEmpty ||
    (targetDate && urlInfo.urlDate && urlInfo.urlDate !== targetDate);

  return {
    ok: true,
    blocked: false,
    ready,
    dateMatches,
    url: location.href,
    baseUrl: urlInfo.baseUrl,
    movie,
    city: urlInfo.city,
    eventCode: urlInfo.eventCode,
    urlDate: urlInfo.urlDate,
    isBuyTickets: urlInfo.isBuyTickets,
    theaters,
  };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "PARSE_BMS") {
    try {
      sendResponse(inspectPage(msg.targetDate || null));
    } catch (e) {
      sendResponse({ ok: false, error: String(e), url: location.href });
    }
    return true;
  }
});
