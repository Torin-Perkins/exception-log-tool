# USAPT exception-log plugin

Claude skills for closing out a pay period's PT exception logs in ClubReady, for GRIP and Elevate:

- **exception-log**: works the brand's exception-log sheet for a pay period. Each row is logged in ClubReady
  (Trainer Forgot `tf` and Computer Down `cd` as Show, No Show `ns` and Late Cancel `lc` as No Show) and colored
  green, or yellow with the reason when a person needs to look. It compares Session Payroll with and without
  unlogged sessions, logs off trainers with only 1-2 unlogged sessions, and writes the unlogged-session texts for
  everyone else. Ask *"run the GRIP exception log for 12/1-12/15"*.
- **unlogged-logoff**: logs off unlogged sessions by rule: everyone under some number of sessions, a whole club, or
  named trainers, and rewrites the texts for whoever is left. Ask *"log off anyone with less than 10 unlogged
  sessions and everyone at Hillsboro"* or *"log off Dannie's sessions"*.
- **exception-log-setup**: gets a computer ready (Node, libraries, ClubReady login).

**Terminated trainers are left out of the texts.** Each run reads ClubReady's staff list; a trainer whose records
there are all "Terminated" gets no text, and their sessions are listed under "Needs a look" instead.

Every run is a dry run first. Nothing changes in ClubReady until you say to go live.

## Getting started (teammates)

You need the **Claude desktop app**, your ClubReady corporate login, and the **Google Sheets** and **Google Drive**
connectors signed in with the work account that can open the exception-log sheets.

1. Get **usapt-exception-log.zip** from Torin. Don't unzip it.
2. In the Claude desktop app: **Customize → Plugins → Add → Upload plugin**, and pick the zip.
3. Switch to **Code** and pick a folder to work in (for example Documents). Run results are saved there, in
   `exception-logs`.
4. Type **set up the exception log**. Claude installs what's missing (it asks first) and opens a small login file.
   If you already use the USAPT ClubReady plugin, your login is already there.
5. Then ask: *"run the Elevate exception log for 12/1-12/15"*.

Never type a password into the chat. The login file stays on your computer (`~/.usapt/clubready.env`).

## Making the zip (maintainer)

Bump `version` in `.claude-plugin/plugin.json`, then run `python3 build_zip.py`. It writes
`dist/usapt-exception-log.zip` (not committed).

## Install from GitHub (Claude Code)

For someone with access to this repository:

```
/plugin install usapt-exception-log --marketplace Torin-Perkins/exception-log-tool
```

Then type *set up the exception log*: it installs the libraries and the browser. `scripts/PIPELINE.md` has the details of
each step and the command-line options.
