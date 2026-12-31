// Reading exception-log rows (Google Form answers, typed by trainers) and matching them to ClubReady bookings.
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Exception type -> ClubReady status (5 Show, 6 No Show) and the note to log it with. */
const CODES = {
  tf: { status: 5, label: "Trainer Forgot" },
  cd: { status: 5, label: "Computer Down" },
  ns: { status: 6, label: "No Show" },
  lc: { status: 6, label: "Late Cancel" },
};

function exceptionCode(text) {
  const t = String(text || "").toLowerCase();
  const hits = [
    /trainer\s*forg/.test(t) && "tf",
    /computer|system\s*down|renovation/.test(t) && "cd",
    /no[\s-]*show/.test(t) && "ns",
    /late\s*cancel/.test(t) && "lc",
  ].filter(Boolean);
  // "Computer down, Trainer Forgot" is a Show either way, and the trainer says they forgot: tf.
  if (hits.length === 2 && hits.includes("tf") && hits.includes("cd")) return "tf";
  return hits.length === 1 ? hits[0] : null; // none or several ("No show, Late Cancel"): a person decides
}

const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
  .replace(/[’'`.]/g, "").replace(/[^a-z ]+/g, " ").split(/\s+/).filter(Boolean);

/** 0..1: how well a typed name fits a ClubReady name (which may be cut off at ~16 characters). */
function nameScore(typed, actual) {
  const a = norm(typed), b = norm(actual);
  if (!a.length || !b.length) return 0;
  if (a.join(" ") === b.join(" ")) return 1;
  const pre = (x, y) => x.length >= 3 && y.length >= 3 && (x.startsWith(y) || y.startsWith(x));
  const near = (x, y) => x === y || pre(x, y) || (x.length > 4 && y.length > 4 && editDistance(x, y) <= 1);
  const first = near(a[0], b[0]);
  const lastA = a[a.length - 1], lastB = b[b.length - 1];
  const last = a.length > 1 && b.length > 1 && (near(lastA, lastB) || a.slice(1).some((x) => b.slice(1).some((w) => near(x, w))));
  if (first && last) return 0.9;
  if (first && a.length === 1) return 0.6; // typed only a first name ("Donlynette")
  if (last && !first && a.length > 1) return 0.4;
  if (first) return 0.45;
  return 0;
}

function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return d[a.length][b.length];
}

/** A typed session date ("Nov 23rd", "11/14", "09162026", "Thursday, November 5th", "8/26 7:30am") ->
 *  {y, m, d} or null. The year is the one that puts the date on or just before the form was sent. */
function parseDate(text, submitted) {
  const s = String(text || "").toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, "$1");
  let m, d, y;
  let r;
  if ((r = s.match(/\b(\d{2})(\d{2})(\d{4})\b/))) [m, d, y] = [+r[1], +r[2], +r[3]];
  else if ((r = s.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/))) [m, d, y] = [+r[1], +r[2], r[3] && +r[3]];
  else if ((r = s.match(/\b(\d{1,2})\s+([a-z]{3,})\.?(?:\s+(\d{2,4}))?/)) && MONTHS.includes(r[2].slice(0, 3))) [m, d, y] = [MONTHS.indexOf(r[2].slice(0, 3)) + 1, +r[1], r[3] && +r[3]];
  else if ((r = s.match(/\b([a-z]{3,})\.?\s+(\d{1,2})\b(?:,?\s*(\d{4}))?/)) && MONTHS.includes(r[1].slice(0, 3))) [m, d, y] = [MONTHS.indexOf(r[1].slice(0, 3)) + 1, +r[2], r[3] && +r[3]];
  else return null;
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  if (y && y < 100) y += 2000;
  if (!y) {
    const sub = submitted || new Date();
    y = sub.getFullYear();
    if (new Date(y, m - 1, d) > new Date(sub.getTime() + 2 * 864e5)) y -= 1;
  }
  return { y, m, d };
}

