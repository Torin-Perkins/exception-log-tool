#!/usr/bin/env node
// Logs off the unlogged personal training bookings of some trainers in a pay period and writes texts for the rest.
// A trainer is logged off when their unlogged count across all clubs is under --under, or when any of
// their bookings is at a club matching --clubs (only those bookings). Each booking is logged Show "tf"
// unless --overrides (JSON {bid: "tf"|"cd"|"ns"|"lc"}) gives another code, e.g. from an exception row.
// A booking named in --overrides is logged with that code even if its trainer would otherwise get a text.
//
//   node logoff-selected.js --brand GRIP --period 2026-12-01:2026-12-15 --under 10 [--clubs hillsboro]
//        [--overrides file.json] [--trainers regex] [--scan club-regex] [--tag name] [--sender Torin] [--live]
// --trainers logs every booking of the matching trainers; --scan reads only the matching clubs; --tag names the output folder.
//
// Without --live it only lists what it would log. Results go to <out>/<BRAND>-selected-<from>_<to>/ (--out, or
// ./exception-logs). Trainers ClubReady lists as terminated get no text: they're listed at the end of the doc.
const fs = require("fs");
const path = require("path");
const { ClubReady, outRoot } = require("./clubready");
const { CODES, sessionDay, terminatedCheck } = require("./match");

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
  if (a.startsWith("--")) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : true]);
  return acc;
}, []));
const BRAND = String(args.brand || "").toUpperCase();
const [FROM, TO] = String(args.period || "").split(":");
if (!BRAND || !FROM || !TO) {
  console.error("usage: node logoff-selected.js --brand GRIP --period YYYY-MM-DD:YYYY-MM-DD --under 10 [--clubs regex] [--overrides file.json] [--live]");
  process.exit(2);
}
const UNDER = +(args.under || 3);
const CLUBS = args.clubs ? new RegExp(args.clubs, "i") : null;
const TYPES = new RegExp(args.types || "^personal training", "i");
const TRAINERS = args.trainers ? new RegExp(args.trainers, "i") : null;
const SCAN = args.scan ? new RegExp(args.scan, "i") : null;
const OVERRIDES = args.overrides ? JSON.parse(fs.readFileSync(args.overrides, "utf8")) : {};
const SENDER = args.sender || "Torin";
const LIVE = args.live === true;
const OUT = path.join(outRoot(args), `${BRAND}-selected-${FROM}_${TO}${args.tag ? `-${args.tag}` : ""}`);
fs.mkdirSync(OUT, { recursive: true });

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const PERIOD_NAME = `${MON[+FROM.slice(5, 7) - 1]} ${+FROM.slice(8)}-${+TO.slice(8)}`;
const shortClub = (name) => String(name || "").replace(/^.*?\bat\b.*? - /i, "");
const firstName = (n) => { const w = String(n).trim().split(/\s+/)[0] || ""; return w.charAt(0).toUpperCase() + w.slice(1); };
const mmdd = (s) => { const [m, d] = s.date.split("/"); return `${m.padStart(2, "0")}/${d.padStart(2, "0")}`; };
const key = (n) => String(n).trim().toLowerCase().replace(/\s+/g, " ");

