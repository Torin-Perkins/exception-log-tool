---
name: unlogged-logoff
description: Log off a USAPT brand's unlogged personal training sessions in ClubReady for a pay period - everyone under some number of sessions, everyone at named clubs, or named trainers - as Show "tf" (or another code from the exception log), and write the texts for whoever is left, leaving out terminated trainers. Also changes sessions already logged (for example late cancel to no show). Use for "log off anyone with less than 10", "log off everyone at Hillsboro", "log off Dannie's sessions", "mark the late cancels as ns".
---

# Log off unlogged sessions

Scripts: `${CLAUDE_PLUGIN_ROOT}/scripts/` (two folders up from this file); call it SCRIPTS. If anything reports
missing libraries or no login, follow the `exception-log-setup` skill.

## The command

```bash
node "SCRIPTS/logoff-selected.js" --brand GRIP --period 2026-12-01:2026-12-15 --under 10 \
  [--clubs "hillsboro"] [--trainers "dannie mckinnon|anthony clemons"] [--scan "pleasant hill|peachtree industrial"] \
  [--overrides overrides.json] [--tag name] [--sender <first name>] [--live]
```

A booking is logged when its trainer has fewer than `--under` unlogged PT sessions across all clubs, or its club
matches `--clubs`, or its trainer matches `--trainers`, or its booking id is in `--overrides`.
- `--under 0` turns the count rule off (for "just log off these trainers").
- `--scan` reads only the matching clubs: much faster when you know where the trainer works. Without it every club
  is read (10-30 minutes; run it in the background).
- `--overrides` is a JSON file `{"<booking id>": "ns"}` giving another code (`tf`, `cd`, `ns`, `lc`) for bookings an
  exception-log row explains. Build it from the exception rows for those trainers: a No Show or Late Cancel row for
  that client and date means that booking isn't a "tf". Everything else goes in as Show "tf".
- `--tag` keeps each run's output in its own folder (`exception-logs/<BRAND>-selected-<period>-<tag>/`), so a
  follow-up run doesn't overwrite the first one.

**Always dry run first** (no `--live`), show the person what would be logged (`logged-off.json`: trainer, club,
date, client, code), and go live only on their go-ahead. After a live run, every entry in `logged-off.json` should
have `ok: true`; report any that don't.

## Texts

Whoever isn't logged off gets a text in `unlogged-sessions-doc.md`, one per trainer per club. Trainers ClubReady
lists as terminated get no text; they're under "Needs a look" with their sessions. When the texts change, upload
the new doc as the `exception-log` skill describes (rename the old one "(superseded)") and tell the person who is
left. When nobody is left, rename the doc to say it's done, so no one texts from it by mistake.

## Changing a session already logged

`ClubReady.relogBooking({bid, clubId}, status, note)` in `SCRIPTS/clubready.js` changes a logged booking (status 5
Show, 6 No Show) and checks the new status. Use it for asks like "the late cancels should be ns": get the booking
ids from the run's `sheet-results.json` (`bid`) and each club's id from `clubs()`, dry-list them for the person,
then change them. Update the sheet's note column to match.

## Before logging

- A session that someone has logged since the last run won't be listed: if a trainer's count drops, check a few of
  their booking ids in ClubReady's log dialog before saying anything changed.
- Only personal training bookings are touched (`--types` changes that); Fit Start and comp sessions are left alone.
