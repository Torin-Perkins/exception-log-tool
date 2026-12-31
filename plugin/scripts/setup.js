#!/usr/bin/env node
// Setup for the exception-log plugin.
//
//   node setup.js --libs     # are the libraries and the browser there?
//   node setup.js --init     # create ~/.usapt/clubready.env (only you can read it) and open it to fill in
//   node setup.js --check    # try each brand's login; never prints a password
//
// The login file is the same one the USAPT ClubReady plugin uses, so someone with that plugin is already set up.
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const HOME_ENV = path.join(require("os").homedir(), ".usapt", "clubready.env");
const TEMPLATE = fs.readFileSync(path.join(__dirname, "clubready.env.example"), "utf8");
const arg = process.argv[2];

function libs() {
  const missing = ["playwright", "xlsx"].filter((m) => { try { require.resolve(m); return false; } catch { return true; } });
  if (missing.length) {
    console.log(`Missing libraries: ${missing.join(", ")}. Run: npm install --prefix "${path.join(__dirname, "..")}"`);
    return false;
  }
  const exe = require("playwright").chromium.executablePath();
  if (!fs.existsSync(exe)) {
    console.log(`The browser isn't installed. Run: npx --prefix "${path.join(__dirname, "..")}" playwright install chromium`);
    return false;
  }
  console.log("Libraries and browser are ready.");
  return true;
}

function init() {
  if (!fs.existsSync(HOME_ENV)) {
    fs.mkdirSync(path.dirname(HOME_ENV), { recursive: true });
    fs.writeFileSync(HOME_ENV, TEMPLATE, { mode: 0o600, flag: "wx" });
    console.log(`Created ${HOME_ENV}.`);
  } else {
    console.log(`${HOME_ENV} is already there.`);
  }
  const [cmd, args] = process.platform === "win32" ? ["notepad.exe", [HOME_ENV]]
    : process.platform === "darwin" ? ["open", ["-e", HOME_ENV]] : ["xdg-open", [HOME_ENV]];
  try {
    spawn(cmd, args, { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
    console.log("Opened it in your text editor: type each login after the = sign, then save and close it.");
  } catch {
    console.log("Open it in a text editor, type each login after the = sign, then save it.");
  }
}

async function check() {
  const { ClubReady, loadEnv, envFile } = require("./clubready");
  const env = { ...loadEnv(), ...process.env };
  let ok = 0;
  for (const brand of ["GRIP", "ELEVATE", "LIGHTHOUSE"]) {
    const user = env[`${brand}_USER`], pw = env[`${brand}_PASSWORD`];
    if (!user && !pw) { console.log(`${brand}: no login (skipped)`); continue; }
    if (!user || !pw) { console.log(`${brand}: the user name or the password is missing in ${envFile()}`); continue; }
    const cr = new ClubReady(brand);
    try {
      await cr.login();
      console.log(`${brand}: login works (${user})`);
      ok++;
    } catch (e) {
      console.log(/timeout|waitForURL/i.test(String(e))
        ? `${brand}: login FAILED for ${user}: check the user name and password`
        : `${brand}: couldn't reach ClubReady (${String(e.message || e).split("\n")[0]}): try again in a few minutes`);
    } finally {
      await cr.close();
    }
  }
  console.log(ok ? `${ok} brand(s) ready.` : `No working logins yet: fill in ${envFile()}, save it, and check again.`);
}

if (arg === "--libs") process.exit(libs() ? 0 : 1);
else if (arg === "--init") init();
else if (arg === "--check") check().catch((e) => { console.error(e.message); process.exit(1); });
else { console.error("usage: node setup.js --libs | --init | --check"); process.exit(2); }