(async () => {
  const cr = await new ClubReady(BRAND).login();
  const sessions = [];
  try {
    const isTerminated = terminatedCheck(await cr.staff());
    for (const club of (await cr.clubs()).filter((c) => !SCAN || SCAN.test(c.name))) {
      const list = await cr.unlogged(club);
      sessions.push(...list.filter((s) => { const d = sessionDay(s); return d >= FROM && d <= TO && TYPES.test(s.type); }));
    }
    const count = new Map();
    for (const s of sessions) count.set(key(s.trainer), (count.get(key(s.trainer)) || 0) + 1);
    const toLog = sessions.filter((s) => count.get(key(s.trainer)) < UNDER || (CLUBS && CLUBS.test(shortClub(s.club))) || (TRAINERS && TRAINERS.test(s.trainer)) || OVERRIDES[s.bid]);
    const rest = sessions.filter((s) => !toLog.includes(s));

    fs.writeFileSync(path.join(OUT, "texted.json"), JSON.stringify(rest, null, 1));
    const done = [];
    for (const s of toLog) {
      const code = OVERRIDES[s.bid] || "tf";
      const r = LIVE ? await cr.logBooking(s, CODES[code].status, code).catch((e) => ({ ok: false, reason: `ClubReady refused it (${String(e.message).split("\n")[0]})` })) : { ok: true, reason: "dry run" };
      done.push({ ...s, code, ok: r.ok, reason: r.reason });
      fs.writeFileSync(path.join(OUT, "logged-off.json"), JSON.stringify(done, null, 1));
    }

    // Texts for everyone left, one per trainer per club, same format as the exception-log run.
    const groups = new Map();
    for (const s of rest) {
      const k = `${key(s.trainer)}|${shortClub(s.club)}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(s);
    }
    const gone = rest.filter((s) => isTerminated(s.trainer));
    for (const [k, list] of [...groups]) if (isTerminated(list[0].trainer)) groups.delete(k);
    const trainers = new Set(rest.filter((s) => !gone.includes(s)).map((s) => key(s.trainer)));
    const loggedTrainers = new Set(toLog.map((s) => key(s.trainer)));
    let md = `# ${BRAND === "GRIP" ? "GRIP" : BRAND.charAt(0) + BRAND.slice(1).toLowerCase()} Unlogged Sessions ${PERIOD_NAME}\n\n`;
    md += `One text message per trainer, ready to copy. Source: each club's Log Sessions list, personal training bookings ${FROM} to ${TO}. `;
    md += `Trainers with fewer than ${UNDER} unlogged sessions across all clubs${CLUBS ? `, and every session at ${args.clubs}` : ""}, were logged off (${loggedTrainers.size} trainers, ${done.filter((d) => d.ok).length} sessions) and are not below; ${trainers.size} trainers remain.\n`;
    for (const [, list] of [...groups].sort((a, b) => shortClub(a[1][0].club).localeCompare(shortClub(b[1][0].club)))) {
      const t = list[0].trainer, one = list.length === 1;
      md += `\n## ${t} (${shortClub(list[0].club)}), ${list.length} session${one ? "" : "s"}\n\n`;
      md += `Hi ${firstName(t)}, This is ${SENDER} with USAPT. I hope you're having a great day. I am doing the exception logs for the last pay period and I noticed ${one ? "an unlogged session" : "some unlogged sessions"} on your schedule:\n\n`;
      for (const s of list) md += `${s.client} on ${mmdd(s)} at ${s.start}\n\n`;
      md += `Did ${one ? "this client show up for this session" : "these clients show up for these sessions"}? Thank you!\n`;
    }
    if (gone.length) {
      const byGone = new Map();
      for (const s of gone) {
        const k = `${s.trainer} (${shortClub(s.club)})`;
        if (!byGone.has(k)) byGone.set(k, []);
        byGone.get(k).push(s);
      }
      md += `\n## Needs a look\n\n`;
      for (const [k, list] of byGone) md += `${k}: terminated in ClubReady, so not texted. ${list.length} unlogged: ${list.map((s) => `${s.client} ${mmdd(s)} ${s.start}`).join("; ")}\n\n`;
    }
    fs.writeFileSync(path.join(OUT, "unlogged-sessions-doc.md"), md);
    const failed = done.filter((d) => !d.ok);
    console.log(`${BRAND} ${FROM} to ${TO}: ${sessions.length} unlogged PT bookings; ${done.length - failed.length} of ${done.length} ${LIVE ? "logged" : "would be logged"} (${loggedTrainers.size} trainers); texts for ${trainers.size} trainers (${rest.length - gone.length} sessions); ${new Set(gone.map((s) => key(s.trainer))).size} terminated trainers not texted (${gone.length} sessions)`);
    for (const d of failed) console.log(`NOT LOGGED: ${shortClub(d.club)} ${d.client} ${d.date} ${d.start} with ${d.trainer}: ${d.reason}`);
  } finally {
    await cr.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
