# Med Relay engineering evaluation

Initial verification on December 9, 2026 with Node 24.22.1. Hack2skill's previous overall score of 95.42 and the parameter scores below were supplied by the project owner. No subsequent official evaluation has been received.

## Independent submission audit, December 10

All five official workflows operate on the supplied synthetic fixture. Six proposals reduce 14-day unmet demand from 78 to zero and watched batch wastage from 61 to 37. These are projected results. The original Hack2skill scores are owner-supplied and have not been independently reassessed.

* 32 Node tests passed. Node coverage was 95.58% lines, 84.25% branches and 94.98% functions. The requested 98% line and 95% branch gates remain open.
* Local workerd rejected a duplicate approval, retained the reservation across a full runtime restart, conserved inventory on receipt, rejected a repeated receipt, and recalculated after rejection. Worker coverage percentages and managed eviction were not measured.
* The browser matrix found zero axe violations across 42 seeded view/theme/width combinations. Lighthouse scored 100 on all seven views. Keyboard dialog focus restoration and mobile Escape were exercised. Human screen-reader verification remains open.
* Facility membership now controls visible records and write permissions on the server. A separate demo role is confined to simulation. Session key rotation revokes access. Transfer decision retries support an optional Idempotency-Key header. Local open access is refused on public Node binds.
* ESLint, scoped type and format checks, asset build, Wrangler dry run and dependency audit passed. npm audit reported zero known advisories. The Worker bundle was 27.64 KiB compressed. Full application-wide type checking and instrumented Worker coverage are outstanding.
* The local 41-iteration full-plan timings in milliseconds (median / p95 / maximum) were 0.82 / 1.63 / 2.29 for 315 demand records, 1.22 / 1.56 / 1.99 for 595, 5.52 / 6.37 / 6.52 for 2,975, and 12.66 / 15.53 / 22.90 for 7,140. Timing depends on the machine and fixture. The benchmark reports heap deltas, which include garbage collection. Production CPU usage and latency remain unverified.
* Wrangler reported an unauthenticated account. Deployment is prepared and local-only. DEPLOYMENT.md gives publishing and secret configuration commands. No public URL or official score was verified.

The following table records the December 9 baseline. Current results appear above it.

| Parameter | Previous score | Target | Actual verified improvements | Evidence | Remaining limitations |
|---|---:|---:|---|---|---|
| Code quality | 86 | 100 | Extracted shared HTTP and storage layers, separated forecasting from SQLite, consolidated donor selection and added checked forecasting types | ESLint, scoped TypeScript checks, formatting checks and both runtime suites passed | Browser rendering and orchestration still include large modules |
| Security | 98 | 100 | Strengthened session keys, validated backup reservations, required credentials in hosting blueprint, made transfer decisions transactional with their audit events | Concurrent local Worker approvals returned 201 and 409. Duplicate receipt returned 409. npm audit found zero known vulnerabilities | Roles are network-wide and credentials are shared per role |
| Efficiency | 100 | 100 | Planner creates groups for observed inventory, policies and demand. Feasibility uses bounded binary searches and reuse of donor projections | Full-plan medians of 1.0, 1.2 and 5.6 ms on three local fixtures | Snapshot reads grow with inventory size. Local timings have measurement noise and do not establish deployed CPU usage |
| Testing | 98 | 100 | Increased Node suite from 14 to 25 passing tests. Added local Worker concurrency and browser checks | Node coverage 95.28% lines, 82.26% branches, 95.07% functions | Node coverage excludes browser and Worker execution. Exhaustive critical-path coverage remains open |
| Accessibility | 96 | 100 | Fixed the theme button name, duplicate table-region labels and mobile Escape handling | Seven seeded desktop views returned zero axe violations. Dashboard Lighthouse accessibility 100. Browser keyboard checks passed for dialog and mobile navigation | Manual screen-reader testing, both themes across all viewports and full WCAG conformance remain unverified |
| Problem statement alignment | 98 | 100 | Added route capacity and shelf-life constraints, cold-chain checks, simulated costs, recorded unmet demand, quarantine, package rounding, empirical reserves and proposal rejection | Fixed scenario, route rejection, FEFO, empirical reserve, pack rounding, reservation and recalculation tests | Greedy allocation, synthetic demand, fixed lead times and incomplete facility identity granularity |

