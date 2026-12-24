# A restock forecast that survives a closed tab

Can a shop with 300 units meet next month's demand? Start a report in this
[Epic Stack](https://github.com/epicweb-dev/epic-stack) app, stop the app, then
have another process finish it. Sign back in and recover the answer, even if the
first response never reached the app.

With 300 units, the shop runs short in **49,415 of 100,000** simulated months.
That’s a 49.415% chance under the toy demand model. Try a different quantity
with a second local account.

## Check recovery without installing packages

From the root of a checkout with Node 22.24.0, run

```sh
node --experimental-strip-types tests/mocks/check-restart.mjs
```

Watch the process IDs change. The caller loses its first reply. A worker
finishes the forecast and a fresh caller recovers the same run. Changing the
quantity to 301 leaves the original answer intact.

Look for `Restart check passed`. This exercises the mock worker in a temporary
directory. To use the calculation in your own app, [try a local Primitive
worker](#run-the-forecast-with-a-local-worker) without setting up Prisma or
signing in.

## Try it locally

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
2. Leave **Units on hand** at 300 and select **Start forecast**. Once the app
   shows **Request saved**, close the tab and stop the server with Ctrl+C.
3. In the same project directory run the worker once, then restart the app.

   ```sh
   node tests/mocks/restock-worker.ts
   npm run dev
   ```

4. As the same user, go to `/restock` and select **Check result**. Demand exceeded
   stock in **49,415 of 100,000** simulated months. Refreshing the page shows
   the saved answer. Running the worker again prints `idle` if nothing else is
   queued.

To lose the reply on purpose, start the app with
`RESTOCK_LOSE_REPLY=true npm run dev` in a POSIX shell. Sign up as a different
local user. Start a report, then stop the app when it says the request may have
arrived. Repeat step 3. Select **Retry the same request** within one hour, then
**Check result**. The retry recovers the original run even after it finishes.

## Run the forecast with a local worker

The Epic app uses Node 22.24.0. For this standalone exercise, open a separate
shell with Node 24.24+ on 24.x and npm 11. From the checkout root, review
[`forecast`](tests/mocks/restock-worker.ts) first. The commands copy it into
a new private directory under your home folder and download the worker from
npm. Save the printed path. No service or key is required.

```sh
demo=$(mktemp -d "$HOME/epic-forecast.XXXXXXXX") &&
  cp tests/mocks/restock-worker.ts "$demo/restock-worker.mts" &&
  cd "$demo" &&
  pwd &&
  npx --workspaces=false --ignore-scripts --yes @primitivesystemsdev/first-worker@0.12.0 --init --from './restock-worker.mts#forecast' &&
  printf '%s' '{"stock":300}' > stock.json &&
  node first-job/worker.mjs request monday < stock.json &&
  node first-job/worker.mjs work-next --id monday &&
  node first-job/worker.mjs result monday
```

Look for `"stockouts":49415`. Keep this directory with its SQLite queue and
the original `stock.json`. The Epic app's `workNext` reads a separate mock queue.

### What if the terminal closed before I got the answer?

Reopen the printed directory with Node 24.24+ on 24.x. Repeating `request`
can start a new forecast if the first request is missing. The client generated
above checks the saved ID and original input bytes before reading the answer.

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs'
import { readJobStatusChecked, readJobResult } from './first-job/client.mjs'

const saved = await readJobStatusChecked('monday', readFileSync('stock.json'))
if (!saved.ok) console.log(saved.outcome)
else if (saved.receipt.status === 'pending') console.log('pending')
else {
  const result = await readJobResult(saved.receipt)
  console.log(result.ok ? JSON.stringify(result.value) : result.outcome)
}
JS
```

If it prints `pending`, run `node first-job/worker.mjs work-next --id monday`
and check again. On `conflict`, check the original file and job definition.
On `unknown`, verify the queue location before proceeding. Use a new ID and
file for a different quantity from 0 to 600.

Already using the 0.8.1 example? Keep that queue. Its client lacks the
input check. `node first-job/worker.mjs status monday` checks only the ID.

## Where the state lives

- [The route](app/routes/restock.tsx) uses the signed-in user. Each user gets
  one report per mode. A page load only reads local state.
- [The server action](app/utils/restock.server.ts) saves the quantity and a
  request ID in Prisma before sending. A retry reuses both. If nothing arrived
  the first time, that retry can start work. After the app's one-hour window,
  check with the operator instead of creating another request.
- [MSW](tests/mocks/inventory.ts) returns a receipt from a local stand-in for
  Primitive. Its status endpoint models only the fields needed here.
  [The worker](tests/mocks/restock-worker.ts) simulates 30 days of demand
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

## Optional hosted development run

Starting or retrying can spend workspace credit. Use a dedicated development
project with a stable, reviewed [inventory job][job] and permission to run the
active version. [Job setup][setup] uses separate tooling. The no-key trial
cannot run this job. Stay in demo mode if approval is limited to an exact
version. A deployment can change the active version after the preflight check.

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

The mock calculation follows [inventory.ts][job], copyright © 2026 Agentic
Commerce Inc., under the [MIT terms](LICENSE.md).

[job]:
	https://github.com/primitivesystemsdev/examples/blob/afefa4037e570d71ec5fb789dac80cc36e8284d8/jobs/inventory.ts
[setup]:
	https://github.com/primitivesystemsdev/examples/blob/afefa4037e570d71ec5fb789dac80cc36e8284d8/python/README.md#connect-a-development-project
