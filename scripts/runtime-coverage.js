"use strict";
// Compile temporary copies with identical source coordinates in every runtime.
// The measurement endpoint exists only inside the locally generated test entry.
const fs = require("node:fs");
const assert = require("node:assert/strict");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createInstrumenter } = require("istanbul-lib-instrument");
const { createCoverageMap } = require("istanbul-lib-coverage");
const { createContext } = require("istanbul-lib-report");
const reports = require("istanbul-reports");
const root = path.resolve(__dirname, "..");
const dir = fs.mkdtempSync(path.join(root, ".instrumented-"));
const raw = path.join(dir, "measurements");
fs.mkdirSync(raw);
const sources = [
  "server.js",
  "web/app.js",
  "cloudflare/worker.mjs",
  "cloudflare/workspace.mjs",
  ...fs.readdirSync(path.join(root, "src")).map((f) => "src/" + f),
];
const empty = createCoverageMap({});
function run(args, env = {}) {
  execFileSync(process.execPath, args, {
    cwd: dir,
    stdio: "inherit",
    env: { ...process.env, ...env },
  });
}
function report(label, map) {
  const context = createContext({
    dir: path.join(root, "coverage", label),
    coverageMap: map,
  });
  for (const format of ["html", "lcovonly", "json", "text"])
    reports.create(format).execute(context);
}
async function measure() {
  for (const file of [
    "test",
    "scripts",
    "web",
    "cloudflare",
    "index.html",
    "wrangler.jsonc",
    "package.json",
  ]) {
    fs.cpSync(path.join(root, file), path.join(dir, file), { recursive: true });
  }
  for (const relative of sources) {
    const instrumenter = createInstrumenter({
      esModules: relative.endsWith(".mjs"),
      compact: false,
      coverageGlobalScope: "globalThis",
      coverageGlobalScopeFunc: false,
    });
    const source = path.join(root, relative);
    const compiled = instrumenter.instrumentSync(
      fs.readFileSync(source, "utf8"),
      source,
    );
    const target = path.join(dir, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, compiled);
    empty.addFileCoverage(instrumenter.lastFileCoverage());
  }
  const hook = path.join(dir, "collect.cjs");
  fs.writeFileSync(
    hook,
    `process.on('exit', () => { if (globalThis.__coverage__) require('node:fs').writeFileSync(require('node:path').join(${JSON.stringify(raw)}, 'node-' + process.pid + '.json'), JSON.stringify(globalThis.__coverage__)); });`,
  );
  run(
    [
      "--test",
      ...fs
        .readdirSync(path.join(dir, "test"))
        .filter((f) => f.endsWith(".test.js"))
        .map((f) => "test/" + f),
    ],
    { NODE_OPTIONS: '--require "' + hook + '"' },
  );
  const entry = path.join(dir, "cloudflare/worker.mjs");
  fs.renameSync(entry, path.join(dir, "cloudflare/instrumented.mjs"));
  fs.writeFileSync(
    entry,
    `import base, { Workspace as Base } from './instrumented.mjs';
    export class Workspace extends Base {
      fetch(req) { return new URL(req.url).pathname.startsWith('/__measure/') ? Response.json(globalThis.__coverage__) : super.fetch(req); }
    }
    export default { fetch(req, env) {
      const path = new URL(req.url).pathname;
      if (path === '/__measure/router') return Response.json(globalThis.__coverage__);
      if (path.startsWith('/__measure/')) return env.WORKSPACE.getByName(path.split('/')[2]).fetch(req);
      return base.fetch(req,env);
    } };`,
  );
  run(["scripts/build.js"]);
  run(["scripts/worker-smoke.mjs"], { MEDRELAY_TEST_COVERAGE_DIR: raw });
  const { createServer } = require(path.join(dir, "server.js"));
  const { openStore } = require(path.join(dir, "src/data.js"));
  const { createAuth } = require(path.join(dir, "src/auth.js"));
  const store = openStore(":memory:");
  const {today,plus} = require(path.join(dir,"src/dates.js"));
  store.save("facilities",{code:"TEST",name:"Trial Clinic"});
  store.save("products",{code:"TRIAL",name:"Trial product",strength:"1",form:"Pack"});
  store.save("inbound",{ref:"LATE",facility:"TEST",product:"TRIAL",lot:"LOT1",quantity:11,arrival:plus(today(),-1),expiry:plus(today(),14)});
  store.save("policies",{facility:"TEST",product:"TRIAL",reserve:2,leadDays:3});
  const server = createServer(store, {
    auth: createAuth({
      adminKey: "coverage-local-admin",
      viewerKey: "coverage-local-viewer",
    }),
    sandboxSeed: "three-facility",
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await require("playwright").chromium.launch({
      channel: "chrome",
    });
    const page = await browser.newPage({
      viewport: { width: 1440, height: 960 },
    });
    await page.goto("http://127.0.0.1:" + server.address().port);
    const login = async (key) => {
      await page.locator("#login-form [name=accessKey]").fill(key);
      await page.locator("#login-form button[type=submit]").click();
    };
    await login("incorrect-test-key");
    await page.waitForFunction(() =>
      globalThis.document
        .querySelector("#notice")
        .textContent.includes("Invalid access key"),
    );
    await login("coverage-local-admin");
    await page.waitForSelector("#load-three:visible");
    await page.locator("#load-three").click();
    await page.waitForSelector(".dashboard-kpis");
    await page.waitForFunction(() =>
      globalThis.document
        .querySelector("#notice")
        .textContent.includes("Loaded"),
    );
    for (const view of [
      "records",
      "predictions",
      "transfers",
      "procurement",
      "reports",
      "settings",
    ])
      await page.locator('[data-view="' + view + '"]').click();
    const navigate = (view) =>
      page.locator('[data-view="' + view + '"]').click();
    const action = (name) =>
      page
        .locator('[data-action="' + name + '"]')
        .first()
        .click();
    const notice = (text) =>
      page.waitForFunction(
        (value) =>
          globalThis.document
            .querySelector("#notice")
            .textContent.includes(value),
        text,
      );
    await navigate("reports");
    await action("ask-chip");
    await notice("Inventory answer updated");
    await page
      .locator("#copilot-form [name=question]")
      .fill("Which batches expire?");
    await page.locator("#copilot-form button[type=submit]").click();
    await notice("Inventory answer updated");
    await navigate("predictions");
    await page.selectOption("#sim-days", "21");
    await notice("Simulation updated");
    await navigate("transfers");
    assert.equal(await page.locator("[data-action=approve]").count(), 0);
    await action("reset-sim");
    await notice("reset to baseline");
    await action("slip-proposal");
    assert.equal(await page.locator("dialog").isVisible(), true);
    await action("close-slip");
    await action("approve");
    await notice("donor batch reserved");
    await action("slip-transfer");
    assert.equal(await page.locator("dialog").isVisible(), true);
    await action("close-slip");
    await action("receive");
    await notice("receipt recorded");
    await action("reject");
    await notice("Proposal declined");
    await navigate("records");
    for (const kind of [
      "products",
      "demand",
      "routes",
      "policies",
      "inbound",
      "batches",
      "facilities",
    ]) {
      await page.selectOption("#kind", kind);
      assert.equal(await page.locator("#kind").inputValue(), kind);
    }
    await action("edit");
    assert.ok(await page.locator("#record [name=code]").inputValue());
    await page.locator("#record [name=code]").fill("QA");
    await page.locator("#record [name=name]").fill("Verification Clinic");
    await page.locator("#record button[type=submit]").click();
    await notice("Record saved");
    const csv = page.locator("#import input[type=file]");
    await csv.setInputFiles({
      name: "facilities.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("code,name\nQA2,Second Clinic"),
    });
    await page.locator("#import button[type=submit]").click();
    await notice("1 records imported");
    await page
      .locator("tr")
      .filter({ hasText: "Second Clinic" })
      .locator("[data-action=delete-record]")
      .click();
    await notice("Record deleted");
    assert.equal(
      await page.getByText("Second Clinic", { exact: true }).count(),
      0,
    );
    const download = page.waitForEvent("download");
    await action("template");
    assert.equal((await download).suggestedFilename(), "facilities.csv");
    await navigate("settings");
    await action("settings-workspace");
    await notice("Viewing operational inventory");
    assert.equal(await page.locator("#restore-form").isVisible(), true);
    await navigate("predictions");
    assert.equal(await page.getByRole("heading",{name:"Needs demand history"}).isVisible(),true);
    await navigate("procurement");
    await action("incoming-orders");
    assert.equal(await page.locator("#kind").inputValue(),"inbound");
    await action("receive-order");
    await notice("received into inventory");
    assert.equal(store.get("batches","TEST|TRIAL|LOT1").quantity,11);
    await navigate("settings");
    const backup = await page.request.get(
      "http://127.0.0.1:" + server.address().port + "/api/backup",
    );
    assert.equal(backup.status(), 200);
    await page
      .locator("#restore-form input[type=file]")
      .setInputFiles({
        name: "backup.json",
        mimeType: "application/json",
        buffer: Buffer.from(await backup.text()),
      });
    await page.locator("#restore-form button[type=submit]").click();
    await notice("records restored");
    await action("settings-workspace");
    await notice("Simulation turned on");
    await action("load-regional");
    await notice("Regional Network");
    await page.locator("#theme-switch").click();
    assert.equal(
      await page.locator("#theme-switch").getAttribute("aria-pressed"),
      "true",
    );
    page.once("dialog", (dialog) => dialog.accept());
    await page.locator("#reset-db").click();
    await notice("Simulation cleared");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("#workspace-menu").click();
    await page.locator("[data-view=settings]").focus();
    await page.keyboard.press("Escape");
    assert.equal(
      await page.locator("#workspace-menu").getAttribute("aria-expanded"),
      "false",
    );
    await page.setViewportSize({ width: 1440, height: 960 });
    await page.locator("#logout-btn").click();
    await page.waitForSelector("#login-form");
    await login("coverage-local-viewer");
    await notice("Signed in as viewer");
    await navigate("records");
    assert.equal(await page.locator("#record").count(), 0);
    fs.writeFileSync(
      path.join(raw, "browser.json"),
      JSON.stringify(await page.evaluate(() => globalThis.__coverage__)),
    );
    await page.route("**/api/auth/status*",route => route.abort());
    await page.reload();
    await page.waitForFunction(() => globalThis.document.querySelector("#notice").textContent.length>0);
    assert.equal(await page.locator("#content").getAttribute("aria-busy"),"false");
    fs.writeFileSync(path.join(raw,"browser-offline.json"),JSON.stringify(await page.evaluate(() => globalThis.__coverage__)));
  } finally {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
    store.db.close();
  }
  const combined = createCoverageMap(empty.toJSON());
  for (const runtime of ["node", "worker", "browser"]) {
    const measured = createCoverageMap({});
    for (const f of fs.readdirSync(raw).filter((f) => f.startsWith(runtime)))
      measured.merge(JSON.parse(fs.readFileSync(path.join(raw, f))));
    // Merging on canonical paths counts a statement only once in the denominator.
    combined.merge(measured);
    report(runtime, measured);
  }
  for (const [label, include] of Object.entries({
    shared: (f) => f.includes("/src/") && !f.endsWith("/data.js"),
    router: (f) => f.endsWith("/cloudflare/worker.mjs"),
    durableObject: (f) => f.endsWith("/cloudflare/workspace.mjs"),
  })) {
    const subset = createCoverageMap({});
    for (const file of combined.files().filter(include))
      subset.addFileCoverage(combined.fileCoverageFor(file));
    report(label, subset);
  }
  report("combined", combined);
  const gaps = [];
  for (const filename of combined.files()) {
    const data = combined.fileCoverageFor(filename);
    const file = path.relative(root, filename);
    for (const [id, count] of Object.entries(data.s))
      if (!count)
        gaps.push({ file, kind: "statement", location: data.statementMap[id] });
    for (const [id, count] of Object.entries(data.f))
      if (!count)
        gaps.push({
          file,
          kind: "function",
          name: data.fnMap[id].name,
          location: data.fnMap[id].loc,
        });
    for (const [id, counts] of Object.entries(data.b))
      counts.forEach((count, arm) => {
        if (!count)
          gaps.push({
            file,
            kind: data.branchMap[id].type,
            arm,
            location: data.branchMap[id].locations[arm],
          });
      });
  }
  fs.writeFileSync(
    path.join(root, "coverage/combined/gaps.json"),
    JSON.stringify(gaps, null, 2),
  );
}
measure()
  .finally(() => fs.rmSync(dir, { recursive: true, force: true }))
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
