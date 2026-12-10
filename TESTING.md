# Verification

Use Node 24 and a local Google Chrome installation for the browser checks.

```sh
npm ci
npm run format:check
npm run lint
npm run typecheck
npm run coverage
npm run cf:check
npm run test:worker
npm run a11y
npm audit
node scripts/forecast-benchmark.js
node scripts/planner-benchmark.js
```

The coverage command enforces 95% line coverage across modules executed by the Node suite. Browser JavaScript and the Worker adapter are exercised separately. The Node figure cannot establish whole-application coverage. Type checking currently covers demand-model, forecast, safety-stock and UTC date arithmetic. Prettier checks the new Worker and verification tooling. ESLint covers application and test code.

The Worker test creates temporary local credentials and tests scenario loading, workspace isolation, concurrent approval, duplicate receipt, replanning and rejection in a local Cloudflare runtime. The browser audit uses a seeded in-memory Node server. Axe scans seven views at widths 390, 820 and 1440 in light and dark themes with reduced motion. Keyboard checks cover transfer dialog activation, Escape, focus restoration and mobile menu operation. Lighthouse measures each of the seven directly addressable views. Manual screen-reader and assistive-device testing remains outstanding.
