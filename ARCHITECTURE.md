# Architecture

The browser in web/app.js loads inventory, a computed plan and the audit trail for the selected workspace. The HTTP handler validates the request and role before reading or mutating storage. Both server.js and cloudflare/worker.mjs call src/http-handler.js. src/data.js supplies local SQLite and the Worker supplies a Durable Object SQL adapter to src/store.js.

Records use a composite primary key of kind and id. The store validates references and quantities on write and protects reserved batches. This preserves the original JSON records and CSV compatibility. The database has no SQL foreign keys inside JSON payloads. Operational transfers and audit records persist. Scenario loading replaces only simulated inventory.

src/forecast.js selects demand estimates. src/planner.js projects dated arrivals, expiry and daily demand, then allocates feasible batches and computes residual procurement. src/safety-stock.js calculates the optional variability reserve. src/copilot.js formats evidence from the same snapshot and plan. Each approval recomputes the network plan inside the reservation transaction. Receipt moves units between the two batches atomically. Declining a proposal excludes that lot on the specified route for the departure date.
