---
name: exception-log-setup
description: Set up the USAPT exception-log plugin on this computer, step by step, for someone who isn't technical - checks Node, installs the libraries and browser, opens the ClubReady login file for them to fill in, and tests each login. Use for "set up the exception log", "set up the exception-log plugin", "my ClubReady login isn't working", or whenever an exception-log or log-off run reports missing libraries or no login.
---

# Exception-log setup

Walk the person through this one step at a time, in plain words. You run every command yourself. The scripts are in
`${CLAUDE_PLUGIN_ROOT}/scripts/` (two folders up from this file, if that variable isn't set); call that folder
SCRIPTS and the folder above it PLUGIN.

## 1. Node

`node --version` must print v18 or later. If it doesn't, ask before installing anything, then:
- **Windows:** `winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements`
  (a new install isn't on the PATH of an already-open window: open a new one).
- **Mac:** send them to https://nodejs.org/ to download and run the LTS installer.

## 2. Libraries and browser

Run `node "SCRIPTS/setup.js" --libs`. If it says something is missing, run the command it prints:
`npm install --prefix "PLUGIN"`, then `npx --prefix "PLUGIN" playwright install chromium`, and check again.
A plugin update replaces the plugin folder, so this step may be needed again after one.

## 3. Logins

The plugin reads the same login file as the USAPT ClubReady plugin, `~/.usapt/clubready.env`. If they already use
that plugin, skip to step 4.

Run `node "SCRIPTS/setup.js" --init`. It creates the file (readable only by them) and opens it in Notepad or
TextEdit. Tell them:

> A small text file just opened. After each `=` sign, type your ClubReady user name and password for each brand you
> work (GRIP, Elevate), with no spaces. Leave the others blank. Save the file (Ctrl+S, or Cmd+S on a Mac), close
> it, and tell me when you're done.

**Never ask for a password in the chat, and never read, print or edit that file yourself.** If they paste a password
into the chat anyway, tell them to change it in ClubReady and put the new one in the file.

## 4. Check

Run `node "SCRIPTS/setup.js" --check`. It tries each login without showing a password.
- "login works": they're set. They can now say *"run the GRIP exception log for 12/1-12/15"*.
- "login FAILED": wrong user name or password. Run `--init` again (it reopens the same file), then `--check`.
- "couldn't reach ClubReady": an internet or ClubReady problem, not their login. Try again in a few minutes.

## Google

Reading and coloring the exception-log sheets and saving the docs needs the **Google Sheets** and **Google Drive**
connectors in Claude, signed in with the work Google account that can open the exception-log sheets. If those tools
aren't available, tell them to connect them in Claude's settings (Connectors).
