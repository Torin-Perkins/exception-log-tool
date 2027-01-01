#!/usr/bin/env node
// Exception-log pipeline for one brand and pay period. See PIPELINE.md.
//
//   node run.js --brand Elevate --sheet sheet.json [--period 2026-11-16:2026-11-30] [--out folder] [--live]
//
// Without --live nothing in ClubReady changes: it writes the plan (what it would log) to the out folder.
const fs = require("fs");
const path = require("path");
const { ClubReady, outRoot } = require("./clubready");
const { CODES, matchException, readSheet, sessionDay, norm, nameScore, terminatedCheck } = require("./match");

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
  if (a.startsWith("--")) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : true]);
  return acc;
}, []));
const LIVE = args.live === true;
const BRAND = { grip: "GRIP", elevate: "Elevate", lighthouse: "Lighthouse" }[String(args.brand || "").toLowerCase()];
if (!BRAND || !args.sheet) {
  console.error("usage: node run.js --brand GRIP|Elevate --sheet <sheet.json> [--period YYYY-MM-DD:YYYY-MM-DD] [--live]");
  process.exit(2);
}
const TYPES = new RegExp(args.types || "^personal training", "i"); // what counts as an unlogged session to chase
const LOGOFF_UNDER = +(args["logoff-under"] || 3);
const SENDER = args.sender || "Torin";

/** Pay periods run 1st-15th and 16th-end of month. In the first 5 days of a period the one before is
 *  still being closed out, so that's the default. */
function defaultPeriod(today = new Date()) {
  let y = today.getFullYear(), m = today.getMonth(), d = today.getDate();
  const firstHalf = d <= 15;
  const daysIn = (firstHalf ? d : d - 15);
  let half = firstHalf ? 1 : 2;
  if (daysIn <= 5) { if (half === 2) half = 1; else { half = 2; m -= 1; if (m < 0) { m = 11; y -= 1; } } }
  const last = new Date(y, m + 1, 0).getDate();
  const p = (n) => String(n).padStart(2, "0");
  return half === 1 ? [`${y}-${p(m + 1)}-01`, `${y}-${p(m + 1)}-15`] : [`${y}-${p(m + 1)}-16`, `${y}-${p(m + 1)}-${last}`];
}
const [FROM, TO] = args.period ? String(args.period).split(":") : defaultPeriod();
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const PERIOD_NAME = `${MON[+FROM.slice(5, 7) - 1]} ${+FROM.slice(8)}-${+TO.slice(8)}`;
const OUT = path.join(outRoot(args), `${BRAND}-${FROM}_${TO}`);
fs.mkdirSync(OUT, { recursive: true });
const log = (...a) => { console.log(...a); fs.appendFileSync(path.join(OUT, "run.log"), a.join(" ") + "\n"); };

const inPeriod = (day) => day && day >= FROM && day <= TO;
const shortClub = (name) => String(name || "").replace(/^.*?\bat\b.*? - /i, "");
const firstName = (n) => { const w = String(n).trim().split(/\s+/)[0] || ""; return w.charAt(0).toUpperCase() + w.slice(1); };
const mmdd = (s) => { const [m, d] = s.date.split("/"); return `${m.padStart(2, "0")}/${d.padStart(2, "0")}`; };

