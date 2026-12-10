import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import lighthouse from "lighthouse";
import { launch } from "chrome-launcher";
import { createServer } from "../server.js";
import { openStore } from "../src/data.js";
import { createAuth } from "../src/auth.js";
import assert from "node:assert/strict";

const store = openStore(":memory:");
const server = createServer(store, {
  auth: createAuth({ openAccess: true }),
  sandboxSeed: "three-facility",
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
let browser;
try {
  const url = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
  });
  const page = await context.newPage();
  await page.goto(url);
  await page.waitForFunction(() =>
    document.querySelector("#content .dashboard-kpis"),
  );
  const failures = [];
  for (const width of [390, 820, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(
        (value) => localStorage.setItem("medrelay-theme", value),
        theme,
      );
      await page.goto(url);
      await page.waitForSelector("#content .dashboard-kpis");
      for (const view of [
        "intelligence",
        "records",
        "predictions",
        "transfers",
        "procurement",
        "reports",
        "settings",
      ]) {
        if (
          (await page.locator("#workspace-menu").isVisible()) &&
          (await page
            .locator("#workspace-menu")
            .getAttribute("aria-expanded")) === "false"
        )
          await page.locator("#workspace-menu").click();
        await page.locator('[data-view="' + view + '"]').click();
        const { violations } = await new AxeBuilder({ page }).analyze();
        console.log(
          width,
          theme,
          view,
          violations.map((v) => [v.id, v.impact, v.nodes[0]?.target]),
        );
        failures.push(
          ...violations.filter((v) =>
            ["critical", "serious"].includes(v.impact),
          ),
        );
      }
    }
  }
  await page.locator('[data-view="transfers"]').focus();
  await page.keyboard.press("Enter");
  const slip = page.getByRole("button", { name: "Authorization slip" }).first();
  await slip.focus();
  await page.keyboard.press("Enter");
  await page.locator("dialog[open]").waitFor();
  failures.push(
    ...(await new AxeBuilder({ page }).analyze()).violations.filter((v) =>
      ["critical", "serious"].includes(v.impact),
    ),
  );
  await page.keyboard.press("Escape");
  assert.equal(
    await slip.evaluate((el) => el === document.activeElement),
    true,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  const menu = page.locator("#workspace-menu");
  await menu.focus();
  await page.keyboard.press("Enter");
  assert.equal(await menu.getAttribute("aria-expanded"), "true");
  await page.keyboard.press("Escape");
  assert.equal(await menu.getAttribute("aria-expanded"), "false");
  await page.goto(url);
  const chrome = await launch({ chromeFlags: ["--headless", "--no-sandbox"] });
  try {
    for (const view of [
      "intelligence",
      "records",
      "predictions",
      "transfers",
      "procurement",
      "reports",
      "settings",
    ]) {
      const target = url + "/?view=" + view;
      for (const formFactor of ["mobile", "desktop"]) {
        const { lhr } = await lighthouse(target, {
          formFactor,
          screenEmulation:
            formFactor === "desktop"
              ? {
                  mobile: false,
                  width: 1440,
                  height: 900,
                  deviceScaleFactor: 1,
                  disabled: false,
                }
              : undefined,
          port: chrome.port,
          onlyCategories: [
            "performance",
            "accessibility",
            "best-practices",
            "seo",
          ],
          logLevel: "error",
        });
        console.log(
          "Lighthouse",
          view,
          formFactor,
          Object.fromEntries(
            Object.entries(lhr.categories).map(([k, v]) => [k, v.score * 100]),
          ),
        );
        assert.equal(lhr.categories.accessibility.score, 1, view);
      }
    }
  } finally {
    await chrome.kill();
  }
  assert.equal(failures.length, 0);
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
  store.db.close();
}
