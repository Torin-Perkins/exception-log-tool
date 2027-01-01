// ClubReady client for the exception-log pipeline. Logs in with a brand's corporate login, then talks
// to the same endpoints the ClubReady web pages use. Reading is always safe; the only writes are
// logBooking() / relogBooking() (mark one past booking Show or No Show with a note), which the scripts call only
// with --live.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { chromium } = require("playwright");

const LOGIN_URL = "https://grippt.clubready.com/";
const APP = "https://app.clubready.com";
const NOISE = /userpilot|msecnd|livechatinc|logrocket|chartbeat|googletag|google-analytics|fonts\.g/;

// Logins are read from the first of these that exists: $CLUBREADY_ENV, pipeline/.env in this repository,
// then ~/.usapt/clubready.env, the same file the USAPT ClubReady plugin uses.
const HOME_ENV = path.join(os.homedir(), ".usapt", "clubready.env");
function envFile() {
  return [process.env.CLUBREADY_ENV, path.join(__dirname, "..", "..", "pipeline", ".env"), HOME_ENV]
    .find((f) => f && fs.existsSync(f)) || HOME_ENV;
}

/** Where results go: --out, $EXCEPTION_LOG_OUT, or ./exception-logs in the folder the script is run from. */
function outRoot(args = {}) {
  return path.resolve(typeof args.out === "string" ? args.out : process.env.EXCEPTION_LOG_OUT || "exception-logs");
}

function loadEnv(file = envFile()) {
  const env = {};
  if (!fs.existsSync(file)) return env;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2];
  }
  return env;
}

const decode = (s) => String(s || "")
  .replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;/g, "'")
  .replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();

class ClubReady {
  constructor(brand) {
    this.brand = brand.toUpperCase();
    this.store = null;
  }

  async login() {
    const env = { ...loadEnv(), ...process.env };
    const user = env[`${this.brand}_USER`], pw = env[`${this.brand}_PASSWORD`];
    if (!user || !pw) throw new Error(`Missing ${this.brand}_USER / ${this.brand}_PASSWORD in ${envFile()}`);
    this.creds = { user, pw };
    this.browser = this.browser || await chromium.launch();
    if (this.ctx) await this.ctx.close();
    this.store = null;
    this.ctx = await this.browser.newContext({ viewport: { width: 1400, height: 1000 } });
    await this.ctx.route(NOISE, (r) => r.abort());
    this.page = await this.ctx.newPage();
    await this.page.goto(LOGIN_URL, { waitUntil: "networkidle" });
    await this.page.fill("#uid", this.creds.user);
    await this.page.fill("#pw", this.creds.pw);
    await Promise.all([this.page.waitForURL(/app\.clubready\.com\/chain/, { timeout: 60000 }), this.page.click("input[name=Submit]")]);
    return this;
  }

  async close() {
    if (this.browser) await this.browser.close();
  }

  // Requests go through the logged-in page (same origin, same cookies, same network path as a person's browser).
  async get(url) {
    return this.again(() => this.fetch(url, null));
  }

  async post(url, form) {
    return this.again(() => this.fetch(url, new URLSearchParams(form).toString()));
  }

  /** ClubReady ends a login after a while (a big brand's run outlasts it) and then answers 401. Log in again,
   *  reopen the club we were in, and try once more. A 401 means the request did nothing, so a retry is safe. */
  async again(request) {
    try {
      return await request();
    } catch (e) {
      if (!/HTTP 401/.test(String(e.message))) throw e;
      const store = this.store;
      await this.login();
      if (store != null) await this.openClub(store);
      return request();
    }
  }

  async fetch(url, body, frame = this.page) {
    const res = await frame.evaluate(async ([u, b]) => {
      const r = await fetch(u, b == null ? { credentials: "include" } : {
        method: "POST", credentials: "include", body: b,
        headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest" },
      });
      return { status: r.status, text: await r.text() };
    }, [url, body]);
    if (res.status >= 400) throw new Error(`${body == null ? "GET" : "POST"} ${url}: HTTP ${res.status}`);
    return res.text;
  }

