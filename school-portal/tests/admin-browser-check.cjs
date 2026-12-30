const { createServer } = require("node:http");
const { readFile, stat, mkdir } = require("node:fs/promises");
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
const archivedStudent = { id: "student-2", admissionNumber: "KPRV-002", fullName: "Archived Student", className: "Class 6", sectionName: "A", academicYear: "2026-2027", isActive: 0 };
const sampleFee = { id: "fee-1", title: "Monthly fee", periodLabel: "December 2026", academicYear: "2026-2027", feeType: "monthly", feeTypeLabel: "Regular / Monthly Fee", studentId: "student-1", studentName: "Sample Student", admissionNumber: "KPRV-001", className: "Class 6", sectionName: "A", amountPaise: 90000, paidPaise: 0, balancePaise: 90000, status: "pending", dueDate: "2026-12-31" };
async function mockApi(page, admin = true) {
  await page.route("**/api/**", async route => {
    const pathname = new URL(route.request().url()).pathname;
    let body = {};
    if (pathname === "/api/auth/me") body = admin ? { user: { username: "ci-admin", role: "admin", mustChangePassword: false } } : { user: { username: "ci-student", role: "student", mustChangePassword: false } };
    else if (pathname === "/api/admin/class-sections") body = { classSections: [sampleClass] };
    else if (pathname === "/api/admin/students") body = { students: [sampleStudent, archivedStudent], hasMore: false };
    else if (pathname === "/api/admin/accounts") body = { accounts: [] };
    else if (pathname === "/api/admin/teacher-assignments") body = { assignments: [] };
    else if (pathname === "/api/admin/students/import/history") body = { batches: globalThis.__importCommitted ? [{ id: "00000000-0000-4000-8000-000000000001", fileName: "students-test.xlsx", status: "completed", createdAt: "2026-12-25T01:00:00.000Z", totalRows: 1, validRows: 1, invalidRows: 0, importedRows: 1 }] : [], hasMore: false };
    else if (pathname === "/api/admin/students/import/preview" && route.request().method() === "POST") {
      const upload = route.request().postData() || "";
      const invalidUpload = upload.includes("invalid-students.xlsx");
      const oversizedAccountUpload = upload.includes("21-students.xlsx");
      if (invalidUpload) body = { batchId: "00000000-0000-4000-8000-000000000002", summary: { totalRows: 2, validRows: 1, invalidRows: 1 }, rows: [{ rowNumber: 2, admissionNumber: "KPRV-CI-VALID-002", fullName: "Valid Preview Student", className: "Class 6", sectionName: "A", admissionDate: "2026-12-25", errors: [] }, { rowNumber: 3, admissionNumber: "KPRV-CI-BAD-002", fullName: "", className: "Unknown Class", sectionName: "Z", admissionDate: "", errors: ["Full name is required", "Class / section not found"] }] };
      else if (oversizedAccountUpload) body = { batchId: "00000000-0000-4000-8000-000000000003", summary: { totalRows: 21, validRows: 21, invalidRows: 0 }, rows: Array.from({ length: 21 }, (_, i) => ({ rowNumber: i + 2, admissionNumber: "KPRV-CI-BULK-" + String(i + 1).padStart(3, "0"), fullName: "Bulk Preview Student " + (i + 1), className: "Class 6", sectionName: "A", admissionDate: "2026-12-25", errors: [] })) };
      else body = { batchId: "00000000-0000-4000-8000-000000000001", summary: { totalRows: 1, validRows: 1, invalidRows: 0 }, rows: [{ rowNumber: 2, admissionNumber: "KPRV-CI-IMPORT-001", fullName: "CI Import Student", className: "Class 6", sectionName: "A", admissionDate: "2026-12-25", errors: [] }] };
    }
    else if (pathname === "/api/admin/students/import/commit" && route.request().method() === "POST") { globalThis.__importCommitted = true; body = { success: true, importedCount: 1, studentAccountsCreated: 1, createdAccounts: [{ admissionNumber: "KPRV-CI-IMPORT-001", fullName: "CI Import Student", username: "stu-kprvci001-ab12cd", temporaryPassword: "Temporary-CI-Password-123!" }], message: "Student records imported successfully." }; }
    else if (pathname === "/api/admin/profile" && route.request().method() === "GET") body = { profile: { username: "integration-admin" } };
    else if (pathname === "/api/admin/audit-logs") {
      const query = new URL(route.request().url()).searchParams;
      const offset = Number(query.get("offset") || 0);
      body = offset === 0 ? { logs: [
        { id: "audit-1", actorUsername: "integration-admin", action: "student.create", entityType: "student", entityId: "student-1", details: { fullName: "<Sample Student>" }, createdAt: "2026-12-24T01:00:00.000Z" },
        { id: "audit-2", actorUsername: "System", action: "admin.bootstrap", entityType: "user", entityId: "admin-1", details: { username: "integration-admin" }, createdAt: "2026-12-23T01:00:00.000Z" }
      ], limit: 50, offset: 0, hasMore: true } : { logs: [
        { id: "audit-3", actorUsername: "integration-admin", action: "fee.payment.manual", entityType: "fee_payment", entityId: "payment-1", details: { amountPaise: 90000 }, createdAt: "2026-12-22T01:00:00.000Z" }
      ], limit: 50, offset, hasMore: false };
    }
    else if (pathname === "/api/admin/profile" && route.request().method() === "PATCH") body = { success: true, profile: { username: "admin-updated" }, message: "Administrator username updated successfully." };
    else if (pathname === "/api/admin/class-sections/class-1" && route.request().method() === "PATCH") body = { success: true, classSection: { ...sampleClass, className: "Class 7" } };
    else if (pathname === "/api/admin/fees/charges" && route.request().method() === "GET") body = { feeCharges: [sampleFee], hasMore: false };
    else if (pathname === "/api/admin/fees/charges" && route.request().method() === "POST") body = { success: true, createdCount: 1, chargeIds: ["fee-new"] };
    else if (/^\/api\/admin\/fees\/charges\/[^/]+\/payments$/.test(pathname) && route.request().method() === "GET") body = { charge: { id: "fee-1", title: "Monthly fee", studentName: "Sample Student", admissionNumber: "KPRV-001" }, payments: [{ paymentId: "00000000-0000-4000-8000-000000000001", provider: "manual", amountPaise: 45000, status: "success", receiptNumber: "KPRV-2026-AB12CD34", verifiedAt: "2026-12-23T10:00:00.000Z" }] };
    else if (/^\/api\/admin\/fees\/charges\/[^/]+\/payments$/.test(pathname) && route.request().method() === "POST") body = { success: true, paymentId: "00000000-0000-4000-8000-000000000001", receiptNumber: "KPRV-2026-AB12CD34" };
    else if (pathname === "/api/admin/fees/payments/00000000-0000-4000-8000-000000000001/receipt") body = { receipt: { receiptNumber: "KPRV-2026-AB12CD34", studentName: "Sample Student", admissionNumber: "KPRV-001", className: "Class 6", sectionName: "A", feeTitle: "Monthly fee", feeTypeLabel: "Regular / Monthly Fee", academicYear: "2026-2027", periodLabel: "December 2026", chargeAmountPaise: 90000, amountPaise: 45000, issuedAt: "2026-12-23T10:00:00.000Z" } };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
}

(async () => {
  const failures = [];
  let browser;
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const artifactDir = path.resolve(process.cwd(), "test-artifacts", "admin");
  await mkdir(artifactDir, { recursive: true });
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.addInitScript(() => { window.__receiptPrintCalled = false; window.print = () => { window.__receiptPrintCalled = true; }; });
    page.on("pageerror", error => failures.push(error.message));
    await mockApi(page, true);
    await page.goto(`http://127.0.0.1:${address.port}/school-portal/admin.html`);
    await page.evaluate(() => document.querySelector("#loginPanel").classList.remove("hidden"));
    await page.screenshot({ path: path.join(artifactDir, "admin-login-desktop.png"), fullPage: true });
    await page.evaluate(() => { document.querySelector("#loginPanel").classList.add("hidden"); document.querySelector("#passwordPanel").classList.remove("hidden"); });
    await page.screenshot({ path: path.join(artifactDir, "admin-password-change-desktop.png"), fullPage: true });
    await page.locator("#passwordPanel .password-control button").first().click();
    if (await page.locator("#currentPassword").getAttribute("type") !== "text") throw new Error("Forced password-change current-password visibility toggle failed");
    await page.locator("#passwordPanel .password-control button").first().click();
    await page.locator("#passwordPanel .password-control button").nth(1).click();
    if (await page.locator("#newPassword").getAttribute("type") !== "text") throw new Error("Forced password-change new-password visibility toggle failed");
    await page.locator("#passwordPanel .password-control button").nth(1).click();
    await page.evaluate(() => document.querySelector("#passwordPanel").classList.add("hidden"));
    try { await page.locator("#dashboard").waitFor({ state: "visible", timeout: 12000 }); } catch (error) { console.error("Admin page errors:", failures); console.error("Login message:", await page.locator("#loginMsg").textContent().catch(() => "unavailable")); throw error; }
    await page.getByText("Sample Student").waitFor();
    const adminA11y = await page.evaluate(() => {
      const visible = node => !!(node.getClientRects().length && getComputedStyle(node).visibility !== "hidden");
      const controls = [...document.querySelectorAll("button,input,select,textarea")].filter(node => visible(node) && !node.disabled && node.type !== "hidden");
      const unnamed = controls.filter(node => {
        const text = (node.innerText || node.value || "").trim();
        const labelled = node.getAttribute("aria-label") || node.getAttribute("title") || node.labels?.length || node.getAttribute("aria-labelledby");
        return !text && !labelled;
      }).map(node => ({ tag: node.tagName, id: node.id, type: node.type || "" }));
      const ids = [...document.querySelectorAll("[id]")].map(node => node.id);
      const duplicates = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
      const visibleHeadings = [...document.querySelectorAll("h1")].filter(visible).length;
      return { unnamed, duplicates, visibleHeadings };
    });
    if (adminA11y.unnamed.length) throw new Error("Admin dashboard has visible controls without accessible names: " + JSON.stringify(adminA11y.unnamed));
    if (adminA11y.duplicates.length) throw new Error("Admin dashboard has duplicate IDs: " + adminA11y.duplicates.join(", "));
    if (adminA11y.visibleHeadings !== 1) throw new Error("Admin dashboard should expose exactly one visible H1, found " + adminA11y.visibleHeadings);
    const adminTabs = page.locator("#dashboard > .tabs button[data-tab]");
    for (let index = 0; index < await adminTabs.count(); index++) {
      const tab = adminTabs.nth(index);
      const tabName = await tab.getAttribute("data-tab");
      await tab.click();
      await page.locator('#dashboard > section[role="tabpanel"]:visible').waitFor();
      const tabA11y = await page.evaluate(() => {
        const visible = node => !!(node.getClientRects().length && getComputedStyle(node).visibility !== "hidden");
        const controls = [...document.querySelectorAll('#dashboard > section[role="tabpanel"] button, #dashboard > section[role="tabpanel"] input, #dashboard > section[role="tabpanel"] select, #dashboard > section[role="tabpanel"] textarea')].filter(node => visible(node) && !node.disabled && node.type !== "hidden");
        const unnamed = controls.filter(node => {
          const text = (node.innerText || node.value || "").trim();
          const labelled = node.getAttribute("aria-label") || node.getAttribute("title") || node.labels?.length || node.getAttribute("aria-labelledby");
          return !text && !labelled;
        }).map(node => ({ tag: node.tagName, id: node.id, type: node.type || "" }));
        return { unnamed, visibleHeadings: [...document.querySelectorAll("#dashboard > section[role=tabpanel] h1")].filter(visible).length };
      });
      if (tabA11y.unnamed.length) throw new Error("Admin " + tabName + " tab has unnamed visible controls: " + JSON.stringify(tabA11y.unnamed));
      if (tabA11y.visibleHeadings > 1) throw new Error("Admin " + tabName + " tab exposes multiple visible H1 headings");
    }
    await page.locator('#dashboard > .tabs button[data-tab="students"]').click();
    await page.getByText("Archived Student").waitFor();
    await page.screenshot({ path: path.join(artifactDir, "admin-students-desktop.png"), fullPage: true });
    const studentSummary = await page.evaluate(() => ({
      total: document.querySelector("#studentPageCount").textContent,
      active: document.querySelector("#studentActiveCount").textContent,
      archived: document.querySelector("#studentArchivedCount").textContent,
      avatar: document.querySelector("#studentRows .student-avatar").textContent,
      statusClasses: [...document.querySelectorAll("#studentRows .student-status")].map(node => node.className),
      filterSummary: document.querySelector("#studentFilterSummary").textContent
    }));
    if (studentSummary.total !== "2" || studentSummary.active !== "1" || studentSummary.archived !== "1") throw new Error("Student page metrics did not reflect active and archived records");
    if (studentSummary.avatar !== "SS" || !studentSummary.statusClasses.some(x => x.includes("is-active")) || !studentSummary.statusClasses.some(x => x.includes("is-archived"))) throw new Error("Student directory identity or status treatments did not render");
    if (!studentSummary.filterSummary.includes("all student records")) throw new Error("Default student filter summary is missing");
    await page.locator("#filterStatus").selectOption("active");
    await page.getByText("Status: Active").waitFor();
    await page.locator("#clearStudentFilters").click();
    await page.getByText("Showing all student records").waitFor();
    await page.locator("#addStudent").click();
    await page.locator("#studentDialog").waitFor({ state: "visible" });
    if (!(await page.locator("#studentDialog .student-dialog-intro").textContent()).includes("school register")) throw new Error("Student dialog premium guidance copy is missing");
    await page.locator("#cancel").click();
    if (await page.locator("#loginPanel").isVisible()) throw new Error("Login panel remained visible after mocked Admin session restore");
    if (!(await page.locator("#welcome").textContent()).includes("ci-admin")) throw new Error("Admin identity was not rendered");
    await page.evaluate(() => document.querySelector("#loginPanel").classList.remove("hidden"));
    const passwordToggle = page.locator("#loginPanel .password-control button");
    await passwordToggle.click();
    if (await page.locator("#password").getAttribute("type") !== "text" || await passwordToggle.getAttribute("aria-pressed") !== "true") throw new Error("Admin login password visibility control did not reveal the password accessibly");
    await passwordToggle.click();
    if (await page.locator("#password").getAttribute("type") !== "password") throw new Error("Admin login password visibility control did not hide the password");
    await page.evaluate(() => document.querySelector("#loginPanel").classList.add("hidden"));
    const desktopWorkspace = await page.evaluate(() => ({
      columns: getComputedStyle(document.querySelector("#dashboard")).gridTemplateColumns.split(" ").length,
      sidebarDirection: getComputedStyle(document.querySelector("#dashboard .tabs")).flexDirection,
      panelColumn: getComputedStyle(document.querySelector("#studentsTab")).gridColumnStart
    }));
    if (desktopWorkspace.columns !== 2 || desktopWorkspace.sidebarDirection !== "column" || desktopWorkspace.panelColumn !== "2") throw new Error("Desktop Admin workspace did not render the two-column sidebar layout");
    await page.locator('[data-tab="classes"]').click();
    await page.locator('#classRows [data-class-edit="class-1"]').waitFor();
    await page.screenshot({ path: path.join(artifactDir, "admin-classes-desktop.png"), fullPage: true });
    await page.locator('#classRows [data-class-edit="class-1"]').click();
    await page.locator("#classSectionDialog").waitFor({ state: "visible" });
    await page.locator("#editClassName").fill("Class 7");
    await page.locator("#classSectionEditForm button:not(.secondary)").click();
    await page.locator("#classSectionDialog").waitFor({ state: "hidden" });
    await page.locator("#classMsg").getByText("Class / section updated.").waitFor();
    if (await page.locator("#classSectionCount").textContent() !== "1" || await page.locator("#classYearCount").textContent() !== "1") throw new Error("Class overview metrics did not reflect active sections and academic years");
    await page.locator('[data-tab="import"]').click();
    await page.screenshot({ path: path.join(artifactDir, "admin-excel-import-desktop.png"), fullPage: true });
    if (!(await page.locator("#importStep1").getAttribute("class")).includes("is-current")) throw new Error("Excel import guided stepper did not start at Choose file");
    if (!(await page.locator(".import-dropzone").isVisible())) throw new Error("Excel import file dropzone did not render");
    await page.locator("#importFile").setInputFiles({ name: "students-test.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("mock-xlsx-workbook") });
    await page.locator("#previewImport").click();
    await page.getByText("Preview is valid. Review every row before confirming.").waitFor();
    await page.getByText("KPRV-CI-IMPORT-001").waitFor();
    if (!(await page.locator("#importStep2").getAttribute("class")).includes("is-current")) throw new Error("Excel import did not advance to Review after a valid preview");
    await page.locator("#createStudentAccounts").check();
    page.once("dialog", dialog => dialog.accept());
    await page.locator("#commitImport").click();
    await page.getByText("One-time Student login details").waitFor();
    const credentialsText = await page.locator("#importCredentialText").inputValue();
    if (!credentialsText.includes("stu-kprvci001-ab12cd") || !credentialsText.includes("Temporary-CI-Password-123!")) throw new Error("One-time Student credentials were not displayed after successful import");
    if (!(await page.locator("#importStep3").getAttribute("class")).includes("is-current")) throw new Error("Excel import did not advance to Confirm after commit");
    await page.locator("#refreshImportHistory").click();
    await page.getByText("students-test.xlsx").waitFor();
    const historyText = await page.locator("#importHistoryRows").textContent();
    if (historyText.includes("Temporary-CI-Password-123!") || historyText.includes("stu-kprvci001-ab12cd")) throw new Error("Import history exposed one-time login credentials");
    await page.locator("#clearImport").click();
    await page.locator("#importFile").setInputFiles({ name: "invalid-students.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("mock-invalid-xlsx") });
    await page.locator("#previewImport").click();
    await page.getByText("Fix the listed errors in your spreadsheet, then upload it again. No students have been imported.").waitFor();
    if (!(await page.locator("#commitImport").isDisabled())) throw new Error("Excel import allowed confirmation when the preview contained invalid rows");
    if (!(await page.locator("#importSummary").textContent()).includes("Errors: 1")) throw new Error("Excel import did not report invalid-row count");
    await page.locator("#clearImport").click();
    await page.locator("#importFile").setInputFiles({ name: "21-students.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("mock-21-row-xlsx") });
    await page.locator("#previewImport").click();
    await page.getByText("Preview is valid. Review every row before confirming.").waitFor();
    await page.locator("#createStudentAccounts").check();
    await page.getByText("Student login creation is limited to 20 accounts per import").waitFor();
    page.once("dialog", dialog => dialog.accept());
    await page.locator("#commitImport").click();
    await page.getByText("Create accounts in groups of up to 20 students.").waitFor();
    await page.locator('[data-tab="students"]').click();



    const studentsTab = page.locator('[data-tab="students"]');
    const classesTab = page.locator('[data-tab="classes"]');
    const feesTab = page.locator('[data-tab="fees"]');
    const auditTab = page.locator('[data-tab="audit"]');
    await studentsTab.focus();
    await page.keyboard.press("ArrowRight");
    if (await classesTab.getAttribute("aria-selected") !== "true" || await classesTab.getAttribute("tabindex") !== "0" || await studentsTab.getAttribute("tabindex") !== "-1") throw new Error("ArrowRight did not activate Classes or update roving tab focus");
    await page.keyboard.press("ArrowLeft");
    if (await studentsTab.getAttribute("aria-selected") !== "true") throw new Error("ArrowLeft did not return to Students tab");
    await page.keyboard.press("End");
    if (await auditTab.getAttribute("aria-selected") !== "true") throw new Error("End did not activate the final Audit Log tab");
    await page.keyboard.press("Home");
    if (await studentsTab.getAttribute("aria-selected") !== "true") throw new Error("Home did not return to the first Students tab");
    await feesTab.focus();
    await page.keyboard.press("Space");
    if (await feesTab.getAttribute("aria-selected") !== "true") throw new Error("Space did not activate the focused Fees tab");
    const tabSemantics = await page.evaluate(() => {
      const tabs = [...document.querySelectorAll('#dashboard [role="tab"]')];
      return tabs.every(tab => {
        const panel = document.getElementById(tab.getAttribute("aria-controls"));
        return panel && panel.getAttribute("role") === "tabpanel" && panel.getAttribute("aria-labelledby") === tab.id;
      });
    });
    if (!tabSemantics) throw new Error("Admin tab and tabpanel ARIA relationships are inconsistent");
    await page.locator('[data-tab="profile"]').click();
    await page.locator("#adminCurrentUsername").getByText("integration-admin").waitFor();
    await page.screenshot({ path: path.join(artifactDir, "admin-profile-desktop.png"), fullPage: true });
    await page.locator('[data-tab="audit"]').click();
    await page.locator("#auditRows").getByText("student.create").waitFor();
    if (!(await page.locator("#auditRows").textContent()).includes("<Sample Student>")) throw new Error("Audit details were not safely displayed as text");
    await page.screenshot({ path: path.join(artifactDir, "admin-audit-desktop.png"), fullPage: true });
    await page.locator("#auditNext").click();
    await page.locator("#auditRows").getByText("fee.payment.manual").waitFor();
    if (await page.locator("#auditPage").textContent() !== "Page 2 · 1 entries") throw new Error("Audit Log pagination did not advance correctly");
    await page.locator("#auditPrev").click();
    await page.locator("#auditRows").getByText("student.create").waitFor();
    await page.locator('[data-tab="fees"]').click();
    await page.locator("#feeRows").getByText("Sample Student").waitFor();
    await page.screenshot({ path: path.join(artifactDir, "admin-fees-desktop.png"), fullPage: true });
    await page.locator('[data-fee-history="fee-1"]').click();
    await page.locator("#feeHistoryDialog").waitFor({ state: "visible" });
    await page.locator("#feeHistoryRows").getByText("KPRV-2026-AB12CD34").waitFor();
    if (!(await page.locator("#feeHistoryRows a").getAttribute("href")).includes("receipt.html?id=")) throw new Error("Payment history did not link the printable receipt");
    await page.locator("#closeFeeHistory").click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(artifactDir, "admin-fees-mobile-390.png"), fullPage: true });
    await page.locator('[data-fee-history="fee-1"]').click();
    await page.locator("#feeHistoryDialog").waitFor({ state: "visible" });
    for (const width of [768, 390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      const dialogBounds = await page.locator("#feeHistoryDialog .panel").evaluate(node => {
        const rect = node.getBoundingClientRect();
        return { left: rect.left, right: rect.right, width: rect.width, viewport: document.documentElement.clientWidth };
      });
      if (dialogBounds.left < -1 || dialogBounds.right > dialogBounds.viewport + 1) throw new Error("Payment history dialog escapes the viewport at " + width + "px: " + JSON.stringify(dialogBounds));
    }
    await page.locator("#closeFeeHistory").click();
    for (const width of [768, 390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      const layout = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        document: document.documentElement.scrollWidth,
        tableViewport: document.querySelector(".student-table-wrap")?.clientWidth || 0,
        tableContent: document.querySelector(".student-table-wrap")?.scrollWidth || 0
      }));
      if (layout.document > layout.viewport + 1) throw new Error("Admin Fees register causes page overflow at " + width + "px: " + JSON.stringify(layout));
      if (layout.tableViewport && layout.tableContent < layout.tableViewport) throw new Error("Admin Fees table scroll container measurement is invalid at " + width + "px");
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    if (await page.locator("#feeCount").textContent() !== "1") throw new Error("Fee register did not load its summary metrics");
    await page.locator('[data-tab="accounts"]').click();
    await page.locator("#accountListSummary").waitFor();
    await page.locator('[data-tab="fees"]').click();
    await page.locator('[data-fee-payment="fee-1"]').click();
    await page.locator("#feePaymentDialog").waitFor({ state: "visible" });
    await page.locator("#feePaymentAmount").fill("450");
    await page.locator("#saveFeePayment").click();
    await page.locator("#feePaymentDialog").waitFor({ state: "hidden" });
    await page.locator("#feeReceiptLink").waitFor({ state: "visible" });
    if (!(await page.locator("#feeReceiptLink").getAttribute("href")).includes("receipt.html?id=")) throw new Error("Manual payment did not expose its printable receipt link");
    await page.goto(`http://127.0.0.1:${address.port}/school-portal/receipt.html?id=00000000-0000-4000-8000-000000000001`);
    await page.locator("#receiptCard").waitFor({ state: "visible" });
    await page.getByText("KPRV-2026-AB12CD34").waitFor();
    if (await page.locator("#printReceipt").isDisabled()) throw new Error("Printable receipt action did not become available");
    await page.locator("#printReceipt").click();
    if (!(await page.evaluate(() => window.__receiptPrintCalled))) throw new Error("Printable receipt button did not invoke the browser print action");
    for (const width of [768, 390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      const responsiveReceipt = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        document: document.documentElement.scrollWidth,
        gridColumns: getComputedStyle(document.querySelector(".grid")).gridTemplateColumns.split(" ").length,
        receiptRight: document.querySelector("#receiptCard").getBoundingClientRect().right
      }));
      if (responsiveReceipt.document > responsiveReceipt.viewport + 1 || responsiveReceipt.receiptRight > responsiveReceipt.viewport + 1) throw new Error("Receipt overflows at " + width + "px: " + JSON.stringify(responsiveReceipt));
      if (responsiveReceipt.gridColumns !== (width <= 520 ? 1 : 2)) throw new Error("Receipt detail grid did not adapt at " + width + "px: " + JSON.stringify(responsiveReceipt));
    }
    await page.emulateMedia({ media: "print" });
    const printLayout = await page.evaluate(() => ({
      actionsDisplay: getComputedStyle(document.querySelector(".actions")).display,
      receiptShadow: getComputedStyle(document.querySelector("#receiptCard")).boxShadow,
      receiptWidth: document.querySelector("#receiptCard").getBoundingClientRect().width,
      viewport: document.documentElement.clientWidth
    }));
    if (printLayout.actionsDisplay !== "none" || printLayout.receiptShadow !== "none" || printLayout.receiptWidth > printLayout.viewport + 1) throw new Error("Receipt print stylesheet did not hide controls and produce a clean page: " + JSON.stringify(printLayout));
    await page.emulateMedia({ media: "screen" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`http://127.0.0.1:${address.port}/school-portal/admin.html`);
    await page.locator("#dashboard").waitFor({ state: "visible" });
    await page.locator('[data-tab="fees"]').click();

    await page.locator("#feeClassSection").selectOption("class-1");
    await page.locator("#feeTitle").fill("January monthly fee");
    await page.locator("#feeAcademicYear").fill("2026-2027");
    await page.locator("#feePeriod").fill("January 2027");
    await page.locator("#feeAmount").fill("900");
    await page.locator("#feeCreateForm button[type=submit]").click();
    await page.locator("#feeCreateMsg").getByText("1 fee charge created successfully.").waitFor();
    await page.locator('[data-tab="profile"]').click();
    await page.locator("#adminNewUsername").fill("admin-updated");
    await page.locator("#adminCurrentPassword").fill("Current-Password-123!");
    await page.locator("#adminProfileForm button[type=submit]").click();
    await page.locator("#adminProfileMsg").getByText("Administrator username updated successfully.").waitFor();
    if (await page.locator("#adminCurrentUsername").textContent() !== "admin-updated") throw new Error("Admin username was not updated in the profile panel");
    await page.locator('[data-tab="students"]').click();
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    if (overflow) throw new Error("Admin dashboard has horizontal page overflow at 390px");
    const studentMobile = await page.evaluate(() => ({
      metrics: getComputedStyle(document.querySelector(".student-overview")).gridTemplateColumns.split(" ").length,
      toolbar: getComputedStyle(document.querySelector(".student-toolbar")).gridTemplateColumns.split(" ").length,
      searchSpan: getComputedStyle(document.querySelector(".student-search-wrap")).gridColumnStart
    }));
    if (studentMobile.metrics !== 3 || studentMobile.toolbar !== 2 || studentMobile.searchSpan !== "1") throw new Error("Student directory metrics and filters did not adapt to mobile layout: "+JSON.stringify(studentMobile));
    const mobileWorkspace = await page.evaluate(() => ({
      columns: getComputedStyle(document.querySelector("#dashboard")).gridTemplateColumns.split(" ").length,
      tabsDisplay: getComputedStyle(document.querySelector("#dashboard .tabs")).display,
      tabsColumns: getComputedStyle(document.querySelector("#dashboard .tabs")).gridTemplateColumns.split(" ").length
    }));
    if (mobileWorkspace.columns !== 1 || mobileWorkspace.tabsDisplay !== "grid" || mobileWorkspace.tabsColumns !== 2) throw new Error("Mobile Admin workspace did not switch to the compact two-column tab navigation");
    const mobileAdvanced = await page.evaluate(() => ({
      moreVisible: getComputedStyle(document.querySelector("#mobileMoreToggle")).display !== "none",
      moreExpanded: document.querySelector("#mobileMoreToggle").getAttribute("aria-expanded"),
      hiddenAdvanced: ["importTabButton","profileTabButton","auditTabButton"].every(id => getComputedStyle(document.getElementById(id)).display === "none"),
      primaryVisible: ["studentsTabButton","classesTabButton","accountsTabButton","feesTabButton"].every(id => getComputedStyle(document.getElementById(id)).display !== "none")
    }));
    if (!mobileAdvanced.moreVisible || mobileAdvanced.moreExpanded !== "false" || !mobileAdvanced.hiddenAdvanced || !mobileAdvanced.primaryVisible) throw new Error("Mobile Admin did not prioritize essential daily tools while keeping advanced tools in a disclosure: "+JSON.stringify(mobileAdvanced));
    await page.locator("#mobileMoreToggle").click();
    if (await page.locator("#mobileMoreToggle").getAttribute("aria-expanded") !== "true") throw new Error("Mobile advanced tools disclosure did not open");
    for (const id of ["importTabButton","profileTabButton","auditTabButton"]) if (!(await page.locator("#"+id).isVisible())) throw new Error("Advanced Admin tool remained inaccessible after opening More tools: "+id);
    await page.locator("#auditTabButton").click();
    if (!(await page.locator("#auditTab").isVisible())) throw new Error("Advanced Audit Log tab did not activate from mobile More tools");
    await page.locator("#mobileMoreToggle").click();
    if (await page.locator("#auditTab").isVisible()) throw new Error("Closing More tools did not return an advanced active tab to the primary Students view");

    await page.locator("#logout").click();
    await page.locator("#loginPanel").waitFor({ state: "visible" });
    if (!(await page.locator("#loginMsg").textContent()).includes("signed out")) throw new Error("Admin logout did not return to the sign-in screen");
    if (failures.length) throw new Error("Browser page errors: " + failures.join("; "));

    const nonAdmin = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await nonAdmin.addInitScript(() => { const original = window.matchMedia.bind(window); window.matchMedia = query => query === "(pointer: fine)" ? { matches: true, media: query, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} } : original(query); });
    await mockApi(nonAdmin, false);
    await nonAdmin.goto(`http://127.0.0.1:${address.port}/school-portal/admin.html`);
    await nonAdmin.locator("#loginPanel").waitFor({ state: "visible" });
    if (await nonAdmin.locator("#dashboard").isVisible()) throw new Error("Non-admin session was allowed to see the dashboard");

    const loginMotion = await nonAdmin.evaluate(() => ({
      logo: getComputedStyle(document.querySelector("#loginPanel"), "::before").backgroundImage,
      spotlight: document.querySelector("#loginPanel").classList.contains("kprv-spotlight"),
      orbit: getComputedStyle(document.querySelector("#loginPanel"), "::after").animationName,
      aurora: getComputedStyle(document.body, "::before").animationName
    }));
    if (!loginMotion.logo.includes("logo.png")) throw new Error("Admin sign-in does not display the approved school logo");
    if (!loginMotion.spotlight || loginMotion.orbit !== "kprv-orbit" || loginMotion.aurora !== "kprv-aurora") throw new Error("Premium spotlight / ambient motion layer did not initialize");
    // Verify direct Admin deep links survive an authenticated page load and restore the requested tab.
    const deepLinkPage = await browser.newPage({ viewport: { width: 1280, height: 850 } });
    await mockApi(deepLinkPage, true);
    for (const tabName of ["students", "fees", "accounts"]) {
      await deepLinkPage.goto(`http://127.0.0.1:${address.port}/school-portal/admin.html#${tabName}`);
      await deepLinkPage.locator("#dashboard").waitFor({ state: "visible" });
      await deepLinkPage.locator(`#dashboard > .tabs button[data-tab="${tabName}"][aria-selected="true"]`).waitFor();
      await deepLinkPage.locator(`#${tabName}Tab`).waitFor({ state: "visible" });
      if (new URL(deepLinkPage.url()).hash !== "#" + tabName) throw new Error("Admin " + tabName + " deep link did not preserve its URL hash");
    }

    const motionMedia = await nonAdmin.evaluate(() => ({
      fine: window.matchMedia("(pointer: fine)").matches,
      reduced: window.matchMedia("(prefers-reduced-motion: reduce)").matches
    }));
    if (!motionMedia.fine || motionMedia.reduced) throw new Error("Motion test environment did not enable fine-pointer, full-motion mode: " + JSON.stringify(motionMedia));
    const magnetic = await nonAdmin.evaluate(() => {
      const button = document.querySelector('#loginForm button:not([type="button"])');
      if (!button) return "";
      const rect = button.getBoundingClientRect();
      button.dispatchEvent(new PointerEvent("pointermove", {
        bubbles: true, pointerId: 1, pointerType: "mouse", isPrimary: true,
        clientX: rect.left + rect.width * 0.7, clientY: rect.top + rect.height * 0.6
      }));
      return button.style.getPropertyValue("--mag-x");
    });
    const rippleLocator = nonAdmin.locator('#loginForm button:not([type="button"])');
    await rippleLocator.click();
    const ripple = await rippleLocator.evaluate(node => node.classList.contains("kprv-ripple"));
    if (!magnetic) throw new Error("Magnetic pointer response did not set its offset on a fine-pointer device");
    if (!ripple) throw new Error("Tap ripple did not initialize after a real browser click");

    const reduced = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await reduced.emulateMedia({ reducedMotion: "reduce" });
    await mockApi(reduced, false);
    await reduced.goto(`http://127.0.0.1:${address.port}/school-portal/admin.html`);
    await reduced.locator("#loginPanel").waitFor({ state: "visible" });
    const reducedMotionName = await reduced.evaluate(() => getComputedStyle(document.body, "::before").animationName);
    if (reducedMotionName !== "none") throw new Error("Ambient animation ignored prefers-reduced-motion");
    await reduced.close();
    console.log("Admin browser smoke checks passed: session restore, student data, keyboard tabs, mobile overflow, and non-admin UI gate.");
    await nonAdmin.close();
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})();
