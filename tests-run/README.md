# Hidewood automated scenario tests (optional, for your developer)

These are the 172 checks listed in TEST_SCENARIOS.md. They call the real route handlers and database code with the
payment gateways (Razorpay, Stripe) and Shiprocket replaced by in-memory fakes, so they never touch real money.

How they were run: a local PostgreSQL, Prisma 6 with the pg driver adapter, `tsx`, and the environment variables in `run.sh.example`.
They only use the normal `prisma.*` API, so they should also run with the project's Prisma 5.22 client against a local
PostgreSQL after `npx prisma db push` - but that exact combination was not run here.

1. Copy this folder to `<project>/tests-run/` (do NOT leave it inside `app/` or the build will type-check it).
2. `npm i -D tsx`, create an empty local Postgres database, `npx prisma db push` against it.
3. Adjust the paths in `run.sh.example`, then `./run.sh.example tests-run/core.test.ts` (one file at a time).
4. Never point DATABASE_URL at your real database: the tests create and delete data.