async function main() {
  const sheet = JSON.parse(fs.readFileSync(args.sheet, "utf8"));
  const rows = readSheet(sheet.values, { firstRow: sheet.firstRow || 1, done: new Set(sheet.doneRows || []) });
  const todo = rows.filter((r) => !r.done && inPeriod(r.day));
  // A row whose date can't be read is reviewed if it was sent during the period (or the 5 days after).
  const late = new Date(new Date(TO).getTime() + 5 * 864e5).toISOString().slice(0, 10);
  const undated = rows.filter((r) => !r.done && !r.day && r.submitted >= FROM && r.submitted <= late);
  log(`${BRAND} ${PERIOD_NAME} (${FROM} to ${TO}) ${LIVE ? "LIVE" : "dry run"}: ${todo.length} exception rows in the period, ${undated.length} with an unreadable date`);

  const cr = await new ClubReady(BRAND).login();
  try {
    // 0. Who has left: terminated staff don't get a text (their sessions are listed under "Needs a look").
    const isTerminated = terminatedCheck(await cr.staff());
    // 1. Every unlogged booking in the period, across all clubs.
    const sessions = [];
    const gaps = [];
    for (const club of await cr.clubs()) {
      const list = await cr.unlogged(club);
      sessions.push(...list.filter((s) => inPeriod(sessionDay(s))));
      if (list.missing) gaps.push(`${shortClub(club.name)} ${list.missing}`);
    }
    log(`unlogged bookings in the period: ${sessions.length}`);

    // 2. Match and log each exception.
    const results = [];
    const claimed = new Map();
    for (const ex of [...todo, ...undated.filter((r) => !todo.includes(r))]) {
      const base = { row: ex.row, trainer: ex.trainer, client: ex.client, date: ex.dateText, exception: ex.exception };
      if (!ex.code) { results.push({ ...base, status: "yellow", note: `exception "${ex.exception}" isn't one of tf/cd/ns/lc` }); continue; }
      const m = matchException(ex, sessions);
      if (!m.session) { results.push({ ...base, status: "yellow", note: m.reason }); continue; }
      if (claimed.has(m.session.bid)) { results.push({ ...base, status: "yellow", note: `same booking as row ${claimed.get(m.session.bid)} (duplicate submission?)` }); continue; }
      claimed.set(m.session.bid, ex.row);
      const { status } = CODES[ex.code];
      const what = `${m.session.client} ${m.session.date} ${m.session.start} with ${m.session.trainer} at ${shortClub(m.session.club)} -> ${status === 5 ? "Show" : "No Show"} "${ex.code}"`;
      if (!LIVE) { results.push({ ...base, status: "green", note: `would log ${what}`, bid: m.session.bid }); continue; }
      // One booking ClubReady won't open (it answered 401 even after a fresh login) shouldn't stop the run.
      const r = await cr.logBooking(m.session, status, ex.code).catch((e) => ({ ok: false, reason: `ClubReady refused it (${String(e.message).split("\n")[0]})` }));
      results.push({ ...base, status: r.ok ? "green" : "yellow", note: r.ok ? `logged ${what}` : `${what}: ${r.reason}`, bid: m.session.bid });
    }
    const handled = new Set(results.filter((r) => r.status === "green").map((r) => r.bid));
    fs.writeFileSync(path.join(OUT, "sheet-results.json"), JSON.stringify(results, null, 1));
    log(`exception rows: ${results.filter((r) => r.status === "green").length} green, ${results.filter((r) => r.status === "yellow").length} yellow`);

    // 3. Session Payroll with and without unlogged sessions; the difference is what's still unlogged.
    const withUnlogged = await cr.sessionPayroll(FROM, TO, true);
    const loggedOnly = await cr.sessionPayroll(FROM, TO, false);
    const key = (r) => `${r.userId}|${r.location}`;
    const logged = new Map(loggedOnly.map((r) => [key(r), r]));
    const diff = withUnlogged.map((r) => ({ ...r, logged: (logged.get(key(r)) || {}).sessions || 0 }))
      .map((r) => ({ ...r, unlogged: r.sessions - r.logged })).filter((r) => r.unlogged !== 0);
    const csv = [["Trainer", "User ID", "Club", "Staff Type", "Sessions incl. unlogged", "Logged sessions", "Unlogged"],
      ...diff.map((r) => [`${r.first} ${r.last}`, r.userId, shortClub(r.location), r.type, r.sessions, r.logged, r.unlogged])]
      .map((r) => r.map((c) => (/[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : c)).join(",")).join("\n");
    fs.writeFileSync(path.join(OUT, "payroll-differences.csv"), csv + "\n");
    log(`payroll report: ${diff.length} trainers with unlogged sessions, ${diff.reduce((a, r) => a + r.unlogged, 0)} sessions`);

    // 4. What's left, by trainer: under 3 sessions -> log them off as shows ("tf"); the rest get a text.
    const left = sessions.filter((s) => !handled.has(s.bid) && TYPES.test(s.type));
    const byTrainer = new Map();
    for (const s of left) {
      const k = `${s.trainer}|${s.club}`;
      if (!byTrainer.has(k)) byTrainer.set(k, []);
      byTrainer.get(k).push(s);
    }
    // The report lists a trainer under their home club, which isn't always where the sessions were booked,
    // so trainers are compared by name across all clubs.
    const reportFor = (name) => {
      const rows = diff.filter((r) => nameScore(name, `${r.first} ${r.last}`) >= 0.9);
      return rows.length ? { unlogged: rows.reduce((a, r) => a + r.unlogged, 0) } : null;
    };
    const listCount = (name) => [...byTrainer.entries()].filter(([k]) => nameScore(k.split("|")[0], name) >= 0.9).reduce((a, [, l]) => a + l.length, 0);
    const needs = gaps.length ? [`Unlogged bookings (any date) of staff no longer on the club's staff list couldn't be read at ${gaps.length} clubs (${gaps.join(", ")}); any in this pay period are in the payroll report mismatches above.`] : [];
    const texts = [];
    const loggedOff = [];
    const terminated = [];
    const order = [...byTrainer.entries()].sort(([a], [b]) => shortClub(a.split("|")[1]).localeCompare(shortClub(b.split("|")[1])) || a.localeCompare(b));
    for (const [k, list] of order) {
      const [trainer, club] = k.split("|");
      list.sort((a, b) => sessionDay(a).localeCompare(sessionDay(b)) || (parse12(a.start) - parse12(b.start)));
      const rep = reportFor(trainer);
      if (rep && rep.unlogged !== listCount(trainer) && !needs.some((n) => n.startsWith(`${trainer} `))) needs.push(`${trainer} (${shortClub(club)}): payroll report shows ${rep.unlogged} unlogged, found ${listCount(trainer)} ${TYPES.source.replace(/[\^$]/g, "")} bookings`);
      if (listCount(trainer) < LOGOFF_UNDER && (!rep || rep.unlogged < LOGOFF_UNDER)) { // counted across all their clubs
        for (const s of list) {
          if (!LIVE) { loggedOff.push({ ...s, result: "would log Show \"tf\"" }); continue; }
          const r = await cr.logBooking(s, 5, "tf").catch((e) => ({ ok: false, reason: `ClubReady refused it (${String(e.message).split("\n")[0]})` }));
          loggedOff.push({ ...s, result: r.ok ? "logged Show \"tf\"" : `not logged: ${r.reason}` });
          if (!r.ok) needs.push(`${trainer} (${shortClub(club)}): ${s.client} ${mmdd(s)} ${s.start} couldn't be logged off: ${r.reason}`);
        }
        continue;
      }
      if (isTerminated(trainer)) {
        terminated.push(`${trainer} (${shortClub(club)}): terminated in ClubReady, so not texted. ${list.length} unlogged: ` +
          list.map((s) => `${s.client} ${mmdd(s)} ${s.start}`).join("; "));
        continue;
      }
      texts.push({ trainer, club: shortClub(club), sessions: list });
    }
    for (const r of diff) {
      if (r.unlogged > 0 && !listCount(`${r.first} ${r.last}`)) {
        needs.unshift(`${r.first} ${r.last} (${shortClub(r.location)}): payroll report shows ${r.unlogged} unlogged, but none are ${TYPES.source.replace(/[\^$]/g, "")} bookings on the club's Log Sessions list`);
      }
    }
    fs.writeFileSync(path.join(OUT, "logged-off.json"), JSON.stringify(loggedOff, null, 1));
    const offTrainers = new Set(loggedOff.map((s) => s.trainer + s.club)).size;
    log(`under ${LOGOFF_UNDER} sessions: ${offTrainers} trainers, ${loggedOff.length} sessions ${LIVE ? "logged off" : "to log off"} as completed (tf); ${texts.length} trainers get a text; ${terminated.length} terminated (not texted)`);

    // 5. The Unlogged Sessions doc (same layout the Unlogged Texts site reads).
    const day = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" });
    const md = [
      `# ${BRAND} Unlogged Sessions ${PERIOD_NAME}`, "",
      `One text message per trainer, ready to copy. Source: ClubReady Session Payroll ${FROM} to ${TO} (with unlogged sessions minus without) and each club's Log Sessions list. ` +
      `The ${offTrainers} trainers who had only 1 or 2 unlogged sessions were ${LIVE ? `logged off as completed (tf) on ${day}` : "to be logged off as completed (tf)"} and removed; ${texts.length} trainers remain below. ` +
      (terminated.length ? `Trainers ClubReady lists as terminated aren't texted; their sessions are under "Needs a look". ` : "") +
      `Client names are as shown in ClubReady, so some long names are cut off. Only ${TYPES.source.replace(/[\^$]/g, "")} bookings are counted (Fit Start and comp sessions left out).`, "",
      ...texts.flatMap((t) => {
        const one = t.sessions.length === 1;
        return [
          `## ${t.trainer} (${t.club}), ${t.sessions.length} session${one ? "" : "s"}`, "",
          `Hi ${firstName(t.trainer)}, This is ${SENDER} with USAPT. I hope you're having a great day. I am doing the exception logs for the last pay period and I noticed ${one ? "an unlogged session" : "some unlogged sessions"} on your schedule:`, "",
          ...t.sessions.flatMap((s) => [`${s.client} on ${mmdd(s)} at ${s.start}`, ""]),
          `Did ${one ? "this client show up for this session" : "these clients show up for these sessions"}? Thank you!`, "",
        ];
      }),
      "## Needs a look", "",
      ...results.filter((r) => r.status === "yellow").map((r) => `Exception log row ${r.row} (${r.trainer.trim()}, ${r.client.trim()}, ${r.date.trim()}, ${r.exception}): ${r.note}`).flatMap((l) => [l, ""]),
      ...terminated.flatMap((l) => [l, ""]),
      ...needs.flatMap((l) => [l, ""]),
    ].join("\n");
    fs.writeFileSync(path.join(OUT, "unlogged-sessions-doc.md"), md);
    fs.writeFileSync(path.join(OUT, "summary.json"), JSON.stringify({
      brand: BRAND, from: FROM, to: TO, periodName: PERIOD_NAME, live: LIVE,
      docTitle: `${BRAND} Unlogged Sessions ${PERIOD_NAME}`, diffTitle: `${BRAND} Payroll Differences ${PERIOD_NAME}`,
      green: results.filter((r) => r.status === "green").map((r) => r.row), yellow: results.filter((r) => r.status === "yellow").map((r) => r.row),
      loggedOff: loggedOff.length, texts: texts.length, terminated: terminated.length, needsALook: needs.length + terminated.length,
    }, null, 1));
    log(`wrote ${OUT}`);
  } finally {
    await cr.close();
  }
}

function parse12(t) {
  const m = String(t).match(/(\d+):(\d+)\s*(AM|PM)/i);
  return m ? (+m[1] % 12 + (/pm/i.test(m[3]) ? 12 : 0)) * 60 + +m[2] : 0;
}

main().catch((e) => { console.error(e); process.exit(1); });
