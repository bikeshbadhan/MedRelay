export default {
  mutate: ['src/forecast.js','src/demand-model.js','src/safety-stock.js','src/planner.js','src/auth.js','src/facility-access.js','src/store.js','src/http-handler.js'],
  testRunner: 'command',
  commandRunner: { command: 'node --test test/*.test.js' },
  coverageAnalysis: 'off',
  concurrency: 4,
  reporters: ['clear-text','html','json'],
  incremental: true,
  thresholds: { high: 95, low: 75, break: 0 },
  timeoutMS: 3000
};
