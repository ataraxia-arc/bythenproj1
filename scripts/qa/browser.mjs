import { chromium } from "playwright";
import { strict as assert } from "node:assert";
import { mkdir } from "node:fs/promises";

const base = "http://127.0.0.1:" + (process.env.QA_PORT ?? 4173);
const path = process.env.QA_OUTPUT ?? "artifacts/qa";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const problems = [];
const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
const page = await context.newPage();
page.setDefaultTimeout(5500);
await mkdir(path, { recursive: true });
let calls = 0;
page.on("pageerror", (e) => problems.push(e.message.slice(0, 100)));
page.on("console", (m) => {
  if (m.type() === "error") problems.push(m.text().slice(0, 120));
});
page.on("response", async (response) => {
  if (response.request().method() === "POST") {
    calls++;
    const result = await response.text();
    if (/PRIVATE_TEXT|PRIVATE_NAME|local-simulation|x-api-key|postgres:\/\//i.test(result))
      problems.push("Response disclosure");
  }
});
const btn = (name) => page.getByRole("button", { name }).first();
const check = async (name, width, height) => {
  await page.setViewportSize({ width, height });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(260);
  await page.screenshot({
    path: path + "/" + name + width + ".png",
    fullPage: !(await page.locator("dialog[open]").count()),
  });
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    name + " overflow " + width,
  );
};
const metric = async (text) =>
  assert.equal((await page.locator(".metric").innerText()).replace(/\s+/g, " "), text);
try {
  await page.goto(base + "/?verify=engine", { waitUntil: "networkidle" });
  await btn("Methodology").focus();
  await page.keyboard.press("Enter");
  await page.locator("dialog[open]").waitFor();
  await page.keyboard.press("Escape");
  await page.locator("dialog").waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Methodology");
  await btn("Data status").click();
  console.log(await page.locator(".facts").innerText());
  await page.keyboard.press("Escape");
  const range = page.getByRole("slider");
  const initial = await range.inputValue();
  await range.press("ArrowLeft");
  assert.equal(Number(initial) - Number(await range.inputValue()), 60000);
  await range.press("ArrowRight");
  await btn("Minimum traders").click();
  await page.locator("dialog input").fill("0");
  assert.ok(await btn("Set threshold").isDisabled());
  await page.keyboard.press("Escape");
  await btn("Edit publication").click();
  await check("dates", 390, 844);
  const field = page.locator("dialog input").nth(1);
  const prev = await field.inputValue();
  await field.fill("2000-01-01T00:00");
  assert.ok(await btn("Apply times").isDisabled());
  await field.fill(prev);
  await btn("Apply times").click();
  await check("start", 1440, 900);
  await btn("Run investigation").click();
  await page.locator(".spin").waitFor();
  await page.locator(".result").waitFor();
  await metric("2 observed / 3 requested");
  assert.equal(await page.locator(".timeline li").count(), 7);
  assert.equal(await page.locator(".point").count(), 4);
  assert.equal(await page.locator(".counted").count(), 2);
  assert.equal(await page.evaluate(() => document.activeElement.id), "verdict");
  const before = calls;
  for (const [w, h] of [
    [1440, 940],
    [768, 1024],
    [390, 844],
    [320, 690],
  ])
    await check("result", w, h);
  await btn("Keep cutoff").click();
  await metric("2 observed / 2 requested");
  await btn("Reset claim").click();
  await btn("Keep count").click();
  await metric("3 observed / 3 requested");
  await check("corrected", 390, 844);
  await check("corrected", 320, 690);
  await page.setViewportSize({ width: 390, height: 844 });
  const support = await page.locator(".when-summary button").innerText();
  await page.locator(".when-summary button").click();
  assert.match(await page.locator("dialog h2").innerText(), /505/);
  await btn("Exclude publication").click();
  await metric("3 observed / 3 requested");
  assert.notEqual(await page.locator(".when-summary button").innerText(), support);
  await check("excluded", 390, 844);
  await btn("Restore publication").click();
  assert.equal(await page.locator(".when-summary button").innerText(), support);
  await page.keyboard.press("Escape");
  await btn("Copy conclusion").click();
  await btn("Copied").waitFor();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(copied, /Observed qualifying traders: 3/);
  assert.match(copied, /\.345 UTC/);
  await btn("Reset claim").click();
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  await btn("Copy conclusion").click();
  await page.locator("dialog textarea").waitFor();
  assert.match(
    await page.locator("dialog textarea").inputValue(),
    /Observed qualifying traders: 2/,
  );
  await page.keyboard.press("Escape");
  await page.locator(".exclude").first().click();
  await metric("2 observed / 3 requested");
  await page.getByLabel("Filter publications").selectOption("excluded");
  assert.equal(await page.locator(".timeline li").count(), 1);
  await btn("Restore all").click();
  await page.getByLabel("Filter publications").selectOption("all");
  await page.getByLabel("Asset", { exact: true }).selectOption("ETH");
  await metric("At least 1 observed / 3 requested");
  assert.ok(await btn("Keep count").isDisabled());
  await check("partial", 768, 1024);
  await page.getByLabel("Asset", { exact: true }).selectOption("SOL");
  await metric("0 observed / 3 requested");
  await check("empty", 390, 844);
  await page.getByLabel("Asset", { exact: true }).selectOption("BTC");
  await page.getByLabel("Position", { exact: true }).selectOption("short");
  await metric("0 observed / 3 requested");
  assert.equal(calls, before);
  await btn("New investigation").click();
  await btn("24h").click();
  assert.equal(await page.getByLabel("Position", { exact: true }).inputValue(), "short");
  assert.equal(await page.locator(".timeline").count(), 0);
  await btn("Run investigation").click();
  await btn("Retry investigation").waitFor();
  assert.match(await page.getByRole("alert").innerText(), /rate-limited/);
  await check("rate", 390, 844);
  assert.equal(calls, before + 1);
  assert.deepEqual(problems, []);
  console.log(
    "Built-server simulation passed including clipboard, adjustments, exclusion, restoration, partial, empty and zero extra server calls.",
    calls,
  );
} catch (e) {
  console.log(problems, (await page.locator("body").innerText()).slice(0, 1300));
  throw e;
} finally {
  await browser.close();
}