## December 9 baseline and implementation

The initial checkout was clean and all 14 tests passed. Baseline functionality already included inventory, forecasting, FEFO, constrained transfers, procurement, deterministic Q&A and simulated receipt. The implementation retains the Node entry point and browser interface. The same domain code now runs behind a Cloudflare Worker and two SQLite-backed Durable Object workspaces. Review the file-level findings in AUDIT.md and the eleven requirement mappings in REQUIREMENTS.md.

Modified application and project files include server.js, src/auth.js, src/data.js, src/demand-model.js, src/planner.js, src/scenarios.js, web/app.js, index.html, scripts/forecast-benchmark.js, scripts/planner-benchmark.js, test/medrelay.test.js, package.json, .gitignore, README.md and render.yaml. New files include src/dates.js, src/forecast.js, src/safety-stock.js, src/http-handler.js, src/store.js, cloudflare/worker.mjs, cloudflare/_headers, wrangler.jsonc, scripts/build.js, scripts/worker-smoke.mjs, scripts/accessibility.mjs, eslint.config.mjs, package-lock.json, the verify workflow and the supporting engineering documents.

## Forecast validation

The independent seven-day holdout starts on November 28, 2026. On the 26 bundled synthetic series the selected model had zero MAE, RMSE, bias and WAPE. The bundled demand patterns repeat by construction. On 12 separate trend and flat stress series, the selected model produced MAE 1.310 units/day, RMSE 1.558, mean signed bias −0.048 units/day and WAPE 2.439%. The legacy selector achieved MAE 3.131 on those stress series. These figures describe the fixtures only. INTELLIGENCE.md documents model selection, assumptions and lead-time reserve calculations.

## Fixed-origin simulation

On December 5, 2026 the official stock matrix plus Med Relay's synthetic assumptions produced five facility–medicine shortage alerts totaling 78 unmet units over 14 days. Six feasible proposals redistributed 78 units at a modeled cost of 242 cents. Accepting the proposals reduced projected unmet units to zero. The 30-day watch projected 61 unused units before redistribution and 37 afterward. The procurement plan recommended 46 units across the longer replenishment windows and policy reserves. With a four-day transit delay, transfers prevented only 16 unmet units and left 62 unresolved. These are simulated outcomes conditional on the assumptions.

The Worker integration test submitted identical approvals concurrently, received the approved transfer, rejected duplicate receipt, verified lower projected unmet demand, then declined another proposal and checked the revised plan. No external order or movement was executed.

## Performance and deployment

| Facilities | Demand records | Baseline full plan, ms | Updated full plan, ms | Updated forecast fitting, ms |
|---:|---:|---:|---:|---:|
| 3 | 315 | 1.0 | 1.0 | 0.4 |
| 5 | 595 | 1.2 | 1.2 | 0.6 |
| 25 | 2,975 | 5.5 | 5.6 | 2.4 |

Each value is the median of seven warm local runs. Full-plan time includes forecasting, expiry projection, donor matching, procurement and explanations. Measurement precision was 0.1 ms.

Wrangler's deployment dry run built the static assets and Worker bundle (26.27 KiB compressed). The local Cloudflare runtime passed the API workflow. No public deployment target was named and no account resources were provisioned. DEPLOYMENT.md gives the exact local and publishing commands, secret names, cost assumptions and quota behavior. TESTING.md lists reproducible verification commands. Production load, live availability, account quotas, hosted CI and official Hack2skill scoring remain unverified.
