# A restock forecast that survives a closed tab

Can a shop with 320 units meet next month's demand? [Try it offline](#try-your-own-stock-level)
and reopen the answer in a new terminal. The shop runs short in **26,785
of 100,000** simulated months.

In the [full app](#try-it-locally) built on [Epic Stack](https://github.com/epicweb-dev/epic-stack),
save a request, stop the app and let a separate worker finish it. Sign back
in and recover the answer. That example starts with 300 units.

Already have a slow report? [Try your own TypeScript function](#try-your-own-typescript-function)
and read its saved answer after the caller exits.

## Try your own stock level

Already tried to save `monday`? [Check the original folder](#what-if-the-terminal-closed-before-i-got-the-answer)
before starting a new trial.

Download `restock-worker-v4.zip` and `SHA256SUMS` from the [restock worker
release][download] into an empty folder. Run `shasum -a 256 -c SHA256SUMS`
on macOS or `sha256sum -c SHA256SUMS` on Linux. Check for `OK` before
extracting the zip. The older `restock-worker-df96ec3b.zip` ignores
`--stock` and always checks 300 units.

Open the extracted `restock-worker` folder or use the current checkout.
With Node 22.24.0 or 24.24.0, try any whole number from 0 to 600.
No npm install, account or network access is needed for this check.
Want to keep your input and answer? [Save your chosen quantity](#keep-a-forecast-after-the-terminal-closes)
with the included helper instead. You can read the saved files offline.

```sh
node --experimental-strip-types tests/mocks/check-restart.mjs --stock 320
```

The same lookup as **Check local receipt** in the app finds the queued ID
without another submission. A worker finishes just that ID. With 320 units,
look for `"stock":320` and `"stockouts":26785`. That’s 22,630 fewer shortfalls
than with 300 units in the same simulation. This deletes its temporary queue.

## Check recovery without installing packages

Run both checks in the same folder. Use Node 24.24.0 if you also want to
try the [standalone worker](#run-the-forecast-with-a-local-worker).

```sh
node --experimental-strip-types --test tests/mocks/inventory-job.test.mjs &&
  node --experimental-strip-types tests/mocks/check-restart.mjs
```

The first command runs [the Primitive job][job] and checks the app's request
and response with a local HTTP stub. The [input schema](jobs/inventory.json)
sits beside the job. The second command runs the mock worker in a temporary
directory. Neither needs an install, account or network access.

Watch the process IDs change. The caller loses its first reply. A worker
finishes the forecast and a fresh caller recovers the same run. Changing the
quantity to 301 leaves the original answer intact.

Look for `Restart check passed`. To use the calculation in your own app, [try a
local Primitive worker](#run-the-forecast-with-a-local-worker) without setting
up Prisma or signing in.

## Try it locally

The web app needs the full checkout. If you downloaded the small zip,
[skip to the standalone worker](#run-the-forecast-with-a-local-worker).

Use a clean checkout on a private development machine with Node 22.24.0 and its
bundled npm 10.9.9. Use the supplied mock settings and synthetic data. No
Primitive account or project key is needed. From the root in a POSIX shell run

```sh
test ! -e .env && cp -n .env.example .env &&
  npm ci --ignore-scripts &&
  npx prisma migrate deploy &&
  npx prisma generate --sql &&
  npm run dev
```

1. Open the local URL printed by the server and select **Try a restock
   forecast**. Sign up at `/signup` with a sample address like
   `shop@example.com`. The dev terminal prints the mock verification email.
   Finish signup and select **Open your forecast** on the home page, or go
   straight to `/restock` if you're already signed in.
2. Leave **Units on hand** at 300 and select **Start forecast**. When you see
   **Request saved**, copy the worker command, including the ID after `--run`.
   Close the tab and stop the server with Ctrl+C.
3. Run the copied command in the same checkout to finish just this forecast.
   Restart the app with `npm run dev`.
4. As the same user, go to `/restock` and select **Check result**. Demand exceeded
   stock in **49,415 of 100,000** simulated months. Refreshing the page shows
   the saved answer. The same command now prints `already finished`.

**Did the worker finish?** If the terminal closed, check while the app is
stopped. In the copied command, change `--run` to `--check` and append the
original stock count. For the example above, replace `RUN_ID` with the ID
you copied.

```sh
node tests/mocks/restock-worker.ts --check RUN_ID 300
```

This only reads the local queue. If it prints `succeeded`, restart the app
with `npm run dev` and follow step 4. If it prints `queued`, use the original
command only if the previous worker stopped. On an error, check the original
directory, ID and quantity first.

Without an ID, `node tests/mocks/restock-worker.ts` processes the oldest
pending forecast across all local accounts. It prints `idle` if none remain.
If the worker reports a missing `.cache/restock.db`, stop. Run it from the
same checkout root as the app, with the original queue on the same disk.
Don't start another forecast to recreate the file. If you find
`restock.db-journal`, `restock.db-wal` or `restock.db-shm` without the
database, stop the app and worker. Keep the files together and find a
consistent backup before continuing.

To lose the reply on purpose, start the app with
`RESTOCK_LOSE_REPLY=true npm run dev` in a POSIX shell. Sign up as a different
local user and start a report. If the reply goes missing,
select **Check local receipt**. This reads the original mock queue and saves
the matching run ID in the app, even after the one-hour retry window closes.
Once you see **Request saved**, copy the command and finish steps 2–4.

If the service reports a conflict when starting a run, reopen `/restock`
with the same account. The app keeps the original request and stops offering
a retry. Ask the operator to check the existing run. In the mock app,
**Check local receipt** can still recover a matching run from the original
queue. An empty check leaves the conflict in place.

If you lost the reply and no match appears, verify the original checkout and
both databases.
**Retry the same request** can start work if the first request never arrived.
In the local app it checks for an existing receipt first. If the queue went
missing or was replaced, stop the app and worker, restore the original
`.cache/restock.db` and restart the app. Older requests without a queue ID
can only recover an existing match. **Check local receipt** never starts work
and is unavailable in hosted mode.

## Run the forecast with a local worker

On macOS or Linux, open a separate shell with Node 24.24+ on 24.x or 26.15.1+
on 26.x. Start in the extracted `restock-worker` folder or the checkout root.
Review [`forecast`][job] first. It runs with your local permissions.
Already saved `monday`? [Check it first](#what-if-the-terminal-closed-before-i-got-the-answer).

### Would 20 more units help?

With GitHub CLI, try another quantity without setting up the app. For a
fresh install, [review the extension](https://github.com/primitivesystemsdev/gh-first-worker/blob/13c222c701b9e6cfad5c9fc6094ea18b9a953a09/README.md#install)
and run `gh extension install primitivesystemsdev/gh-first-worker --pin v1.19.0`.
Already have v1.19.0? Run the comparison offline.

```sh
printf '%s' '{"stock":320}' | gh first-worker try './jobs/inventory.ts#forecast'
```

Look for `"after":"succeeded"`. Out of the same 100,000 simulated months,
the shop runs short in **26,785** with 320 units, down from **49,415** with
300. The command removes its temporary queue before printing the result.
It doesn't read or change a saved forecast.

### Keep a forecast after the terminal closes

Already tried to save `monday`? [Check the original folder](#what-if-the-terminal-closed-before-i-got-the-answer).
For a **new** forecast, use Node 24.24+ on 24.x or 26.15.1+ on 26.x.

The v4 ZIP and checkout include the helper. Before it saves a trial, the
restart check compares the worker’s answer with a separate run of the
inventory job at your chosen quantity. The v3 ZIP includes the helper
without that check. Keep any forecast you’ve already saved.

<details>
<summary>Still using v2 without a helper?</summary>

From the extracted `restock-worker` folder, download the [pinned helper](https://github.com/primitivesystemsdev/epic-stack-with-primitive/blob/2ee191a07f23b87a1f2be21bed3090a600fb5dab/tests/mocks/keep-forecast.mjs)
from GitHub. This checks its SHA-256 before creating the file and won't
replace an existing copy. Stop on error. Review the file before running it.

```sh
node --input-type=module <<'JS'
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
const file = 'tests/mocks/keep-forecast.mjs'
const source = 'https://raw.githubusercontent.com/primitivesystemsdev/epic-stack-with-primitive/2ee191a07f23b87a1f2be21bed3090a600fb5dab/'
const response = await fetch(source + file, { redirect: 'error' })
if (!response.ok) throw new Error('Download failed')
const bytes = Buffer.from(await response.arrayBuffer())
const expected = '739c93625bf1aeef14a1bc08b0162a2e5dc442279a6e05903e265d37fdc12136'
if (createHash('sha256').update(bytes).digest('hex') !== expected) throw new Error('Wrong helper')
writeFileSync(file, bytes, { flag: 'wx' })
JS
```

</details>

For a new trial, choose a whole number from 0 to 600. This runs the
temporary restart check and saves its input, calculation and answer.
It refuses an existing folder. Keep the printed path.

```sh
node tests/mocks/keep-forecast.mjs 320 "$HOME/epic-forecast"
```

Already saved the trial? Open `stock.json` and `trial.json` in that
folder. The saved answer needs no further setup.

**Optional separate queue.** Only for a new `monday` request, use that
same folder and input. Use npm 11 to download the worker, or replace
just the `npx` line with
`gh first-worker init './inventory.mts#forecast' &&` to use the installed
extension offline. No Primitive account or API key is needed.

```sh
cd "$HOME/epic-forecast" &&
  npx --workspaces=false --ignore-scripts --yes @primitivesystemsdev/first-worker@0.88.0 --init --from './inventory.mts#forecast' &&
  node first-job/worker.mjs check-module &&
  node first-job/worker.mjs request monday --input-file stock.json
```

Skip the generator's separate `demo-1` commands. This request uses `monday`
and `stock.json`. The module check imports the job without running it. When
the last line shows `{"id":"monday","status":"pending"}`, you can close the terminal.
Keep this directory and the exact bytes of `stock.json`. The Epic app's
`workNext` reads a separate mock queue.

### What if the terminal closed before I got the answer?

If you only saved the trial, read `stock.json` and `trial.json` in the
printed directory. If you tried to request `monday`, reopen that directory
with the same Node version. If a backup has a journal, WAL or shared memory
file without `first-job/requests.sqlite`, keep the files together. Stop until
you find the original queue or a consistent backup.

**Missing `trial.json` after a restore?** A fresh download won't contain
your saved trial. The helper can still show `202 pending` and then
`Cannot confirm monday` when work finishes. Skip to **Read the queue
directly** below before running a worker.

The 300-unit setup linked from the v2 ZIP never created a helper or
`trial.json`. Use **Read the queue directly** for that setup too.

Each folder calls its forecast `monday`. In the saved folder, replace 320
with the quantity you asked for. The helper checks that quantity against
`stock.json` before calling the generated Fetch handler with a GET. It opens
no port and never submits or runs a job.

```sh
node keep-forecast.mjs --read --stock 320
```

On `Different stock`, stop before picking up work. Find the original folder.
Two folders with the same quantity still need the path you saved. If an older
helper rejects `--stock`, check the folder and `stock.json` yourself before
using `node keep-forecast.mjs --read`.

- **202 pending** means no result is saved yet. Only if no worker is active,
  run `node first-job/worker.mjs work-checked monday --input-file stock.json`.
  Then repeat the read, including after a lost reply.
- **200 succeeded** means the result matches `trial.json` byte for byte.
  For 320 units expect 26,785 stockouts and 553,509 units short.
- On `409 conflict` or any error, stop and check the original folder, files
  and job definition. Don't repeat `request` to recover a reply.

This local check trusts one operator. For an existing app, see **Let a web
request start work** in `first-job/README.md`. Replace the fixed lookup with
an ownership check against the session and the exact input your app saved.
Never accept the queue key or approved input from the caller.

**Read the queue directly** in the original folder. Check the path you
saved and the quantity in `stock.json` first. Another folder's `monday`
can have the same quantity.

```sh
node first-job/worker.mjs confirm monday --input-file stock.json
```

Stop on any error or `conflict`, even if the command exits 0.

- For `pending`, restore the original `trial.json` first unless you used
  the older 300-unit setup above. Once no worker is active, run the
  `work-checked` command above and repeat `confirm`.
- Only for `succeeded`, read the saved answer locally without rerunning the job.

```sh
node first-job/worker.mjs result-checked monday --input-file stock.json
```

This checks the exact input and job definition. To compare with your trial,
restore the original `trial.json` and repeat the helper read above. Never
recreate `trial.json` from the queue's answer.

Keep the original input and queue. Older examples used 300 units. Expect
49,415 stockouts and 1,319,085 units short for that input.
To keep another quantity, use a fresh directory. The helper only reads
`monday` in its own folder.

Already using 0.8.1 or 0.12.0? Keep that queue and follow its
[original recovery guide][recovery].

## Try your own TypeScript function

The Epic Stack app runs on Node 22 and accepts stock counts. For a different
report, use a separate folder on a private, persistent disk. This check calls
a Fetch handler directly. It opens no port and leaves `/restock` unchanged.

Use macOS or Linux, Node 24.24+ on 24.x or 26.15.1+ on 26.x, and the
[GitHub CLI extension above](#would-20-more-units-help). For a **new** job,
put these three files in an empty folder.

- `report.mts`, a copy of your self-contained TypeScript function. Replace
  `buildReport` below with its named export. Review the whole file first.
  The module check runs top-level code with your permissions. Use a pure
  calculation because interrupted work can repeat.
- `sample.json`, one synthetic input with a known answer. Use a regular
  file. The worker won't follow a symbolic link. Keep input and result
  under 256 KiB each, both plain JSON.
- [`check-report.mjs`](tests/mocks/check-report.mjs) from this checkout.
  It assumes one trusted user. Keep it offline and the results private.

For a quick check, put this in `report.mts` and save `[30,45,75]` in
`sample.json`. The answer should be `{"hours":2.5}`.

```ts
export function buildReport(minutes: number[]) {
	return { hours: minutes.reduce((sum, value) => sum + value, 0) / 60 }
}
```

For your own calculation, use a fresh folder and a matching sample.
In that folder, run setup once. Skip the separate `demo-1` exercise.

```sh
gh first-worker init './report.mts#buildReport' &&
  node first-job/worker.mjs check-module
```

The module check can say `{"status":"loaded"}` even if your function
expects `orders` and the sample calls them `sales`. Before saving, preview
a small sample. This runs your code with your permissions and no timeout.
It saves no request.

```sh
node first-job/worker.mjs preview --input-file sample.json
```

Check for `{"hours":2.5}` or your known answer. If the input is wrong,
fix it and preview again. If you change the code, start in a fresh folder.
The worker runs the calculation again.

When the answer matches, run `node check-report.mjs save` once.
The POST saves `report-1`. After `202`, close the terminal. Even if you missed
the reply, reopen the same folder with the same files and run
`node check-report.mjs read`. This GET never submits a job.

Need different input after saving? Keep the original folder intact.
Start a separate test in a fresh folder with the corrected sample.

If `report-1.json` remains but its queue is missing, `save` stops. Keep the
file and recover the original queue. A new request can't verify an old file.

**Stopped before POST** means this attempt sent nothing. For a new job,
fix the sample first. If you tried saving earlier, including with a linked
file, restore the exact original bytes in a regular `sample.json` and run
`node check-report.mjs read`.

- **202 pending** can also mean a worker is busy. If you're unsure, wait
  and read again. Once you know no worker is active, run the command
  below. Allow two minutes for a 90-second report and keep the process open.
- **200 succeeded**? Compare `result` with your expected answer. Skip the worker.
- **Anything else**? Stop and check the original folder, code and exact input
  bytes. Never repeat the POST to recover a reply.

```sh
node first-job/worker.mjs work-checked report-1 --timeout-ms 120000 --input-file sample.json
```

Run `node check-report.mjs read` again, including after a timeout or lost reply.

Before another script uses the answer, compare it with a known result from
your app for the same input. Save just that JSON value in a regular file
called `expected.json`, up to 256 KiB. For the example, use `{"hours":2.5}`.

```sh
node check-report.mjs export --expect expected.json
```

This reads the saved job and writes `report-1.json` only on a match. Object
key order and formatting can differ. Array order, types and values must
match. If the check fails, keep the queue and check the sample and calculation.
Already exported or lost the reply? Run `node check-report.mjs verify --expect expected.json`
to check both the answer and the exact file bytes without writing anything.

Without a known answer, `node check-report.mjs export` skips the comparison.
Both forms use a read-only GET. Only a completed report can
create `report-1.json` beside the script. It contains just the result.
A pending or unconfirmed request exits with an error.

The export needs a filesystem that supports hard links. It finishes writing
before publishing the file and never replaces an existing name. If interrupted,
check `report-1.json` first. Ignore any leftover `.report-1-*` staging folder.
If the file is missing, repeat the same export command. If it exists, use
`node check-report.mjs verify` with the same options as the export. This
compares the file byte for byte with the saved answer. It fails on any
difference, including added whitespace. On a mismatch, keep the file
and queue intact and check that you reopened the right folder.

Checking a copy before another script uses it? From the original folder,
run `node check-report.mjs verify "../reports/weekly hours.json"` with the
path to that copy. Relative paths start in your current directory. Without
a path, run `verify` in the original folder to check its `report-1.json`.

If your copy lacks `export`, `verify` or `--expect`, update just
[`check-report.mjs`](tests/mocks/check-report.mjs) and keep the original queue.

For an app on a supported Node version, see **Let a web request start work**
in the generated `first-job/README.md`. Supply your own session, ownership,
approval and CSRF checks, and select only the result fields the owner can see.

### Can my report finish with my laptop closed?

Keep the hours calculation inline if it finishes during the request. If a
self-contained report needs to outlive your machine, try its saved sample
as a standalone job. The inventory instructions below run a different job.

Already tried a hosted submission, even without a reply? [Read the original
records][report-records]. Don't submit again. If an upload reply went missing,
check the active version in your project first.

After exporting with `--expect`, stay in the original report folder. Use
Bash or Zsh, the same extension and [synthetic data that fits the trial][report-limits].
Stop on any error. This offline step reads `report-1` and prepares a new
private folder under your home directory. Your local timeout doesn't carry over.

```sh
umask 077
node check-report.mjs verify --expect expected.json &&
  scratch=$(mktemp -d "$HOME/epic-report.XXXXXXXX") &&
  stage="$scratch/review" &&
  gh first-worker stage report-1 measure "$stage" --timeout-seconds 120 < sample.json &&
  printf 'Keep this folder: %s\n' "$scratch" &&
  cat "$stage/package.json" "$stage/comparison.json" "$stage/jobs/"*
```

Read every file before running the calculation again with your permissions.
Verify the export name in `jobs/measure.ts`, 120 seconds and one attempt.
Reopened the shell? Return to the report folder and set `scratch` to the
exact path printed above. The example keeps the original list in
`sample.json` even though the staged job wraps it in `items`. The `cmp`
check stops here if the staged source differs from `report.mts`.

```sh
stage="${scratch:?}/review" &&
  cmp report.mts "$stage/jobs/calculation.ts" &&
  gh first-worker compare "$stage" --timeout-seconds 120 < sample.json
```

Look for `{"mode":"local","matchesSavedResult":true,"job":"measure"}`.
Stop on any difference or `hostedTrialIssue`. To preview the cost, keep
`scratch` and `stage` and use **only the build block** in the
[120-second example][report-build] with Node 24.24+ on 24.x. Expect
180 reserved seconds. The estimate doesn't cap spending.

For [one development run][report-trial], keep `local_id=report-1` and the
same input. Uploading code and spending workspace credit each need separate
approval.

[report-limits]: https://github.com/primitivesystemsdev/examples/blob/72c59e320719ce063c047ab6add305fd5f3c4b35/examples/bring-a-job/README.md#input-and-result-limits
[report-build]: https://github.com/primitivesystemsdev/examples/blob/72c59e320719ce063c047ab6add305fd5f3c4b35/examples/first-worker-package/README.md#stage-a-job-that-takes-over-30-seconds
[report-trial]: https://github.com/primitivesystemsdev/examples/blob/72c59e320719ce063c047ab6add305fd5f3c4b35/examples/bring-a-job/TERMINAL.md#start-with-the-local-match
[report-records]: https://github.com/primitivesystemsdev/examples/blob/72c59e320719ce063c047ab6add305fd5f3c4b35/examples/bring-a-job/TERMINAL.md#read-the-original-records

## Where the state lives

- [The route](app/routes/restock.tsx) uses the signed-in user. Each user gets
  one report per mode. A page load only reads local state.
- [The server action](app/utils/restock.server.ts) saves the quantity and a
  request ID in Prisma before sending. A retry reuses both. If nothing arrived
  the first time, that retry can start work. After the app's one-hour window,
  check with the operator instead of creating another request.
- [MSW](tests/mocks/inventory.ts) returns a receipt from a local stand-in for
  Primitive. Its status endpoint models only the fields needed here.
  [The worker](tests/mocks/restock-worker.ts) uses SQLite and shares its
  calculation with the [inventory job][job]. It simulates 30 days of demand
  between 0 and 20 units per day using seed 41. Use one worker at a time. Keep
  both `prisma/data.db` and `.cache/restock.db` between runs.

To run the [route tests](app/utils/restock.server.test.ts), prepare a fresh test
database in the same checkout. Start without an existing test database. The
stack can reset the disposable test database when the schema changes. Keep app
data out of `tests/prisma`.

```sh
mkdir -p tests/prisma &&
  test ! -e tests/prisma/base.db &&
  DATABASE_URL="file:$PWD/tests/prisma/base.db" npx prisma migrate deploy &&
  npm test -- --run app/utils/restock.server.test.ts --maxWorkers=1
```

## Check the inventory job offline

[Install and verify](https://primitivesystems.dev/docs/install) the signed 0.2.0
CLI with its archive SDK, separately from this project. On macOS or Linux, use
Node 24.24+ on 24.x in a private shell with no `JOBS_*` settings or credentials.
Set `P` to the absolute path of the verified `primitivectl` file.

The CLI needs esbuild 0.28.2. This checkout uses 0.27.2. Leave the app's
lockfile alone and run these commands from the root. They copy the two job
files to a new directory and install the builder there from npm.

```sh
check=$(mktemp -d "$HOME/epic-job-check.XXXXXXXX") &&
  mkdir "$check/jobs" &&
  cp jobs/inventory.ts jobs/inventory.json "$check/jobs/" &&
  cd "$check" &&
  pwd -P &&
  printf '%s' '{"private":true,"type":"module"}' > package.json &&
  npm install --ignore-scripts --no-audit --no-fund --save-dev --save-exact esbuild@0.28.2 &&
  "$P" validate jobs/inventory.ts --json
```

Look for `"status":"preview"` and check that the file list contains only
`jobs/inventory.ts` and `jobs/inventory.json`. The job takes a whole number
of units from 0 to 600 with seed 41 and 100,000 trials. The preview builds the
job locally. It doesn't run the simulation, upload code or activate a version.

## Optional hosted development run

Starting or retrying can spend workspace credit. The checks above run
locally. The no-key trial can't run this job.

### Activate the reviewed job

Stay in the private directory from the offline check with `P` set to the
signed CLI. Replace `PROJECT_ID` with the dedicated development project ID
from [Settings](https://primitivesystems.dev/console/settings). Use an unused
profile. Keep this function in the same shell for every step.

```sh
epic_inventory_cli() {
  JOBS_API_URL=https://primitivesystems.dev "${P:?}" "$@" \
    --project PROJECT_ID --environment development --profile epic-inventory --json
}
```

With permission, request access for the upload.

```sh
epic_inventory_cli login --scopes read,deploy
```

A pending login exits 1. Check the project, environment, scopes and
`userCode` at `verificationUrl` before approving. Replace `OP_ID` with
`operationId`. Resume the same ID if still pending. Stop on denial or expiry.

```sh
epic_inventory_cli resume OP_ID --wait 90 &&
  epic_inventory_cli doctor --connect
```

Expect `approved`, then `ok`. Verify the workspace and project against
Settings. Keep both JSON files private. Stop on mismatches or errors.

```sh
(set -C; epic_inventory_cli deploy --dry-run jobs/inventory.ts > preview.json)
```

Check `preview.json` for the exact origin, development project, both files
and the offline build digest. Expect `inventory`, 120 seconds, two attempts
and 360 reserved seconds. **Get approval to upload and replace the active version.**
Replace `PLAN_ID` with the approved `planId` from this preview. Use it once
before `expiresAt` (15 minutes).

```sh
(
  set -eC
  approved=PLAN_ID
  test "$approved" = "$(node -p 'require("./preview.json").planId')" &&
    epic_inventory_cli deploy --apply "$approved" > deployed.json
)
```

Read `deployed.json` and check the current version. If the reply was lost,
leave the files in place. Never repeat the upload to get a receipt.

```sh
epic_inventory_cli jobs
```

Look for an `active` receipt with the approved plan, scope and digest.
Find `inventory` in `items`. Its `activeVersionId` must equal the receipt's
`versionId`. Check that version's digest under `versions`. Stop on a missing
entry or mismatch. This list doesn't identify the deployment plan.

If the receipt is missing or incomplete, stop before running. An operator
using CLI 0.2.0 can inspect the original `~/.primitivectl/plans/PLAN_ID.json`
privately. Check the plan ID, target and manifest digest. A saved `uploadId`
identifies the uploaded version. Only a matching `result` records confirmed
activation. Don't infer success from the digest alone or share the plan file.

### Start from the app

Return to the full Epic Stack checkout in a separate shell.
Get permission to run the active version. Stay in demo mode if approval is
limited to an exact version. A deployment can change the active version after
the preflight check.

Use a private development server with a unique session secret and a trusted
signed-in account. Inject the following into the server process only. Keep
credentials out of the checkout, client and logs.

- `PRIMITIVE_RESTOCK_USER_ID` is the authorized local `User.id`.
- `PRIMITIVE_WORKSPACE_ID`, `PRIMITIVE_PROJECT_ID` and
  `PRIMITIVE_INVENTORY_VERSION` identify the reviewed deployment.
- `PRIMITIVE_API_KEY` is a separate development project key with exactly `read`
  and `run` scopes.
- Set `PRIMITIVE_RESTOCK=allow-spend` and `MOCKS=false` only when approved. Run
  `npm run dev:no-mocks`. This disables **all** the stack's mocks.

The [API client](app/utils/inventory.server.ts) checks project identity, the
active version, timeout, attempts and estimate. The expected reservation is 360
seconds for a 120-second timeout and two attempts. Only stock, seed and trial
count go into the job input. Primitive runs the job, so skip the local worker.
Check the saved run from `/restock` before output expires. A conflicting request
or unexpected receipt calls for operator review. Respect any retry delay shown
by the service. This example disables the route in production.

The [job][job] and mock share a calculation adapted from the
[original inventory.ts][original], copyright © 2026 Agentic Commerce Inc., under
the [MIT terms](LICENSE.md).

[download]:
	https://github.com/primitivesystemsdev/epic-stack-with-primitive/releases/tag/stock-restart-v4
[job]: jobs/inventory.ts
[original]:
	https://github.com/primitivesystemsdev/examples/blob/afefa4037e570d71ec5fb789dac80cc36e8284d8/jobs/inventory.ts
[recovery]:
	https://github.com/primitivesystemsdev/epic-stack-with-primitive/blob/c58cc49b09631a011682e04b933cb3876882fa24/README.md#what-if-the-terminal-closed-before-i-got-the-answer
