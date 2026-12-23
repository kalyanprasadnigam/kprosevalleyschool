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

const sampleClass = { id: "class-1", className: "Class 6", sectionName: "A", academicYear: "2026-2027" };
const sampleStudent = { id: "student-1", admissionNumber: "KPRV-001", fullName: "Sample Student", className: "Class 6", sectionName: "A", academicYear: "2026-2027", isActive: 1 };
async function mockApi(page, admin = true) {
  await page.route("**/api/**", async route => {
    const pathname = new URL(route.request().url()).pathname;
    let body = {};
    if (pathname === "/api/auth/me") body = admin ? { user: { username: "ci-admin", role: "admin", mustChangePassword: false } } : { user: { username: "ci-student", role: "student", mustChangePassword: false } };
    else if (pathname === "/api/admin/class-sections") body = { classSections: [sampleClass] };
    else if (pathname === "/api/admin/students") body = { students: [sampleStudent], hasMore: false };
    else if (pathname === "/api/admin/accounts") body = { accounts: [] };
    else if (pathname === "/api/admin/teacher-assignments") body = { assignments: [] };
    else if (pathname === "/api/admin/students/import/history") body = { batches: [], hasMore: false };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
}

(async () => {
  const failures = [];
  let browser;
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on("pageerror", error => failures.push(error.message));
    await mockApi(page, true);
    await page.goto(`http://127.0.0.1:${address.port}/school-portal/admin.html`);
    await page.locator("#dashboard").waitFor({ state: "visible" });
    await page.getByText("Sample Student").waitFor();
    if (await page.locator("#loginPanel").isVisible()) throw new Error("Login panel remained visible after mocked Admin session restore");
    if (!(await page.locator("#welcome").textContent()).includes("ci-admin")) throw new Error("Admin identity was not rendered");

    await page.locator("#addStudent").click();
    if (!(await page.locator("#studentDialog").evaluate(dialog => dialog.open))) throw new Error("Add student dialog did not open");
    if (await page.locator("#dialogTitle").textContent() !== "Add student") throw new Error("Add student dialog title is incorrect");
    await page.locator("#cancel").click();
    await page.locator('[data-edit="student-1"]').click();
    if (!(await page.locator("#studentDialog").evaluate(dialog => dialog.open))) throw new Error("Edit student dialog did not open");
    if (await page.locator("#admission").inputValue() !== "KPRV-001") throw new Error("Edit student dialog did not load the selected record");
    await page.locator("#cancel").click();

    await page.locator('[data-tab="classes"]').click();
    await page.locator('[data-class-edit="class-1"]').click();
    if (!(await page.locator("#classSectionDialog").evaluate(dialog => dialog.open))) throw new Error("Edit class dialog did not open");
    if (await page.locator("#editClassName").inputValue() !== "Class 6") throw new Error("Edit class dialog did not load the selected record");
    await page.locator("#cancelClassEdit").click();

    const studentsTab = page.locator('[data-tab="students"]');
    await studentsTab.focus();
    await page.keyboard.press("ArrowRight");
    if (await page.locator('[data-tab="classes"]').getAttribute("aria-selected") !== "true") throw new Error("ArrowRight did not activate Classes tab");
    await page.keyboard.press("End");
    if (await page.locator('[data-tab="accounts"]').getAttribute("aria-selected") !== "true") throw new Error("End did not activate Accounts tab");
    await page.locator("#accountListSummary").waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    if (overflow) throw new Error("Admin dashboard has horizontal page overflow at 390px");
    if (failures.length) throw new Error("Browser page errors: " + failures.join("; "));

    const nonAdmin = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await mockApi(nonAdmin, false);
    await nonAdmin.goto(`http://127.0.0.1:${address.port}/school-portal/admin.html`);
    await nonAdmin.locator("#loginPanel").waitFor({ state: "visible" });
    if (await nonAdmin.locator("#dashboard").isVisible()) throw new Error("Non-admin session was allowed to see the dashboard");
    await page.locator("#logout").click();
    await page.locator("#loginPanel").waitFor({ state: "visible" });
    if (await page.locator("#dashboard").isVisible()) throw new Error("Dashboard remained visible after logout");
    console.log("Admin browser smoke checks passed: session restore, student data, student/class dialogs, keyboard tabs, mobile overflow, non-admin UI gate, and logout.");
    await nonAdmin.close();
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})();
