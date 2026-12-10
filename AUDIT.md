# Engineering audit

The starting checkout was clean on main. It contained a Node HTTP service, embedded SQLite record store, plain browser JavaScript, regularized demand regression, a FEFO planner, deterministic decision explanations, two synthetic networks, two benchmarks and a Render blueprint. Fourteen tests passed on Node 24.22.1. The previous evaluation scores were supplied in the task. No detailed evaluator feedback or coverage artifact was present.

| Affected files | Root cause and consequence | Severity | Parameter | Remediation and verification |
|---|---|---|---|---|
| src/planner.js | Later donor passes repeated feasibility rules | High | Code quality, alignment | One candidate evaluator on every pass. Route capacity and cold-chain tests |
| src/planner.js | Expiry watch included a date outside the simulated interval | Medium | Alignment | Simulate through day 30 inclusive. Boundary regression |
| src/planner.js, web/app.js | Zero demand produced a fictional finite coverage value | Medium | Alignment | Undefined coverage and explicit UI text. Zero-demand regression |
| src/planner.js | Procurement order dates, delivery dates and residual demand used different assumptions | High | Alignment | Calculate the review order at the forecast origin. Verify delayed-arrival residual and pack rounding |
| src/http-handler.js | Approval reprioritized the caller's selected recipient while rebuilding proposals | High | Security | Recompute the same network ordering used for review. Concurrent Worker test |
| src/auth.js | Missing signing secret fell back to a credential-derived value | High | Security | Random instance key for local use and mandatory hosting secret. Auth isolation test |
| src/store.js | Backup transfer rows skipped validation and aggregate reservation checks | High | Security | Validate restored references and commitments transactionally. Rollback regression |
| render.yaml | Public demo blueprint enabled administrator access | High | Security | Require administrator credential and generated signing secret. Production startup regression |
| src/store.js, src/data.js, server.js | HTTP and SQLite construction depended on a local filesystem | High | Deployment | Extract shared store and handler, add Worker adapter. Local workerd workflow |
| index.html, web/app.js | Accessible theme name differed from visible label, table landmarks repeated, Escape handling missed menu trigger | Medium | Accessibility | Correct names and keyboard event scope. Browser audits |
| scripts/forecast-benchmark.js | Forecast errors were reported only as MAE | Medium | Testing | Add RMSE, signed bias and zero-safe WAPE. Run fixed holdout benchmark |
| CI and tooling | Repository lacked a lockfile and automated multi-runtime checks | Medium | Quality, testing | Locked development tools and GitHub Actions workflow. Run commands locally |
