---
name: exception-log
description: Run a USAPT brand's PT exception log (GRIP or Elevate) for a pay period in ClubReady - logs each exception row (tf, cd, ns, lc), colors the sheet rows green or yellow, compares session payroll with and without unlogged sessions, logs off trainers with only 1-2 unlogged sessions, and writes the unlogged-session texts for the rest, leaving out terminated trainers. Use for "run the GRIP exception log", "do the Elevate exception log for 12/1-12/15", "close out the pay period", or "write the unlogged texts".
---

# Exception log

The scripts are in `${CLAUDE_PLUGIN_ROOT}/scripts/` (two folders up from this file, if that variable isn't set);
call it SCRIPTS. `SCRIPTS/PIPELINE.md` explains what each step does. If anything below reports missing libraries
or no login, follow the `exception-log-setup` skill first.

Run commands from the folder the person is working in: results go to `./exception-logs/<Brand>-<from>_<to>/`.
Each run opens every club in turn, so a brand takes 10-30 minutes: run it in the background, say roughly how long,
and give a short progress line when it finishes.

## The sheets

| Brand | Exception log | Tab |
| --- | --- | --- |
| GRIP | https://docs.google.com/spreadsheets/d/1-8GeqUu8Gjq90_7Q440nfo_lwAHI7p7eHnyJ5SPh-Ek | Master |
| Elevate | https://docs.google.com/spreadsheets/d/1zs4ZMyQfA7JbkB0pAGm8t_pfT0DzQRNnWjrlNX1nz1g | Master |

Use the Google Sheets connector. Pay periods are the 1st-15th and the 16th-end of the month (`--period
YYYY-MM-DD:YYYY-MM-DD`); without one the script picks the period being closed out.

## 1. Read the sheet

1. `get_spreadsheet` for the Master tab's `sheetId` and size. Read the header row (`Master!A1:Z1`).
2. Read the rows that can belong to the period: from a few rows before the first one submitted in the period
   (timestamps in column A) to the last row. The sheets are long; find the start with a narrow read of column A
   first rather than reading everything.
3. Write them to `sheet.json` in the working folder as `{"firstRow": S - 1, "values": [header, row S, row S+1, ...]}`
   where S is the first sheet row you read (the header sits at `firstRow`, so row numbers line up). Keep empty rows
   as `[]` so the numbering stays right. Add `"doneRows": [...]` for rows already colored green if the person says
   some are done.

## 2. Dry run, then live

```bash
node "SCRIPTS/run.js" --brand GRIP --sheet sheet.json --period 2026-12-01:2026-12-15 --sender <their first name>
```

The dry run changes nothing. Read `run.log` and `summary.json` and tell the person, briefly: how many rows will go
green and yellow, how many trainers will be logged off and how many texted, and how many were left out as
terminated. **Ask before going live.** Then run the same command with `--live`.

Live logging writes to ClubReady payroll. Only run `--live` on the person's go-ahead for that brand and period.

## 3. Color the sheet

From `sheet-results.json` (one entry per row: `row`, `status` green or yellow, `note`):
- Green `rgb(0.714, 0.843, 0.659)` for logged rows, yellow `rgb(1, 0.898, 0.6)` for rows a person must check.
  Color the form's columns only (A to the last form column), with `update_spreadsheet` `repeatCell` on the tab's
  `sheetId`.
- Write each row's `note` in the first column after the form's columns (GRIP: M, Elevate: N). If that column's
  header is empty, set it to "Exception tool note".
- Spot-check two or three rows afterwards: the client name in the row should match the note.

## 4. Save to Drive

With the Google Drive connector:
- `unlogged-sessions-doc.md` as a Google Doc titled `<Brand> Unlogged Sessions <Mon d-d>` (e.g. "GRIP Unlogged
  Sessions Dec 1-15"), `text/markdown`, in the **Unlogged Sessions** folder (search Drive for it). The Unlogged
  Texts site reads that folder, so keep the title and layout exactly.
- `payroll-differences.csv` as a Google Sheet titled `<Brand> Payroll Differences <Mon d-d>` (`text/csv`).
- The connector can't replace a doc's text. To update one, rename the old doc "... (superseded)" and upload the new
  one under the original title.
- Check each upload by searching for its title and reading the snippet.

## 5. Report

Tell the person the counts, the links, and what's under "Needs a look" (yellow rows, payroll mismatches, and
terminated trainers whose sessions are still unlogged). Then offer the follow-ups they usually want, using the
`unlogged-logoff` skill: log off everyone under some number of sessions, a whole club, or named trainers.

## Terminated trainers

Before reading the clubs, the scripts download ClubReady's staff list. A trainer whose matching staff records are
all "Terminated" gets no text; their sessions are listed under "Needs a look" and stay unlogged. Logging them off is
the person's call: offer `logoff-selected.js --trainers "<name>"`.

## Known limits

- A club whose Log Sessions list doesn't load is skipped without an error. If a total looks low next to the dry run
  or the payroll comparison, rerun for that club with `logoff-selected.js --scan "<club>"`.
- The staff-only note (tf, cd, ns, lc) is sent with each log, but ClubReady's log dialog shows "Notes (0)" for these
  bookings, so the note can't be checked from there. The status (Show or No Show) can.
