# Requirements traceability

The named tests below run through npm test unless indicated. Status describes the official workflow exercised.

| ID | Official requirement | Implementation | Source files | Tests | Status |
|---|---|---|---|---|---|
| R1 | Predictive stockout intelligence | Chronological model selection and first unmet demand day | src/forecast.js, src/demand-model.js, src/planner.js | Weekday and trend selection, future preview | Verified on synthetic history |
| R2 | Medicine expiry intelligence | FEFO depletion and batch waste through day 30 | src/planner.js | Expiry tie and final watch date | Verified |
| R3 | Smart redistribution | Donor reserve, deadlines, capacity, shelf life and cold chain | src/planner.js | Safe donor, route capacity, cold-chain cases | Verified heuristic |
| R4 | Procurement planning | Lead-time demand, residual need, reserve, order packs | src/planner.js, src/safety-stock.js | Delay residual, empirical reserve and pack rounding | Verified |
| R5 | Decision intelligence | Evidence-backed briefs and cited deterministic answers | src/copilot.js, src/planner.js | Decision answer citations | Verified |
| R6 | Digital inventory records | Validated SQLite batches and CSV | src/store.js | CSV rollback, HTTP import and receipt | Verified |
| R7 | Historical consumption | Dated facility-product series, optional unmet demand | src/store.js, src/forecast.js | Weekday and lost-demand cases | Verified |
| R8 | Expiry information | Dated lots on hand and arrivals | src/store.js, src/planner.js | FEFO depletion, expiry projection | Verified |
| R9 | Simulated supply chain | Two seeded networks, demand surge and transit delay | src/scenarios.js | Three-facility and regional walkthroughs | Verified |
| R10 | Authorized proposals | Role checks, transactional decisions and simulated receipt | src/http-handler.js, src/auth.js | HTTP role tests and npm run test:worker | Verified |
| R11 | Proactive prevention | Compare unmet demand before and after proposed action | src/planner.js, web/app.js | Judging walkthrough and Worker recalculation | Verified on synthetic scenarios |

R3 and R10 also have independent executable checks in test/independent.test.js covering enumerated allocations, scoped authorization, request replay and synthetic-workspace isolation. The Worker integration suite restarts the local runtime before receipt and checks conserved batch totals.
