import assert from "node:assert/strict";
import { unstable_dev } from "wrangler";
import { randomBytes } from "node:crypto";

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
const directory = await mkdtemp(join(tmpdir(), "medrelay-workerd-"));
const sessionSecret = randomBytes(32).toString("hex");
const key = randomBytes(32).toString("hex");
const startWorker = (extraVars = {}) =>
  unstable_dev("cloudflare/worker.mjs", {
    local: true,
    persist: true,
    persistTo: directory,
    ip: "127.0.0.1",
    port: 0,
    vars: {
      MEDRELAY_ADMIN_KEY: key,
      SESSION_SECRET: sessionSecret,
      ...extraVars,
    },
    experimental: { disableExperimentalWarning: true },
  });
let worker = await startWorker();
async function saveCoverage(epoch) {
  if (!process.env.MEDRELAY_TEST_COVERAGE_DIR) return;
  for (const area of ["router", "operations", "simulation"]) {
    const result = await worker.fetch("/__measure/" + area);
    assert.equal(result.status, 200);
    await writeFile(
      join(
        process.env.MEDRELAY_TEST_COVERAGE_DIR,
        "worker-" + epoch + "-" + area + ".json",
      ),
      await result.text(),
    );
  }
}
try {
  const api = (path, body) =>
    worker.fetch("/api/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        authorization: "Bearer " + key,
        "content-type": "application/json",
      },
      body: body && JSON.stringify(body),
    });
  assert.equal((await worker.fetch("/api/records")).status, 401);
  assert.equal(
    (
      await api("simulate/load?workspace=simulation", {
        scenario: "three-facility",
      })
    ).status,
    200,
  );
  assert.equal(
    (await (await api("records")).json()).records.facilities.length,
    0,
  );
  const plan = await (await api("plan?workspace=simulation")).json();
  const offer = plan.proposals[0];
  const approve = () => api("transfer/approve?workspace=simulation", offer);
  const approvals = await Promise.all([approve(), approve()]);
  assert.deepEqual(approvals.map((r) => r.status).sort(), [201, 409]);
  const transfer = await approvals.find((r) => r.status === 201).json();
  await saveCoverage(1);
  await worker.stop();
  worker = await startWorker();
  const restored = await (await api("records?workspace=simulation")).json();
  assert.equal(
    restored.records.transfers.find((t) => t.id === transfer.id).status,
    "approved",
  );
  const sumStock = (records) =>
    records.batches.reduce((units, lot) => units + lot.quantity, 0);
  const receive = () =>
    api("transfer/receive?workspace=simulation", { id: transfer.id });
  assert.equal((await receive()).status, 200);
  assert.equal((await receive()).status, 409);
  const received = await (await api("records?workspace=simulation")).json();
  assert.equal(sumStock(received.records), sumStock(restored.records));
  const after = await (await api("plan?workspace=simulation")).json();
  assert.ok(
    after.decisions.summaryMetrics.totalUnmetUnits <
      plan.decisions.summaryMetrics.totalUnmetUnits,
  );
  const next = after.proposals[0];
  const decline = await api("transfer/reject?workspace=simulation", next);
  assert.equal(decline.status, 201);
  const revised = await (await api("plan?workspace=simulation")).json();
  assert.ok(
    !revised.proposals.some(
      (p) =>
        p.from === next.from &&
        p.to === next.to &&
        p.product === next.product &&
        p.lot === next.lot,
    ),
  );
  console.log(
    "Worker scenario, isolation, concurrent approval, receipt and recalculation passed",
  );
  await saveCoverage(2);
  await worker.stop();
  worker = await startWorker({ MEDRELAY_ADMIN_KEY: "" });
  assert.equal((await worker.fetch("/healthz")).status, 503);
  assert.equal((await worker.fetch("/")).status, 200);
  await saveCoverage(3);
  await worker.stop();
  worker = await startWorker({ MEDRELAY_MEMBERS: "[" });
  const unavailable = await worker.fetch("/api/records");
  assert.equal(unavailable.status, 503);
  assert.deepEqual(await unavailable.json(), {
    error: "Workspace service unavailable.",
  });
  if (process.env.MEDRELAY_TEST_COVERAGE_DIR) {
    const measured = await worker.fetch("/__measure/router");
    await writeFile(
      join(process.env.MEDRELAY_TEST_COVERAGE_DIR, "worker-4-router.json"),
      await measured.text(),
    );
  }
} finally {
  await worker.stop();
  await rm(directory, { recursive: true, force: true });
}
