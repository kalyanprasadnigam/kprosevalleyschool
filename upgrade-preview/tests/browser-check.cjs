"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const base = "http://127.0.0.1:4173/upgrade-preview/";
const pages = ["index.html", "about.html", "admission.html", "gallery.html", "contact.html"];
const viewports = [
  { name: "desktop-1440", width: 1440, height: 1000 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "mobile-390", width: 390, height: 844 },
  { name: "mobile-360", width: 360, height: 800 }
];

(async () => {
  const browser = await chromium.launch({ headless: true });
  const failures = [];
  const report = [];
  const artifactDir = path.join(process.cwd(), "artifacts", "public-website");
  fs.mkdirSync(artifactDir, { recursive: true });

  try {
    for (const viewport of viewports) {
      const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
      const page = await context.newPage();

      for (const file of pages) {
        const pageErrors = [];
        const consoleErrors = [];
        page.removeAllListeners("pageerror");
        page.removeAllListeners("console");
        page.on("pageerror", error => pageErrors.push(error.message));
        page.on("console", message => {
          if (message.type() === "error") consoleErrors.push(message.text());
        });

        const url = base + file;
        const started = Date.now();
        try {
          const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
          assert.ok(response && response.status() === 200, file + " should return HTTP 200");
          await page.locator("main#main-content").waitFor({ state: "visible" });
          await page.locator("main h1").waitFor({ state: "visible" });
          await page.waitForTimeout(350);

          const layout = await page.evaluate(() => ({
            title: document.title,
            width: document.documentElement.clientWidth,
            scrollWidth: document.documentElement.scrollWidth,
            heading: document.querySelector("main h1")?.innerText?.trim(),
            images: [...document.images].map(img => ({ alt: img.getAttribute("alt"), src: img.currentSrc || img.src })),
            links: [...document.querySelectorAll("a[href]")].map(a => a.getAttribute("href")),
            resources: performance.getEntriesByType("resource").map(r => ({ name: r.name, duration: Math.round(r.duration), size: r.transferSize || 0 })),
            navigation: (() => { const nav = performance.getEntriesByType("navigation")[0]; return nav ? { domContentLoadedMs: Math.round(nav.domContentLoadedEventEnd), loadEventMs: Math.round(nav.loadEventEnd), transferSize: nav.transferSize || 0 } : null; })()
          }));

          assert.ok(layout.title.length > 0, file + " should have a document title");
          assert.ok(layout.heading, file + " should have a visible primary heading");
          const loginLink = page.locator("#mainNav .nav-login");
          assert.equal(await loginLink.count(), 1, file + " should expose exactly one header Login link");
          assert.equal((await loginLink.textContent()).trim().replace(/\s+/g, " "), "Login ↗", file + " header action should be labelled Login");
          assert.equal(await loginLink.getAttribute("href"), "../school-portal/login.html", file + " Login should target the shared role-aware sign-in page");
          const searchToggle = page.locator("#siteSearchToggle");
          assert.equal(await searchToggle.count(), 1, file + " should expose one accessible site search control");
          if (viewport.width <= 680) {
            await page.locator("#menuToggle").click();
            await searchToggle.waitFor({ state: "visible" });
          }
          if (await searchToggle.isVisible()) {
            await searchToggle.click();
            await page.locator("#siteSearchPanel").waitFor({ state: "visible" });
            await page.locator("#siteSearchResults a").last().focus();
            await page.keyboard.press("Tab");
            assert.equal(await page.locator("#siteSearchClose").evaluate(el => document.activeElement === el), true, file + " search dialog should trap keyboard focus");
            await page.locator("#siteSearchInput").fill("admission");
            const admissionResult = page.locator('#siteSearchResults a[href="admission.html"]').first();
            await admissionResult.waitFor({ state: "visible" });
            assert.ok((await admissionResult.innerText()).toLowerCase().includes("admission"), file + " search should return the Admissions page");
            await page.keyboard.press("Escape");
            await page.locator("#siteSearchPanel").waitFor({ state: "hidden" });
            assert.equal(await searchToggle.getAttribute("aria-expanded"), "false", file + " search should close on Escape");
          } else {
            assert.ok(viewport.width > 680 && viewport.width <= 900,
              file + " search control should be available outside the compact tablet navigation");
          }

          assert.ok(layout.scrollWidth <= layout.width + 2,
            file + " horizontal overflow at " + viewport.name + ": " + layout.scrollWidth + " > " + layout.width);
          assert.ok(layout.images.length >= 3, file + " should include school imagery");
          for (const image of layout.images) {
            assert.ok(image.alt && image.alt.trim(), file + " has an image without descriptive alt text: " + image.src);
          }

          for (const href of layout.links) {
            if (!href || /^(?:https?:|mailto:|tel:|javascript:|data:)/i.test(href)) continue;
            const target = new URL(href, url);
            if (target.origin !== new URL(base).origin) continue;
            if (target.hash && (!target.pathname || target.pathname === new URL(url).pathname)) {
              const id = decodeURIComponent(target.hash.slice(1));
              if (id) assert.equal(await page.evaluate(anchorId => Boolean(document.getElementById(anchorId)), id), true, file + " has a broken in-page anchor: " + href);
              continue;
            }
            const linkResponse = await context.request.get(target.toString());
            assert.ok(linkResponse.status() < 400, file + " has a broken local link: " + href + " (" + linkResponse.status() + ")");
          }

          if (file === "contact.html" && viewport.width <= 680) {
            const actionLink = page.locator(".page-contact .learning-card a.text-link").first();
            const margins = await actionLink.evaluate(el => {
              const style = getComputedStyle(el);
              return { left: parseFloat(style.marginLeft), right: parseFloat(style.marginRight) };
            });
            assert.ok(margins.left >= 0 && margins.right >= 0,
              "Contact action links must not inherit the Gallery image's negative mobile margins");
          }

          if (viewport.width <= 680) {
            const toggle = page.locator("#menuToggle");
            await toggle.click();
            assert.equal(await toggle.getAttribute("aria-expanded"), "true", file + " mobile navigation should open");
            await loginLink.waitFor({ state: "visible", timeout: 2000 });
            assert.equal(await loginLink.isVisible(), true, file + " Login link should be visible in the open mobile menu");
            await page.keyboard.press("Escape");
            assert.equal(await toggle.getAttribute("aria-expanded"), "false", file + " mobile navigation should close on Escape");
            assert.equal(await toggle.evaluate(el => document.activeElement === el), true,
              file + " should restore focus to the navigation toggle after Escape");
            await toggle.click();
            await page.mouse.click(12, viewport.height - 12);
            assert.equal(await toggle.getAttribute("aria-expanded"), "false", file + " navigation should close after outside click");
            await toggle.click();
            await page.setViewportSize({ width: 768, height: 1024 });
            await page.waitForTimeout(120);
            assert.equal(await toggle.getAttribute("aria-expanded"), "false", file + " navigation should reset when leaving the mobile breakpoint");
            assert.equal(await page.locator("#mainNav").evaluate(nav => nav.classList.contains("is-open")), false,
              file + " mobile menu styling should reset at tablet width");
            await page.setViewportSize({ width: viewport.width, height: viewport.height });
            await page.waitForTimeout(120);
          }

          await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
          await page.waitForTimeout(450);
          const brokenImages = await page.locator("img").evaluateAll(images => images.filter(img => img.complete && img.naturalWidth === 0).map(img => img.currentSrc || img.src));
          assert.deepEqual(brokenImages, [], file + " should load all school images: " + brokenImages.join(", "));
          if (viewport.width === 1440 || viewport.width === 390) {
            await page.evaluate(() => {
              if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
              document.documentElement.style.scrollBehavior = "auto";
              document.body.style.scrollBehavior = "auto";
              window.scrollTo({ top: 0, left: 0, behavior: "instant" });
              document.documentElement.scrollTop = 0;
              document.body.scrollTop = 0;
            });
            await page.waitForFunction(() => window.scrollY === 0, null, { timeout: 3000 });
            await page.waitForTimeout(150);
            await page.screenshot({
              path: path.join(artifactDir, file.replace(".html", "") + "-" + viewport.name + ".png"),
              fullPage: true,
              animations: "disabled"
            });
          }

          assert.deepEqual(pageErrors, [], file + " should not throw browser JavaScript errors: " + pageErrors.join(" | "));
          assert.deepEqual(consoleErrors, [], file + " should not emit browser console errors: " + consoleErrors.join(" | "));
          const localAssets = layout.resources.filter(resource => resource.name.startsWith(new URL(base).origin));
          assert.ok(localAssets.some(resource => resource.name.endsWith("/premium.css")), file + " should load premium.css");
          assert.ok(localAssets.some(resource => resource.name.endsWith("/school-site.js")), file + " should load school-site.js");

          report.push({
            page: file,
            viewport: viewport.name,
            result: "PASS",
            loadMs: Date.now() - started,
            resources: layout.resources.length,
            resourceBytes: layout.resources.reduce((total, resource) => total + resource.size, 0),
            maxResourceMs: Math.max(0, ...layout.resources.map(resource => resource.duration)),
            navigation: layout.navigation,
            heading: layout.heading.replace(/\s+/g, " ").slice(0, 90)
          });
          console.log("PASS " + file + " @ " + viewport.name + " (" + (Date.now() - started) + "ms)");
        } catch (error) {
          failures.push(file + " @ " + viewport.name + ": " + error.message);
          report.push({ page: file, viewport: viewport.name, result: "FAIL", error: error.message });
          console.error("FAIL " + file + " @ " + viewport.name + ": " + error.message);
        }
      }
      await context.close();
    }
  } finally {
    await browser.close();
  }

  fs.writeFileSync(path.join(artifactDir, "report.json"), JSON.stringify({ generatedAt: new Date().toISOString(), report, failures }, null, 2));
  console.log("\nBrowser checks: " + (report.length - failures.length) + "/" + report.length + " passed.");
  if (failures.length) {
    console.error(failures.join("\n"));
    process.exitCode = 1;
  }
})();