// Read the public production alias. Only exercise the refusal path with the public switch off.
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
const output = process.env.QA_OUTPUT || "artifacts/production";
const url = "https://bythen-mocha.vercel.app/";
const release = process.argv[2];
assert.match(release, /^[0-9a-f]{12}$/);
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const failures = [];
const checks = [];
try {
  for (const width of [1440, 768, 390, 320]) {
    const page = await browser.newPage({
      viewport: { width, height: width === 1440 ? 930 : width === 768 ? 1024 : 844 },
    });
    page.setDefaultTimeout(18000);
    page.on("pageerror", () => failures.push("page error"));
    page.on("console", (m) => {
      if (m.type() === "error") failures.push("console error");
    });
    page.on("request", (req) => {
      if (new URL(req.url()).hostname === "api.centaur.io")
        failures.push("provider called from browser");
    });
    let posts = 0;
    page.on("response", (response) => {
      if (!["document", "script", "fetch", "xhr"].includes(response.request().resourceType()))
        return;
      if (response.request().method() === "POST") posts++;
      checks.push(
        response
          .text()
          .then((value) => {
            if (
              /PRIVATE_TEXT|PRIVATE_NAME|local-simulation|x-api-key|postgres(ql)?:\/\/|rec-e-0907|CENTAUR_API_KEY|test-group-/i.test(
                value,
              )
            )
              failures.push("unexpected data in browser");
            if (response.status() >= 400) failures.push("response status " + response.status());
          })
          .catch(() => failures.push("could not inspect response")),
      );
    });
    const response = await page.goto(url + (width === 320 ? "?verify=engine" : ""), {
      waitUntil: "networkidle",
      timeout: 35000,
    });
    assert.equal(response.status(), 200);
    assert.match(response.headers()["content-security-policy"], /frame-ancestors 'none'/);
    const button = (name) => page.getByRole("button", { name }).first();
    const shot = async (name) => {
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(280);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.screenshot({
        path: output + "/" + name + width + ".png",
        fullPage: !(await page.locator("dialog[open]").count()),
      });
    };
    await shot("composer");
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.textContent), "Skip to question");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await page.locator("dialog[open]").waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => document.activeElement.textContent), "Methodology");
    await button("Data status").click();
    const facts = page.locator(".facts");
    const report = await facts.innerText();
    console.log(width, report.split("\n").join(" "));
    assert.ok(
      report.includes(release) &&
        report.includes("Production") &&
        !report.includes("reload needed"),
    );
    await shot("connection");
    await button("Check again").click();
    await page.waitForLoadState("networkidle");
    await page.keyboard.press("Escape");
    const slider = page.getByRole("slider");
    const t = Number(await slider.inputValue());
    await slider.press("ArrowLeft");
    assert.equal(Number(await slider.inputValue()), t - 60000);
    await slider.press("ArrowRight");
    await button("Minimum traders").click();
    await page.locator("dialog input").fill("4");
    await button("Set threshold").click();
    await button("Minimum traders, 4").waitFor();
    if (report.includes("Off")) {
      await button("Run investigation").click();
      const warning = page.getByRole("alert");
      await warning.waitFor();
      assert.match(await warning.innerText(), /Live reads are disabled/);
      assert.equal(await page.locator(".metric,.timeline").count(), 0);
      await shot("unavailable");
      assert.equal(posts, 3);
    }
    await Promise.all(checks);
    await page.close();
  }
  assert.deepEqual(failures, []);
  console.log("Release, layout, keyboard, disclosure and browser isolation checks passed.");
} finally {
  await browser.close();
}