  /** Everyone on the brand's staff list (the corporate Staff Lookup's "export all"):
   *  [{userId, first, last, location, type, terminated}]. ClubReady marks people who've left with an Employee Type
   *  like "Terminated Employee" or "Terminated Staff". Call it before opening a club: it's a corporate page. */
  async staff() {
    if (this.store != null) await this.login();
    const b64 = await this.page.evaluate(async (u) => {
      const r = await fetch(u, { credentials: "include" });
      const buf = new Uint8Array(await r.arrayBuffer());
      let s = "";
      for (let i = 0; i < buf.length; i += 32768) s += String.fromCharCode.apply(null, buf.subarray(i, i + 32768));
      return btoa(s);
    }, `${APP}/chain/excel_employeelist.asp?divisionId=&districtId=&searchText=&userType=&adminTypeId=&storeId=&otherFilters=&strictUserType=&recordCount=100000`);
    const XLSX = require("xlsx");
    const wb = XLSX.read(Buffer.from(b64, "base64"), { type: "buffer" });
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: "" });
    const head = rows.findIndex((r) => r.map((c) => String(c).trim()).includes("FirstName"));
    if (head < 0) throw new Error("ClubReady's staff list export wasn't in the expected layout");
    const col = (name) => rows[head].map((c) => String(c).trim()).indexOf(name);
    const [u, f, l, loc, t] = ["UserID", "FirstName", "LastName", "Location", "Employee Type"].map(col);
    return rows.slice(head + 1).filter((r) => String(r[f]).trim() || String(r[l]).trim()).map((r) => ({
      userId: String(r[u]).trim(), first: String(r[f]).trim(), last: String(r[l]).trim(),
      location: String(r[loc]).trim(), type: String(r[t]).trim(), terminated: /terminated/i.test(String(r[t])),
    }));
  }

  /** [{id, name, area}] for every club this login can open. */
  async clubs() {
    // The club list is drawn by the page's scripts, so read it from the rendered page.
    await this.page.goto(`${APP}/chain/index.asp`, { waitUntil: "networkidle" });
    await this.page.waitForSelector("table[id^=store_]", { timeout: 60000 });
    const html = await this.page.content();
    this.store = null;
    const out = [];
    const re = /<table id="store_(\d+)"[\s\S]*?class="clubtext">([\s\S]*?)<br>\s*<span[^>]*>([\s\S]*?)<\/span>/g;
    for (let m; (m = re.exec(html));) out.push({ id: +m[1], name: decode(m[2]).replace(/,\s*[A-Z]{2}$/, ""), area: decode(m[3]) });
    return out;
  }

  async openClub(id) {
    if (this.store === id) return;
    // A club can only be opened from the corporate area, and there's no way back to it from inside a
    // club, so each club after the first starts from a fresh login. It must be a real page navigation.
    if (this.store != null) await this.login();
    await this.page.goto(`${APP}/Security/ChainLoginAsClub?NewStoreID=${id}`, { waitUntil: "domcontentloaded", timeout: 60000 });
    if (!(await this.page.content()).includes(`Logout?S=${id}&`)) throw new Error(`Couldn't open club ${id} in ClubReady`);
    this.store = id;
  }

  /** Every past booking at the club still awaiting logging: [{bid, date, time, start, client, type, trainer}].
   *  ClubReady lists at most 500 (oldest first), so a club over that is read again one trainer at a time.
   *  `missing` counts bookings ClubReady says exist but that no list showed. */
  async unlogged(club) {
    await this.openClub(club.id);
    const list = async (uf) => {
      const html = await this.post("/admin/ajax_logsessionlist.asp", { uf, r: String(Math.floor(Math.random() * 999999)) });
      return { rows: parseSessionList(html, club), total: +((html.match(/thecount'\)\.innerHTML = '(\d+)'/) || [])[1] || 0) };
    };
    const all = await list("A");
    let rows = all.rows;
    if (all.rows.length < all.total) {
      const page = await this.get("/admin/logsessionslist.asp");
      const seen = new Map(rows.map((r) => [r.bid, r]));
      for (const [, uid] of page.matchAll(/<option value="(\d+)"/g)) {
        for (const r of (await list(uid)).rows) seen.set(r.bid, r);
      }
      rows = [...seen.values()];
    }
    rows.missing = Math.max(0, all.total - rows.length);
    return rows;
  }

  /** Logs a past booking off: status 5 = Show (completed), 6 = No Show. The note is staff-only. */
  async logBooking(session, status, note) {
    if (![5, 6].includes(status)) throw new Error(`bad status ${status}`);
    await this.openClub(session.clubId);
    const dlg = await this.get(`/common/scheduling/ajax_logthebooking.asp?bid=${session.bid}`);
    if (!/has not yet been logged/i.test(dlg)) return { ok: false, reason: "already logged" };
    const subject = (dlg.match(/id="subject"[\s\S]*?value="([^"]*)"/) || [])[1] || `Booking #${session.bid} Note`;
    // ClubReady sometimes answers a save with a server error. Check the booking after each try (the save can
    // go through anyway), wait and try once more, and report it as not logged rather than stopping the run.
    let res = "";
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        res = await this.post("/common/scheduling/ajax_dologbooking.asp", {
          newstatus: String(status), thenote: note, classify: "2", subject, bid: String(session.bid),
          makeinv: "1", invoiceprice: "", gopos: "0", r: String(Math.floor(Math.random() * 999999)),
        });
      } catch (e) {
        res = String(e.message || e);
      }
      const check = await this.get(`/common/scheduling/ajax_logthebooking.asp?bid=${session.bid}`);
      if (!/has not yet been logged/i.test(check)) return { ok: true, reason: "" };
      if (attempt === 1) await new Promise((r) => setTimeout(r, 5000));
    }
    return { ok: false, reason: `ClubReady did not log it: ${decode(res).slice(0, 200)}` };
  }

  /** Changes the status of a booking that is already logged (ClubReady lets staff change it later) and
   *  checks the dialog shows the new status afterwards. */
  async relogBooking(session, status, note) {
    if (![5, 6].includes(status)) throw new Error(`bad status ${status}`);
    await this.openClub(session.clubId);
    const dlg = await this.get(`/common/scheduling/ajax_logthebooking.asp?bid=${session.bid}`);
    if (/has not yet been logged/i.test(dlg)) return this.logBooking(session, status, note);
    const subject = (dlg.match(/id="subject"[\s\S]*?value="([^"]*)"/) || [])[1] || `Booking #${session.bid} Note`;
    const res = await this.post("/common/scheduling/ajax_dologbooking.asp", {
      newstatus: String(status), thenote: note, classify: "2", subject, bid: String(session.bid),
      makeinv: "1", invoiceprice: "", gopos: "0", r: String(Math.floor(Math.random() * 999999)),
    });
    const check = await this.get(`/common/scheduling/ajax_logthebooking.asp?bid=${session.bid}`);
    const text = check.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    const shown = (text.match(/Booking #\d+\s+(NO SHOW|COMPLETED|SHOWED|SHOW)\b/i) || [])[1] || "";
    const ok = status === 6 ? /no show/i.test(shown) : /^(completed|showed|show)$/i.test(shown);
    return { ok, reason: ok ? "" : `status now "${shown}": ${decode(res).slice(0, 200)}` };
  }

  /** Session Payroll summary (report 166) rows for all clubs, with or without unlogged sessions. */
  async sessionPayroll(from, to, includeNotLogged) {
    if (this.store != null) await this.login(); // reports run from the corporate area
    const p = this.page;
    await p.goto(`${APP}/Reporting/ReportViewer`, { waitUntil: "networkidle" });
    await p.evaluate(() => loadReportParams(166, 4, "")); // eslint-disable-line no-undef
    await p.waitForSelector("#fromdate", { state: "attached", timeout: 30000 });
    await p.waitForTimeout(1500);
    await p.evaluate(([f, t, nl]) => {
      document.getElementById("fromdate").value = f;
      document.getElementById("todate").value = t;
      const box = document.querySelector("input[name=NotLogged]");
      if (box && box.checked !== nl) box.click();
    }, [from, to, includeNotLogged]);
    await p.click("input[id^=showReport-]");
    const frame = await waitFor(() => p.frames().find((f) => /reports\.clubready\.com\/reports\/reportviewer/i.test(f.url())), 90000);
    const base = await waitFor(async () => {
      const m = (await frame.content().catch(() => "")).match(/"ExportUrlBase":"([^"]+)"/);
      return m && m[1].replace(/\\u0026/g, "&");
    }, 120000);
    const csv = await this.fetch(`${base}CSV`, null, frame);
    await p.goto(`${APP}/chain/index.asp`, { waitUntil: "domcontentloaded" });
    this.store = null;
    return parsePayrollCsv(csv);
  }
}

function parseSessionList(html, club) {
  const rows = [];
  for (const m of html.matchAll(/<tr[^>]*>\s*<td[^>]*>\s*<div[^>]*>\s*<a href="javascript:logbooking\((\d+)\)">[\s\S]*?<\/tr>/g)) {
    const cells = [...m[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => decode(c[1]));
    const [, date, time, client, type] = cells;
    const t = (type || "").match(/^(.*?)\s+With\s+(.+)$/i);
    rows.push({
      bid: +m[1], club: club.name, clubId: club.id, date, time, start: (time || "").split(" - ")[0],
      client, type: t ? t[1] : type, trainer: t ? t[2] : "",
    });
  }
  return rows;
}

async function waitFor(fn, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("timed out waiting for ClubReady");
}

function csvLine(line) {
  const out = [];
  let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === ",") { out.push(cur); cur = ""; } else cur += c;
  }
  out.push(cur);
  return out;
}

/** SSRS CSV export -> [{first, last, userId, location, type, sessions, payroll}], one row per trainer per club.
 *  The export repeats its table, so only the first copy is read. */
function parsePayrollCsv(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean).map(csvLine);
  const h = lines.findIndex((r) => r.includes("UserID") && r.includes("TotalSessions"));
  if (h < 0) throw new Error("report CSV: no header row");
  const head = lines[h], col = (n) => head.indexOf(n);
  const ix = { first: col("EmployeeName"), last: col("Last_Name"), id: col("UserID"), loc: col("LocationName"), type: col("AdminType"), n: col("TotalSessions"), pay: col("TotalPayroll") };
  const rows = [];
  for (const r of lines.slice(h + 1)) {
    if (r.includes("UserID")) break;
    if (!/^\d+$/.test(r[ix.id] || "")) continue;
    rows.push({ first: r[ix.first], last: r[ix.last], userId: r[ix.id], location: r[ix.loc], type: r[ix.type], sessions: +r[ix.n] || 0, payroll: r[ix.pay] || "" });
  }
  return rows;
}

module.exports = { ClubReady, loadEnv, envFile, outRoot, parsePayrollCsv, HOME_ENV };
