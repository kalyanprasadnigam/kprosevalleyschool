const { createServer } = require("node:http");
const { readFile, stat } = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");

const root = path.resolve(process.cwd(), "..");
const mime = { ".html": "text/html; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8" };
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
    const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
    page.on("pageerror", error => errors.push(error.message));
    page.on("requestfailed", request => console.error("Request failed:", request.url(), request.failure()?.errorText));
    let role = "teacher";
    let signedIn = false;
    let forcePasswordChange = false;
    let parentCheckoutRequests = 0;
    let parentVerifyRequests = 0;
    await page.route("https://sdk.cashfree.com/js/v3/cashfree.js", route => route.fulfill({
      status: 200, contentType: "application/javascript",
      body: 'window.Cashfree = function () { return { checkout: async function () { return { paymentDetails: { paymentMessage: "SUCCESS" } }; } }; };'
    }));
    await page.route("**/api/**", async route => {
      const request = route.request();
      const pathname = new URL(request.url()).pathname;
      let status = 200, body = {};
      if (pathname === "/api/auth/me") {
        if (!signedIn) { status = 401; body = { error: "Authentication required." }; }
        else body = { user: { username: "browser-" + role, role, mustChangePassword: forcePasswordChange } };
      } else if (pathname === "/api/auth/login" && request.method() === "POST") {
        signedIn = true;
        body = { user: { username: "browser-" + role, role, mustChangePassword: forcePasswordChange }, csrfToken: "mock-csrf" };
      } else if (pathname === "/api/auth/logout") {
        signedIn = false; body = { success: true };
      } else if (pathname === "/api/auth/change-password") {
        forcePasswordChange = false;
        body = { success: true };
      } else if (pathname === "/api/teacher/assignments") {
        body = { teacher: { fullName: "Sample Teacher", staffCode: "T-01" }, assignments: [
          { classSectionId: "class-1", className: "Class 6", sectionName: "A", academicYear: "2026-2027", studentCount: 24 }
        ], summary: { assignedSections: 1, studentsAcrossAssignedSections: 24 } };
      } else if (pathname === "/api/student/profile") {
        body = { student: { fullName: "Sample Student", admissionNumber: "KPRV-001", admissionDate: "2026-04-01", className: "Class 6", sectionName: "A", academicYear: "2026-2027", status: "Active" } };
      } else if (pathname === "/api/parent/children") {
        body = { parent: { fullName: "Sample Parent" }, children: [
          { fullName: "Sample Child", admissionNumber: "KPRV-002", className: "Class 5", sectionName: "B", academicYear: "2026-2027", admissionDate: "2026-04-02" }
        ] };
      } else if (pathname === "/api/parent/fees/00000000-0000-4000-8000-000000000002/checkout" && request.method() === "POST") {
        parentCheckoutRequests++;
        body = { paymentId: "00000000-0000-4000-8000-000000000003", orderId: "kprv_00000000000040008000000000000003", paymentSessionId: "cashfree_session_test", amountPaise: 45000, mode: "sandbox" };
      } else if (pathname === "/api/parent/fees/verify" && request.method() === "POST") {
        parentVerifyRequests++;
        body = { success: true, receiptNumber: "KPRV-2026-CF123456" };
      } else if (pathname === "/api/parent/fees/payments/00000000-0000-4000-8000-000000000001/receipt") {
        body = { receipt: { receiptNumber: "KPRV-2026-AB12CD34", studentName: "Sample Child", admissionNumber: "KPRV-002", className: "Class 5", sectionName: "B", feeTitle: "Monthly fee", feeTypeLabel: "Regular / Monthly Fee", academicYear: "2026-2027", periodLabel: "December 2026", chargeAmountPaise: 90000, amountPaise: 45000, paymentProvider: "cashfree", providerPaymentId: "123456789", issuedAt: "2026-12-23T10:00:00.000Z" } };
      } else if (pathname === "/api/parent/fees") {
        body = { feeCharges: [
          { id: "00000000-0000-4000-8000-000000000002", latestPaymentId: "00000000-0000-4000-8000-000000000001", childName: "Sample Child", title: "Monthly fee", periodLabel: "December 2026", amountPaise: 90000, paidPaise: 45000, balancePaise: 45000, status: "part_paid", dueDate: "2026-12-31" }
        ] };
      }
      console.log("API mock:", request.method(), pathname, "=>", status, "role:", role, "signedIn:", signedIn);
      await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    });

    for (const selectedRole of ["teacher", "student", "parent"]) {
      role = selectedRole; signedIn = true; errors.length = 0;
      const documentResponse = await page.goto("http://127.0.0.1:" + address.port + "/school-portal/" + role + ".html");
      console.log("Role document:", selectedRole, "status:", documentResponse?.status(), "title:", await page.title(), "body:", (await page.locator("body").innerText()).slice(0,180));
      try { await page.locator("#dashboard").waitFor({ state: "visible", timeout: 12000 }); } catch (error) { console.error("Role dashboard failed:", selectedRole, "url:", page.url(), "page errors:", errors, "dashboard:", await page.locator("#dashboardMessage").textContent().catch(() => "")); throw error; }
      // Dashboard visibility precedes the async refresh finally-block; wait until controls are re-enabled before keyboard traversal.
      await page.waitForFunction(() => {
        const refresh = document.querySelector("#refreshBtn");
        return !refresh || !refresh.disabled;
      });
      const accessibility = await page.evaluate(() => {
        const visible = element => {
          const style = getComputedStyle(element);
          return style.display !== "none" && style.visibility !== "hidden" && element.getClientRects().length > 0;
        };
        const duplicateIds = [...document.querySelectorAll("[id]")].map(node => node.id)
          .filter((id, index, ids) => ids.indexOf(id) !== index);
        const unnamedControls = [...document.querySelectorAll("input, select, textarea, button")]
          .filter(visible)
          .filter(element => {
            if (element.tagName === "BUTTON") {
              return !(element.innerText.trim() || element.getAttribute("aria-label") || element.getAttribute("aria-labelledby") || element.getAttribute("title"));
            }
            if (element.type === "hidden") return false;
            return !(element.labels?.length || element.getAttribute("aria-label") || element.getAttribute("aria-labelledby"));
          })
          .map(element => element.outerHTML.slice(0, 180));
        const imagesWithoutAlt = [...document.images].filter(visible)
          .filter(image => !image.hasAttribute("alt")).map(image => image.src);
        const unnamedLinks = [...document.querySelectorAll("a[href]")].filter(visible)
          .filter(link => !(link.innerText.trim() || link.getAttribute("aria-label") || link.getAttribute("aria-labelledby") || link.title))
          .map(link => link.outerHTML.slice(0, 180));
        const positiveTabindex = [...document.querySelectorAll("[tabindex]")]
          .filter(element => Number(element.getAttribute("tabindex")) > 0)
          .map(element => element.outerHTML.slice(0, 180));
        const headings = [...document.querySelectorAll("h1")].filter(visible).length;
        const mainLandmarks = [...document.querySelectorAll("main,[role=" + JSON.stringify("main") + "]")].filter(visible).length;
        const documentTitle = document.title.trim();
        return { duplicateIds, unnamedControls, imagesWithoutAlt, unnamedLinks, positiveTabindex, headings, mainLandmarks, documentTitle };
      });
      if (accessibility.duplicateIds.length) throw new Error(selectedRole + " portal has duplicate IDs: " + accessibility.duplicateIds.join(", "));
      if (accessibility.unnamedControls.length) throw new Error(selectedRole + " portal has controls without accessible names: " + accessibility.unnamedControls.join(" | "));
      if (accessibility.imagesWithoutAlt.length) throw new Error(selectedRole + " portal has images without alt attributes: " + accessibility.imagesWithoutAlt.join(", "));
      if (accessibility.unnamedLinks.length) throw new Error(selectedRole + " portal has links without accessible names: " + accessibility.unnamedLinks.join(" | "));
      if (accessibility.positiveTabindex.length) throw new Error(selectedRole + " portal uses positive tabindex values: " + accessibility.positiveTabindex.join(" | "));
      if (accessibility.headings !== 1) throw new Error(selectedRole + " portal should expose exactly one visible H1; found " + accessibility.headings);
      if (selectedRole === "parent") {
        const feeTable = await page.locator("#parentFeeTableWrap table").evaluate(table => ({
          label: table.getAttribute("aria-label"),
          headers: [...table.querySelectorAll("thead th")].map(header => header.getAttribute("scope"))
        }));
        if (!feeTable.label || feeTable.headers.length !== 8 || feeTable.headers.some(scope => scope !== "col")) {
          throw new Error("Parent fee table must have an accessible name and eight column-scoped headers: " + JSON.stringify(feeTable));
        }
      }
      if (accessibility.mainLandmarks !== 1) throw new Error(selectedRole + " portal should expose exactly one visible main landmark; found " + accessibility.mainLandmarks);
      if (!accessibility.documentTitle) throw new Error(selectedRole + " portal document title is empty");
      await page.keyboard.press("Tab");
      const keyboardFocus = await page.evaluate(() => {
        const active = document.activeElement;
        const style = active ? getComputedStyle(active) : null;
        return {
          moved: Boolean(active && active !== document.body),
          outlineStyle: style?.outlineStyle || "none",
          outlineWidth: Number.parseFloat(style?.outlineWidth || "0"),
          boxShadow: style?.boxShadow || "none"
        };
      });
      if (!keyboardFocus.moved) throw new Error(selectedRole + " portal did not move keyboard focus on Tab");
      if (!(keyboardFocus.outlineWidth > 0 && keyboardFocus.outlineStyle !== "none") && keyboardFocus.boxShadow === "none") {
        throw new Error(selectedRole + " portal keyboard focus has no visible outline or shadow: " + JSON.stringify(keyboardFocus));
      }
      // Walk the keyboard sequence rather than checking only the first focused element.
      const tabStops = await page.evaluate(() => [...document.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]'
      )].filter(element => {
        const style = getComputedStyle(element);
        return style.display !== "none" && style.visibility !== "hidden" && element.getClientRects().length > 0;
      }).length);
      const visitedTabStops = new Set(await page.evaluate(() => {
        const element = document.activeElement;
        if (!element || element === document.body || element === document.documentElement) return [];
        return [element.id || element.getAttribute("aria-label") || (element.tagName + ":" + (element.innerText || element.value || "").trim().slice(0, 40))];
      }));
      for (let step = 1; step < Math.min(tabStops, 12); step++) {
        await page.keyboard.press("Tab");
        const focused = await page.evaluate(() => {
          const element = document.activeElement;
          if (!element || element === document.body || element === document.documentElement) return null;
          return element.id || element.getAttribute("aria-label") || (element.tagName + ":" + (element.innerText || element.value || "").trim().slice(0, 40));
        });
        if (focused) visitedTabStops.add(focused);
      }
      if (visitedTabStops.size < Math.min(3, tabStops)) {
        throw new Error(selectedRole + " portal keyboard Tab sequence did not reach multiple distinct controls: " + JSON.stringify([...visitedTabStops]));
      }
      if (selectedRole === "teacher") {
        await page.getByText("Sample Teacher").waitFor();
        await page.getByText("Class 6").waitFor();
      } else if (selectedRole === "student") {
        await page.locator("#studentName").getByText("Sample Student").waitFor();
        if (await page.locator("#admissionDetail").textContent() !== "KPRV-001") throw new Error("Student profile details did not render");
      } else {
        await page.getByText("Sample Child").first().waitFor();
        await page.locator("#parentFeeRows").getByText("Monthly fee").waitFor();
        if (!(await page.locator("#parentFeeRows").textContent()).includes("450.00")) throw new Error("Parent fee balance did not render");
        await page.locator("#parentFeeRows a.fee-receipt").waitFor();
        if (!(await page.locator("#parentFeeRows a.fee-receipt").getAttribute("href")).includes("00000000-0000-4000-8000-000000000001")) throw new Error("Parent receipt link was not scoped to the latest verified payment");
        await page.locator("#parentFeeRows button.fee-pay").click();
        await page.getByText("Payment verified successfully.", { exact: false }).waitFor();
        if (parentCheckoutRequests !== 1 || parentVerifyRequests !== 1) throw new Error("Parent Pay now did not complete the mocked secure checkout/verification flow");
        await page.locator("#parentFeeRows a.fee-receipt").click();
        await page.locator("#receiptCard").waitFor({ state: "visible" });
        if ((await page.locator("#paymentMode").textContent()) !== "Online · Cashfree") throw new Error("Parent online receipt payment mode did not render");
        if ((await page.locator("#paymentReference").textContent()) !== "123456789") throw new Error("Parent online receipt reference did not render");
      }
      for (const width of [1440, 768, 390, 360, 320]) {
        await page.setViewportSize({ width, height: 844 });
        await page.waitForTimeout(50);
        const layout = await page.evaluate(() => ({
          viewport: document.documentElement.clientWidth,
          page: document.documentElement.scrollWidth,
          body: document.body.scrollWidth
        }));
        if (layout.page > layout.viewport + 1 || layout.body > layout.viewport + 1) {
          throw new Error(selectedRole + " portal overflows at " + width + "px: " + JSON.stringify(layout));
        }
      }
      await page.emulateMedia({ reducedMotion: "reduce" });
      const reducedMotion = await page.evaluate(() => {
        const logo = document.querySelector(".login-logo, .brand img, header img");
        const button = document.querySelector("button");
        return {
          preference: matchMedia("(prefers-reduced-motion: reduce)").matches,
          logoFound: Boolean(logo),
          logoAnimation: logo ? getComputedStyle(logo).animationName : "missing",
          logoDuration: logo ? getComputedStyle(logo).animationDuration : "0s",
          buttonTransition: button ? getComputedStyle(button).transitionDuration : "0s",
          scrollBehavior: getComputedStyle(document.documentElement).scrollBehavior
        };
      });
      if (!reducedMotion.preference) throw new Error(selectedRole + " portal did not receive reduced-motion preference");
      if (reducedMotion.logoAnimation !== "none" || reducedMotion.logoDuration.split(",").some(value => Number.parseFloat(value) > 0)) {
        throw new Error(selectedRole + " portal logo animation remains active under reduced motion: " + JSON.stringify(reducedMotion));
      }
      if (reducedMotion.buttonTransition.split(",").some(value => Number.parseFloat(value) > 0)) {
        throw new Error(selectedRole + " portal button transition remains active under reduced motion: " + JSON.stringify(reducedMotion));
      }
      if (reducedMotion.scrollBehavior !== "auto") {
        throw new Error(selectedRole + " portal smooth scrolling remains active under reduced motion: " + JSON.stringify(reducedMotion));
      }
      await page.setViewportSize({ width: 1280, height: 850 });
      await page.emulateMedia({ reducedMotion: "no-preference" });
      if (errors.length) throw new Error(selectedRole + " portal browser errors: " + errors.join("; "));
    }

    // Exercise mandatory first-login password change and logout on every role dashboard.
    for (const selectedRole of ["teacher", "student", "parent"]) {
      role = selectedRole; signedIn = false; forcePasswordChange = true;
      await page.goto("http://127.0.0.1:" + address.port + "/school-portal/" + role + ".html");
      await page.locator("#loginView").waitFor({ state: "visible" });
      for (const width of [1440, 768, 390, 360, 320]) {
        await page.setViewportSize({ width, height: 844 });
        const loginBounds = await page.locator("#loginView").evaluate(node => {
          const rect = node.getBoundingClientRect();
          return { left: rect.left, right: rect.right, width: rect.width, viewport: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth };
        });
        if (loginBounds.left < -1 || loginBounds.right > loginBounds.viewport + 1 || loginBounds.scroll > loginBounds.viewport + 1) {
          throw new Error(selectedRole + " login panel escapes the viewport at " + width + "px: " + JSON.stringify(loginBounds));
        }
      }
      await page.setViewportSize({ width: 1280, height: 850 });
      await page.keyboard.press("Tab");
      const loginFirstFocus = await page.evaluate(() => ({
        id: document.activeElement.id,
        outlineStyle: getComputedStyle(document.activeElement).outlineStyle,
        outlineWidth: Number.parseFloat(getComputedStyle(document.activeElement).outlineWidth)
      }));
      if (loginFirstFocus.id !== "username") {
        throw new Error(selectedRole + " login keyboard focus should start at username: " + JSON.stringify(loginFirstFocus));
      }
      if (!(loginFirstFocus.outlineWidth > 0 && loginFirstFocus.outlineStyle !== "none")) {
        throw new Error(selectedRole + " login username focus indicator is not visible: " + JSON.stringify(loginFirstFocus));
      }
      await page.keyboard.press("Tab");
      if (await page.evaluate(() => document.activeElement.id) !== "password") {
        throw new Error(selectedRole + " login Tab order should move from username to password");
      }
      await page.keyboard.press("Tab");
      if (!(await page.evaluate(() => document.activeElement.matches("#loginForm button[type=submit]")))) {
        throw new Error(selectedRole + " login Tab order should move from password to submit");
      }
      await page.locator("#username").fill("browser-" + role);
      await page.locator("#password").fill("Temporary-Password-123!");
      await page.locator("#loginForm button[type=submit]").click();
      await page.locator("#passwordView").waitFor({ state: "visible" });
      await page.locator("#currentPassword").fill("Temporary-Password-123!");
      await page.locator("#newPassword").fill("Updated-Password-123!");
      await page.locator("#confirmPassword").fill("Updated-Password-123!");
      await page.locator("#passwordForm button[type=submit]").click();
      await page.locator("#dashboard").waitFor({ state: "visible" });
      if (forcePasswordChange) throw new Error(selectedRole + " mandatory password change was not cleared");
      await page.locator("#logoutBtn").click();
      await page.locator("#loginView").waitFor({ state: "visible" });
      if (signedIn) throw new Error(selectedRole + " logout did not clear the mocked session");
    }

    role = "teacher"; signedIn = false;
    await page.goto("http://127.0.0.1:" + address.port + "/school-portal/login.html");
    await page.locator("#username").fill("browser-teacher");
    await page.locator("#password").fill("Temporary-Password-123!");
    await page.locator("#loginForm button[type=submit]").click();
    await page.waitForURL("**/school-portal/teacher.html");
    role = "student"; signedIn = true;
    await page.goto("http://127.0.0.1:" + address.port + "/school-portal/teacher.html");
    await page.locator("#loginView").waitFor({ state: "visible" });
    if (errors.length) throw new Error("Role isolation browser errors: " + errors.join("; "));
    console.log("Role portal browser smoke checks passed: shared Login routing, Teacher, Student, Parent, parent receipt, mandatory password change, logout and wrong-role isolation.");
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})();
