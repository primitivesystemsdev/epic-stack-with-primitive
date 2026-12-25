# Working on the restock forecast

The Epic Stack app uses Node 22.24.0. Start with two offline checks from the
repository root. Both use synthetic data and need no install or credentials.

```sh
node --experimental-strip-types --test tests/mocks/inventory-job.test.mjs &&
  node --experimental-strip-types tests/mocks/check-restart.mjs
```

- Edit the calculation in `jobs/inventory.ts`. Keep it independent of SQLite,
  Prisma and the user's session. The mock worker imports the same forecast.
- Keep the input parser and `jobs/inventory.json` in sync with the request in
  `app/utils/inventory.server.ts`. Check both the original and changed stock.
- Keep the saved owner and request ID on retry. Page loads only read state.
  Leave existing databases intact. The restart check uses a temporary queue.
- Keep the app in mock mode for local work. The [CLI preview](README.md#check-the-inventory-job-offline)
  uses Node 24 and a separate builder. Uploading code or starting a hosted run
  needs approval for that project. Keep project keys on the server.
