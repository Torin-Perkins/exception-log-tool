# Exception-log pipeline

Works one brand's exception log (the "<Brand> PT exception log (Responses)" sheet) for one pay period in ClubReady.

1. **Log the exceptions.** Every row in the pay period is matched to the trainer's unlogged ClubReady booking
   (client name, date, trainer, club; the time breaks ties, AM/PM swaps included) and logged off with a
   staff-only note:

   | Exception | ClubReady status | Note |
   | --- | --- | --- |
   | Trainer Forgot | Show (completed) | `tf` |
   | Computer Down | Show (completed) | `cd` |
   | No Show | No Show | `ns` |
   | Late Cancel | No Show | `lc` |

   A row that's logged goes **green**. A row that can't be done safely goes **yellow** with the reason: no unlogged
   booking (usually already logged by the club), more than one booking it could be, an unreadable date, or a
   mixed exception like "No show, Late Cancel".
2. **Compare payroll.** Runs Session Payroll (report 166, all clubs) with and without "Include Sessions Not Yet
   Logged" and saves the per-trainer difference (`payroll-differences.csv`).
3. **Log off small cases.** Trainers left with 1 or 2 unlogged Personal Training bookings are logged off as
   completed (Show, `tf`). Fit Start and comp sessions are left alone.
4. **Texts for the rest.** Everyone with 3 or more gets a section in `unlogged-sessions-doc.md`, in the same layout
   the Unlogged Texts site reads (`<Brand> Unlogged Sessions <period>`), with a "Needs a look" list at the end.
   Trainers ClubReady's staff list shows as terminated (Employee Type "Terminated Employee" / "Terminated Staff",
   and no current record under the same name) get no text: their sessions go under "Needs a look" instead.

## Run

```bash
node run.js --brand Elevate --sheet sheet.json            # dry run: changes nothing in ClubReady
node run.js --brand Elevate --sheet sheet.json --live     # logs the bookings
node logoff-selected.js --brand GRIP --period 2026-12-01:2026-12-15 --under 10 [--clubs hillsboro] [--trainers name] [--live]
```

Logins come from the first of `$CLUBREADY_ENV`, `pipeline/.env` in the repository, or `~/.usapt/clubready.env`
(the USAPT ClubReady plugin's file; `clubready.env.example` shows the layout). Never commit one.

- `--sheet` is the Master tab's values from row 1 as JSON: `{"firstRow": 1, "values": [[...], ...], "doneRows": [rows already green]}`.
- `--period 2026-11-16:2026-11-30` picks the pay period. By default it's the current one, or the one before it
  during the first 5 days of a period (while it's being closed out).
- Output goes to `<out>/<Brand>-<from>_<to>/`, where `<out>` is `--out`, `$EXCEPTION_LOG_OUT` or `./exception-logs`
  in the folder you run from (never committed): `sheet-results.json` (row colors),
  `payroll-differences.csv`, `logged-off.json`, `unlogged-sessions-doc.md`, `run.log`.

Needs Node with the libraries in `../package.json` (Playwright with Chromium, and `xlsx` for the staff list). ClubReady is reached at `grippt.clubready.com` (login), `app.clubready.com`
and `reports.clubready.com`.

## Limits

- ClubReady's Log Sessions list shows at most 500 bookings per club, oldest first. Clubs over that are re-read one
  trainer at a time, but bookings of staff no longer on the club's staff list can't be read that way; the
  payroll comparison catches any of those in the pay period and lists them under "Needs a look".
- Opening each club takes a fresh login (ClubReady has no way back to the corporate area), so a full run of
  ~50 clubs takes about 7 minutes.