/** Minutes after midnight from "3:00:00 PM", "7:30am", "12pm-12:30pm", "11:00AM-11:30AM 8/29", or null. */
function parseTime(text) {
  const s = String(text || "").toLowerCase();
  const r = s.match(/\b(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*(am|pm|a\.m\.|p\.m\.)/) || s.match(/\b(\d{1,2}):(\d{2})\b(?!\s*\/)/);
  if (!r) return null;
  let h = +r[1] % 12;
  const min = +(r[2] || 0);
  const ap = r[3] ? r[3][0] : (h >= 1 && h <= 6 ? "p" : "a"); // no am/pm given: 1-6 is afternoon
  if (ap === "p") h += 12;
  return h * 60 + min;
}

const minutes = (clubTime) => parseTime(clubTime);
const ymd = (o) => `${o.y}-${String(o.m).padStart(2, "0")}-${String(o.d).padStart(2, "0")}`;
const sessionDay = (s) => { const [m, d, y] = s.date.split("/").map(Number); return ymd({ y, m, d }); };

/** Picks the one unlogged booking an exception row means, or says why it can't. */
function matchException(ex, sessions) {
  if (!ex.day) return { reason: `couldn't read the date "${ex.dateText}"` };
  const sameDay = sessions.filter((s) => sessionDay(s) === ex.day);
  const scored = sameDay.map((s) => ({
    s,
    client: nameScore(ex.client, s.client),
    trainer: nameScore(ex.trainer, s.trainer),
    club: clubScore(ex.club, s.club),
  })).filter((c) => c.client >= 0.6 || (c.client >= 0.45 && c.trainer >= 0.9));
  if (!scored.length) return { reason: `no unlogged booking for ${ex.client} on ${ex.day} (it may already be logged)` };
  const rank = (c) => c.client * 3 + c.trainer * 2 + c.club;
  let pool = scored.sort((a, b) => rank(b) - rank(a)).filter((c) => rank(c) >= rank(scored[0]) - 0.25);
  if (pool.length > 1 && ex.minutes != null) {
    // Exact time first; then the same clock time with AM/PM swapped (the form often stores 3:00 AM for 3 PM).
    for (const t of [ex.minutes, (ex.minutes + 720) % 1440]) {
      const hit = pool.filter((c) => minutes(c.s.start) === t);
      if (hit.length) { pool = hit; break; }
    }
  }
  if (pool.length > 1) return { reason: `${pool.length} unlogged bookings could be this one: ${pool.map((c) => `${c.s.client} ${c.s.start} with ${c.s.trainer}`).join("; ")}` };
  const c = pool[0];
  if (c.trainer < 0.45 && c.client < 0.9) return { reason: `best match ${c.s.client} ${c.s.start} is with ${c.s.trainer}, not ${ex.trainer}` };
  return { session: c.s, sure: c.client >= 0.9 && c.trainer >= 0.45 };
}

function clubScore(typed, actual) {
  const a = norm(typed).filter((w) => !["fitness", "connection", "fc", "elevate", "at", "location", "rd", "road", "mall"].includes(w));
  const b = norm(actual);
  return a.some((w) => b.some((x) => x.startsWith(w) || w.startsWith(x))) ? 1 : 0;
}

/** Sheet values (header row included) -> exception rows. Works for both brands' form layouts. */
function readSheet(values, { firstRow = 1, done = new Set() } = {}) {
  const h = values.findIndex((r) => (r || []).some((c) => /what is the exception/i.test(c)));
  if (h < 0) throw new Error("No header row with 'What is the exception' in the sheet values");
  const head = values[h].map((c) => String(c || "").trim().toLowerCase());
  const col = (re) => head.findIndex((c) => re.test(c));
  const ix = {
    ts: col(/^timestamp/), trainer: col(/^name/), club: col(/^club/), client: col(/^client/),
    date: col(/^date/), time: col(/^time$/), exc: col(/what is the exception/),
  };
  const out = [];
  values.forEach((r, i) => {
    if (i <= h || !r || !r.length || !r[ix.exc]) return;
    const row = firstRow + i;
    const submitted = r[ix.ts] ? new Date(r[ix.ts]) : null;
    const dateText = String(r[ix.date] || "");
    const timeText = ix.time >= 0 ? String(r[ix.time] || "") : dateText;
    const day = parseDate(dateText, submitted && !isNaN(submitted) ? submitted : null);
    out.push({
      row, done: done.has(row), submitted: submitted && !isNaN(submitted) ? submitted.toISOString().slice(0, 10) : "", trainer: String(r[ix.trainer] || "").trim(), club: String(r[ix.club] || "").trim(),
      client: String(r[ix.client] || "").trim(), dateText, timeText, exception: String(r[ix.exc] || "").trim(),
      code: exceptionCode(r[ix.exc]), day: day && ymd(day), minutes: parseTime(ix.time >= 0 ? timeText : dateText.replace(/\b\d{1,2}[/-]\d{1,2}([/-]\d{2,4})?\b/, "")),
    });
  });
  return out;
}

/** (staff list from ClubReady.staff()) -> (trainer name) => true when the trainer has left: their closest matches on
 *  the staff list (exact name first, else first + last name) are all terminated. Someone with no match, or with any
 *  current record (terminated at one club but on staff at another), is not. */
function terminatedCheck(staff) {
  const cache = new Map();
  return (name) => {
    if (!cache.has(name)) {
      let best = 0, hits = [];
      for (const s of staff) {
        const sc = nameScore(name, `${s.first} ${s.last}`);
        if (sc < 0.9) continue;
        if (sc > best) { best = sc; hits = []; }
        if (sc === best) hits.push(s);
      }
      cache.set(name, hits.length > 0 && hits.every((s) => s.terminated));
    }
    return cache.get(name);
  };
}

module.exports = { CODES, terminatedCheck, exceptionCode, nameScore, parseDate, parseTime, matchException, readSheet, sessionDay, ymd, norm };
