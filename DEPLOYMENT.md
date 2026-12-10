# Cloudflare deployment

Use Node 24 for the development tools. Install the lockfile with `npm ci`. The browser uses Workers Static Assets. All API requests and the health endpoint reach the Worker, which selects one SQLite Durable Object per workspace. Operations and simulation persist independently. The existing Node server remains available through `npm start`.

## Local verification

Create a gitignored `.dev.vars` with independently generated values for `MEDRELAY_ADMIN_KEY` (at least 24 characters) and `SESSION_SECRET` (at least 32). Optional operator and viewer keys grant narrower roles. Use a different secret for each role. Run:

```sh
npm ci
npm run cf:check
npm run test:worker
npm run cf:dev
```

Sign in with the admin key, switch to Simulation, and load the three-facility preset. Initial operations inventory is empty. The Worker rejects API requests when required secrets are missing. Its SQLite schema initializes on first use. The Wrangler migration declares the SQLite-backed class. SQLite-backed Durable Objects provide synchronous transactions shared by competing requests.

## Publish to an authorized Workers Free account

Select the intended account first and check the resources named medrelay before deploying. Wrangler uses the account associated with the selected login. No existing production target was selected in this engineering run.

```sh
npx wrangler login
npx wrangler whoami
npm run cf:check
npx wrangler deploy
npx wrangler secret put MEDRELAY_ADMIN_KEY
npx wrangler secret put SESSION_SECRET
```

Use Wrangler's reported workers.dev address to check `/healthz`, sign in, load the synthetic scenario and approve a simulated transfer. Record a public URL only after verifying it. No AI subscription, domain, R2 bucket, paid Worker or external supplier service is needed.

## Capacity and cost assumptions

One dashboard load calls auth status, records, plan and audit. At 100 such loads per day this implies roughly 400 dynamic requests plus writes and additional interactions. Records and plan each read the workspace snapshot. A 700-record demo at that traffic reads about 140,000 snapshot rows daily plus audit and index activity. Scenario loading writes hundreds of synthetic records. Disk allocation and production CPU have not been measured. Desktop benchmark durations are in EVALUATION_REPORT.md.

Workers Free lists 100,000 dynamic requests/day and 10 ms CPU per Worker request. SQLite Durable Objects on Free include 100,000 requests/day, 13,000 GB-s/day, 5 million rows read/day, 100,000 written/day and 5 GB total SQL storage. Exceeding a free allowance causes affected operations to fail until reset. Account eligibility and existing usage must be checked on the chosen account. [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) · [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)

## Demo and facility credentials

Use a separate demo key for judges. Configure named memberships with the following interactive secret commands after deployment:

```sh
npx wrangler secret put MEDRELAY_DEMO_KEY
npx wrangler secret put MEDRELAY_MEMBERS
```

The membership value is a JSON array. Each entry has an actor identifier, a unique private key of at least 24 characters, a role (facility-admin, facility-inventory or facility-viewer), and a nonempty facilities array of uppercase facility codes. Use generated credentials. All demo-key users share the resettable synthetic workspace. On December 9 Wrangler reported no authenticated account. No public deployment was performed.
