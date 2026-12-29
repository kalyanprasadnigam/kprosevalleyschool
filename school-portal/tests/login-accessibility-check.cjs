"use strict";

const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { readFile, stat } = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");

const root = path.resolve(process.cwd(), "..");
const mime = { ".html": "text/html; charset=utf-8", ".png": "image/png" };
const server = createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    const file = path.resolve(root, "." + pathname);
    if (!file.startsWith(root + path.sep)) throw new Error("Invalid path");
    const info = await stat(file);
    if (!info.isFile()) throw new Error("Not a file");
    res.writeHead(200, { "content-type": mime[path.extname(file)] || "application/octet-stream" });
    res.end(await readFile(file));
  } catch {
    res.writeHead(404);
    res.end("Not found");
  }
});

(async () => {
  let browser;
  const errors = [];
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1280, height: 850 } });
    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/auth/me", route => route.fulfill({
      status: 401, contentType: "application/json", body: JSON.stringify({ error: "Authentication required." })
    }));
    await page.route("**/api/auth/login", route => route.fulfill({
      status: 401, contentType: "application/json", body: JSON.stringify({ error: "Invalid username or password." })
    }));

    const response = await page.goto("http://127.0.0.1:" + address.port + "/school-portal/login.html");
    assert.equal(response.status(), 200, "Shared Login should load successfully");
    assert.equal(await page.locator("main").count(), 1, "Login should expose one main landmark");
    assert.equal(await page.locator("h1:visible").count(), 1, "Login should expose one visible primary heading");
    assert.ok((await page.title()).trim(), "Login document title must not be empty");
    assert.equal(await page.locator('label[for="username"]').count(), 1, "Username must have an explicit label");
    assert.equal(await page.locator('label[for="password"]').count(), 1, "Password must have an explicit label");
    assert.equal(await page.locator("#message").getAttribute("role"), "status", "Login feedback must use a status role");
    assert.equal(await page.locator("#message").getAttribute("aria-live"), "polite", "Login feedback must be announced politely");
    assert.equal(await page.locator("#submitBtn").getAttribute("type"), "submit", "Primary action must submit the login form");
    assert.equal(await page.locator("#username").getAttribute("autocomplete"), "username");
    assert.equal(await page.locator("#password").getAttribute("autocomplete"), "current-password");

    const duplicateIds = await page.evaluate(() => [...document.querySelectorAll("[id]")].map(el => el.id).filter((id, i, ids) => ids.indexOf(id) !== i));
    assert.deepEqual(duplicateIds, [], "Login must not contain duplicate IDs");
    const unnamed = await page.locator("input:not([type=hidden])").evaluateAll(inputs => inputs.filter(input => !input.labels?.length && !input.getAttribute("aria-label") && !input.getAttribute("aria-labelledby")).map(input => input.outerHTML));
    assert.deepEqual(unnamed, [], "Every visible input must have an accessible name");

    for (const width of [1440, 768, 390, 360, 320]) {
      await page.setViewportSize({ width, height: 800 });
      const layout = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        document: document.documentElement.scrollWidth,
        body: document.body.scrollWidth
      }));
      assert.ok(layout.document <= layout.viewport + 1 && layout.body <= layout.viewport + 1,
        "Shared Login must not overflow horizontally at " + width + "px: " + JSON.stringify(layout));
    }

    await page.setViewportSize({ width: 1280, height: 850 });
    const firstFocus = await page.evaluate(() => ({
      id: document.activeElement.id,
      outlineStyle: getComputedStyle(document.activeElement).outlineStyle,
      outlineWidth: parseFloat(getComputedStyle(document.activeElement).outlineWidth)
    }));
    assert.equal(firstFocus.id, "username", "Autofocus should place initial keyboard focus in the username field");
    await page.keyboard.press("Tab");
    const keyboardFocus = await page.evaluate(() => ({
      id: document.activeElement.id,
      outlineStyle: getComputedStyle(document.activeElement).outlineStyle,
      outlineWidth: parseFloat(getComputedStyle(document.activeElement).outlineWidth),
      boxShadow: getComputedStyle(document.activeElement).boxShadow
    }));
    assert.equal(keyboardFocus.id, "password", "Tab should move from username to password");
    assert.ok(
      (keyboardFocus.outlineWidth > 0 && keyboardFocus.outlineStyle !== "none") || keyboardFocus.boxShadow !== "none",
      "Keyboard focus must have a visible outline or focus ring after keyboard navigation"
    );
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.id), "submitBtn", "Tab should move from password to the primary submit action");

    await page.locator("#username").fill("invalid-user");
    await page.locator("#password").fill("invalid-password");
    await page.locator("#password").press("Enter");
    await page.locator("#message").waitFor({ state: "visible" });
    assert.match(await page.locator("#message").innerText(), /Invalid username or password/);
    assert.equal(await page.evaluate(() => document.activeElement.id), "password", "Failed sign-in should return focus to password for correction");
    assert.equal(await page.locator("#password").inputValue(), "", "Failed sign-in should clear the password field");
    assert.equal(await page.locator("#submitBtn").isEnabled(), true, "Submit action must be re-enabled after a failed request");

    await page.emulateMedia({ reducedMotion: "reduce" });
    const motion = await page.evaluate(() => ({
      preference: matchMedia("(prefers-reduced-motion: reduce)").matches,
      logoAnimation: getComputedStyle(document.querySelector(".hero-logo")).animationName,
      logoDuration: getComputedStyle(document.querySelector(".hero-logo")).animationDuration,
      submitTransition: getComputedStyle(document.querySelector("#submitBtn")).transitionDuration
    }));
    assert.equal(motion.preference, true);
    assert.equal(motion.logoAnimation, "none", "Floating logo animation must stop for reduced-motion users");
    assert.ok(motion.logoDuration.split(",").every(value => parseFloat(value) === 0), "Logo animation duration must be zero");
    assert.ok(motion.submitTransition.split(",").every(value => parseFloat(value) === 0), "Button transitions must stop for reduced-motion users");
    assert.deepEqual(errors, [], "Shared Login must not throw browser JavaScript errors");

    console.log("PASS shared Login accessibility: landmarks, labels, status announcements, keyboard focus, failed-login recovery, 320–1440px layout and reduced motion.");
    await context.close();
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})();
