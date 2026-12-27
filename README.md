# A restock forecast that survives a closed tab

Can a shop with 300 units meet next month's demand? Start a report in this
[Epic Stack](https://github.com/epicweb-dev/epic-stack) app, stop the app, then
have another process finish it. Sign back in and recover the answer, even if the
first response never reached the app.

With 300 units, the shop runs short in **49,415 of 100,000** simulated months.
That’s a 49.415% chance under the toy demand model. [Try your own stock
level](#try-your-own-stock-level) or use a second local account in the app.

## Check recovery without installing packages

You can run this check and the [standalone worker](#run-the-forecast-with-a-local-worker)
without cloning the app. Download `restock-worker-df96ec3b.zip` and
`SHA256SUMS` from the [restock worker release][download]. In the download
folder, run `shasum -a 256 -c SHA256SUMS` on macOS or
`sha256sum -c SHA256SUMS` on Linux. Check for `OK` before extracting the zip.

From the extracted `restock-worker` folder or the root of a checkout, run
the following with Node 22.24.0 or 24.24.0. Choose 24.24.0 if you also want
to run the standalone worker.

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

### Try your own stock level

From the current checkout, try any whole number from 0 to 600 with Node
22.24.0 or 24.24.0. The older `restock-worker-df96ec3b.zip` ignores arguments
and always tests 300 units. In that zip use the [standalone
comparison](#would-20-more-units-help).

```sh
node --experimental-strip-types tests/mocks/check-restart.mjs --stock 320
```

The same lookup as **Check local receipt** in the app finds the queued ID
without another submission. A worker finishes just that ID. With 320 units,
look for `"stock":320` and `"stockouts":26785`. That’s 22,630 fewer shortfalls
than with 300 units in the same simulation. This deletes its temporary queue.
To [keep a forecast](#keep-a-forecast-after-the-terminal-closes), use the
standalone worker.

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

If no match appears, verify the original checkout and both databases.
**Retry the same request** can start work if the first request never arrived.
The local receipt check never starts work and is unavailable in hosted mode.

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

The block below copies the calculation into a new private directory under
your home folder. Save the printed path. No Primitive account or API key is needed.

The block uses npm 11 to download the worker. If you have the extension
above, replace just the `npx` line with `gh first-worker init './inventory.mts#forecast' &&`
to use the installed copy offline. Choose one setup path.

```sh
demo=$(mktemp -d "$HOME/epic-forecast.XXXXXXXX") &&
  cp jobs/inventory.ts "$demo/inventory.mts" &&
  cd "$demo" &&
  pwd -P &&
  npx --workspaces=false --ignore-scripts --yes @primitivesystemsdev/first-worker@0.48.0 --init --from './inventory.mts#forecast' &&
  node first-job/worker.mjs check-module &&
  printf '%s' '{"stock":300}' > stock.json &&
  node first-job/worker.mjs request monday --input-file stock.json
```

The module check imports the job without running the forecast. When the last
line shows `{"id":"monday","status":"pending"}`, you can close the terminal.
Keep this directory and the exact bytes of `stock.json`. The Epic app's
`workNext` reads a separate mock queue.

### What if the terminal closed before I got the answer?

Reopen the printed directory with the same Node version. If a backup has
a journal, WAL or shared memory file without `first-job/requests.sqlite`, keep the files
together and find the original queue or a consistent backup. Stop until
you have the original database.

Don't repeat `request`,
which can start a new forecast if the first request is missing. Run

```sh
node first-job/worker.mjs confirm monday --input-file stock.json
```

Stop on `conflict`, even if the command exits 0, and on any error. Check the
directory, original file and job definition before going further.

If the status is `pending` and no worker process is active, run
`node first-job/worker.mjs work-checked monday --input-file stock.json`
and confirm again. Once the status is `succeeded`, run
`node first-job/worker.mjs result-checked monday --input-file stock.json`.
Expect `{"trials":100000,"stockouts":49415,"totalShortfall":1319085}`.

Use a new ID and file for a different quantity from 0 to 600.

Already using 0.8.1 or 0.12.0? Keep that queue and follow its
[original recovery guide][recovery].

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
	https://github.com/primitivesystemsdev/epic-stack-with-primitive/releases/tag/restock-worker-df96ec3b
[job]: jobs/inventory.ts
[original]:
	https://github.com/primitivesystemsdev/examples/blob/afefa4037e570d71ec5fb789dac80cc36e8284d8/jobs/inventory.ts
[recovery]:
	https://github.com/primitivesystemsdev/epic-stack-with-primitive/blob/c58cc49b09631a011682e04b933cb3876882fa24/README.md#what-if-the-terminal-closed-before-i-got-the-answer
