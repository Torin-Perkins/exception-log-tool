#!/usr/bin/env node
// Logs off every unlogged booking of one type in a pay period as Show with a note (default "tf").
//
//   node logoff-all.js --brand GRIP --period 2026-11-16:2026-11-30 [--types "^personal training"] [--note tf] [--live]
//
// Without --live it only lists what it would log. Results go to <out>/<Brand>-logoff-<from>_<to>.json (--out, or ./exception-logs).
const fs = require("fs");
const path = require("path");
const { ClubReady, outRoot } = require("./clubready");
const { sessionDay } = require("./match");

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
  if (a.startsWith("--")) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : true]);
  return acc;
}, []));
const BRAND = String(args.brand || "").toUpperCase();
const [FROM, TO] = String(args.period || "").split(":");
if (!BRAND || !FROM || !TO) {
  console.error("usage: node logoff-all.js --brand GRIP|ELEVATE --period YYYY-MM-DD:YYYY-MM-DD [--types regex] [--note tf] [--live]");
  process.exit(2);
}
const TYPES = new RegExp(args.types || "^personal training", "i");
const NOTE = args.note || "tf";
const LIVE = args.live === true;

(async () => {
  fs.mkdirSync(outRoot(args), { recursive: true });
  const out = path.join(outRoot(args), `${BRAND}-logoff-${FROM}_${TO}.json`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const cr = await new ClubReady(BRAND).login();
  const done = [];
  const skippedTypes = {};
  try {
    for (const club of await cr.clubs()) {
      const list = (await cr.unlogged(club)).filter((s) => { const d = sessionDay(s); return d >= FROM && d <= TO; });
      for (const s of list) {
        if (!TYPES.test(s.type)) { skippedTypes[s.type] = (skippedTypes[s.type] || 0) + 1; continue; }
        const r = LIVE ? await cr.logBooking(s, 5, NOTE) : { ok: true, reason: "dry run" };
        done.push({ ...s, ok: r.ok, reason: r.reason });
      }
      const n = done.filter((s) => s.clubId === club.id).length;
      if (n) console.log(`${club.name}: ${n} ${LIVE ? "logged" : "to log"}`);
      fs.writeFileSync(out, JSON.stringify({ brand: BRAND, from: FROM, to: TO, live: LIVE, note: NOTE, skippedTypes, sessions: done }, null, 1));
    }
  } finally {
    await cr.close();
  }
  const ok = done.filter((s) => s.ok).length;
  console.log(`${BRAND} ${FROM} to ${TO}: ${ok} of ${done.length} ${LIVE ? "logged as Show" : "would be logged"} "${NOTE}"; other types left alone: ${JSON.stringify(skippedTypes)}`);
  for (const s of done.filter((x) => !x.ok)) console.log(`NOT LOGGED: ${s.club} ${s.client} ${s.date} ${s.start} with ${s.trainer}: ${s.reason}`);
})().catch((e) => { console.error(e); process.exit(1); });
