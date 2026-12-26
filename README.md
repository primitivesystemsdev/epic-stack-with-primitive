# A restock forecast that survives a closed tab

Can a shop with 300 units meet next month's demand? Start a report in this
[Epic Stack](https://github.com/epicweb-dev/epic-stack) app, stop the app, then
have another process finish it. Sign back in and recover the answer, even if the
first response never reached the app.

With 300 units, the shop runs short in **49,415 of 100,000** simulated months.
That’s a 49.415% chance under the toy demand model. Try a different quantity
with a second local account.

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

To lose the reply on purpose, start the app with
`RESTOCK_LOSE_REPLY=true npm run dev` in a POSIX shell. Sign up as a different
local user and start a report. When the app says the request may have arrived,
select **Retry the same request** within one hour. This mock saved the first
request, so the retry returns its ID. Once you see **Request saved**, copy the
command and finish steps 2–4.

## Run the forecast with a local worker

On macOS or Linux, open a separate shell with npm 11 and either Node 24.24+ on
24.x or 26.15.1+ on 26.x. Start in the extracted `restock-worker` folder or
the checkout root. Review [`forecast`][job] first. These commands copy it into
a new private directory under your home folder and download the worker from
npm. Save the printed path. You won't need an account or API key.

```sh
demo=$(mktemp -d "$HOME/epic-forecast.XXXXXXXX") &&
  cp jobs/inventory.ts "$demo/inventory.mts" &&
  cd "$demo" &&
  pwd -P &&
  npx --workspaces=false --ignore-scripts --yes @primitivesystemsdev/first-worker@0.27.0 --init --from './inventory.mts#forecast' &&
  node first-job/worker.mjs check-module &&
  printf '%s' '{"stock":300}' > stock.json &&
  node first-job/worker.mjs request monday --input-file stock.json
```

The module check imports the job without running the forecast. When the last
line shows `{"id":"monday","status":"pending"}`, you can close the terminal.
Keep this directory and the exact bytes of `stock.json`. The Epic app's
`workNext` reads a separate mock queue.

### What if the terminal closed before I got the answer?

Reopen the printed directory with the same Node version. Don't repeat `request`,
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

To use managed execution, get approval to deploy the reviewed [inventory
job][job] in a dedicated development project. Use the CLI steps in
[project setup][setup] from the private directory you printed above. Use
`"$P"` for the CLI and the two files you just verified. Stop after checking
the active version. The Python client in that guide is separate from this app.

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
[setup]:
	https://github.com/primitivesystemsdev/examples/blob/501c69e1a27ae2cb7bec5551b57c5279df9c1f4b/python/README.md#connect-a-development-project
