import { beforeAll, describe, expect, it } from "vitest";
import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import worker from "../src/index.js";
import { strToU8, zipSync } from "fflate";

const BASE = "https://kprv-test.example";
const ORIGIN = BASE;
const BOOTSTRAP_TOKEN = "test-only-bootstrap-token-32-characters-minimum";
const ADMIN_USERNAME = "integration-admin";
const ADMIN_PASSWORD = "Initial-Test-Password-123!";

async function call(path, { method = "GET", body, headers = {} } = {}) {
  const requestHeaders = new Headers(headers);
  if (body !== undefined) requestHeaders.set("Content-Type", "application/json");
  return exports.default.fetch(new Request(`${BASE}${path}`, {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
}

async function cashfreeSignature(secret, timestamp, rawBody) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(timestamp + rawBody),
  );
  let binary = "";
  for (const byte of new Uint8Array(signature)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function expectNoCredentialFields(value, location = "response") {
  const forbidden = new Set([
    "password", "passwordhash", "temporarypassword", "csrftoken", "csrftokenhash",
    "tokenhash", "sessionid", "sessiontoken", "secret", "setuptoken",
  ]);
  const visit = (item, path) => {
    if (!item || typeof item !== "object") return;
    for (const [key, nested] of Object.entries(item)) {
      const normalized = key.replace(/[-_]/g, "").toLowerCase();
      expect(forbidden.has(normalized), `Sensitive credential field exposed at ${path}.${key}`).toBe(false);
      visit(nested, `${path}.${key}`);
    }
  };
  visit(value, location);
}

describe("K.P. Rose Valley portal Worker + local D1", () => {
  let authCookie = "";
  let csrfToken = "";

  beforeAll(async () => {
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  });

  it("serves the health endpoint from the test D1 database", async () => {
    const response = await call("/api/health");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: "ok",
      service: "kprv-school-portal-api",
    });
  });

  it("applies the expected schema indexes and leaves no foreign-key violations", async () => {
    const indexes = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'index'",
    ).all();
    const names = new Set(indexes.results.map((row) => row.name));

    expect(names.has("idx_fee_payments_provider_order")).toBe(true);
    expect(names.has("idx_fee_payments_provider_payment")).toBe(true);
    expect(names.has("idx_payment_webhook_events_provider")).toBe(true);
    expect(names.has("idx_fee_payments_one_open_cashfree_order")).toBe(true);
    expect(names.has("idx_fee_payments_one_open_razorpay_order")).toBe(false);

    const foreignKeyViolations = await env.DB.prepare("PRAGMA foreign_key_check").all();
    expect(foreignKeyViolations.results).toEqual([]);
  });

  it("rejects bootstrap requests without a same-origin header", async () => {
    const response = await call("/api/setup/bootstrap-admin", {
      method: "POST",
      body: { setupToken: BOOTSTRAP_TOKEN, username: ADMIN_USERNAME, password: ADMIN_PASSWORD },
    });
    expect(response.status).toBe(403);
  });

  it("rejects non-POST bootstrap requests before reading setup credentials", async () => {
    const response = await call("/api/setup/bootstrap-admin", { method: "GET" });
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("POST");
  });

  it("fails closed when the Admin bootstrap secret is missing or too short", async () => {
    const request = () => worker.fetch(new Request(`${BASE}/api/setup/bootstrap-admin`, {
      method: "POST",
      headers: { Origin: ORIGIN, "Content-Type": "application/json" },
      body: JSON.stringify({
        setupToken: BOOTSTRAP_TOKEN,
        username: "unconfigured-admin",
        password: ADMIN_PASSWORD,
      }),
    }), { DB: env.DB });

    const missingSecret = await request();
    expect(missingSecret.status).toBe(503);

    const shortSecret = await worker.fetch(new Request(`${BASE}/api/setup/bootstrap-admin`, {
      method: "POST",
      headers: { Origin: ORIGIN, "Content-Type": "application/json" },
      body: JSON.stringify({
        setupToken: "short",
        username: "unconfigured-admin",
        password: ADMIN_PASSWORD,
      }),
    }), { DB: env.DB, ADMIN_BOOTSTRAP_TOKEN: "short" });
    expect(shortSecret.status).toBe(503);

    expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'").first())
      .toMatchObject({ count: 0 });
  });

  it("rejects an incorrect bootstrap secret without creating an administrator", async () => {
    const response = await call("/api/setup/bootstrap-admin", {
      method: "POST",
      headers: { Origin: ORIGIN },
      body: { setupToken: "incorrect-bootstrap-secret", username: ADMIN_USERNAME, password: ADMIN_PASSWORD },
    });
    expect(response.status).toBe(403);
    expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'").first()).toMatchObject({ count: 0 });
  });

  it("rejects invalid bootstrap usernames and short passwords without creating an administrator", async () => {
    for (const body of [
      { setupToken: BOOTSTRAP_TOKEN, username: "x", password: ADMIN_PASSWORD },
      { setupToken: BOOTSTRAP_TOKEN, username: "valid-user", password: "short" },
    ]) {
      const response = await call("/api/setup/bootstrap-admin", {
        method: "POST",
        headers: { Origin: ORIGIN },
        body,
      });
      expect(response.status).toBe(400);
    }
    expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'").first()).toMatchObject({ count: 0 });
  });

  it("creates only one administrator through the protected bootstrap route", async () => {
    const response = await call("/api/setup/bootstrap-admin", {
      method: "POST",
      headers: { Origin: ORIGIN },
      body: { setupToken: BOOTSTRAP_TOKEN, username: ADMIN_USERNAME, password: ADMIN_PASSWORD },
    });
    expect(response.status).toBe(201);
    const bootstrapPayload = await response.json();
    expect(bootstrapPayload).toEqual({
      success: true,
      message: "Administrator account created. Remove the bootstrap secret after setup.",
    });
    expect(JSON.stringify(bootstrapPayload)).not.toContain(ADMIN_PASSWORD);
    expect(JSON.stringify(bootstrapPayload)).not.toContain(BOOTSTRAP_TOKEN);

    const storedAdmin = await env.DB.prepare(
      "SELECT username, password_hash FROM users WHERE role = 'admin'",
    ).first();
    expect(storedAdmin.username).toBe(ADMIN_USERNAME);
    expect(storedAdmin.password_hash).not.toBe(ADMIN_PASSWORD);
    expect(storedAdmin.password_hash).toBeTruthy();

    const second = await call("/api/setup/bootstrap-admin", {
      method: "POST",
      headers: { Origin: ORIGIN },
      body: { setupToken: BOOTSTRAP_TOKEN, username: "second-admin", password: ADMIN_PASSWORD },
    });
    expect(second.status).toBe(409);

    const bootstrapAudit = await env.DB.prepare(
      "SELECT action, details_json FROM audit_logs WHERE action = 'admin.bootstrap'",
    ).all();
    expect(bootstrapAudit.results).toHaveLength(1);
    expect(bootstrapAudit.results[0].action).toBe("admin.bootstrap");
    expect(JSON.parse(bootstrapAudit.results[0].details_json)).toEqual({ username: ADMIN_USERNAME });
    expect(bootstrapAudit.results[0].details_json).not.toContain(ADMIN_PASSWORD);
    expect(bootstrapAudit.results[0].details_json).not.toContain(BOOTSTRAP_TOKEN);
  });

  it("authenticates the administrator with hardened cookies and hash-only session storage", async () => {
    const response = await call("/api/auth/login", {
      method: "POST",
      headers: { Origin: ORIGIN },
      body: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD },
    });
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.user).toMatchObject({ username: ADMIN_USERNAME, role: "admin", mustChangePassword: false });
    csrfToken = payload.csrfToken;

    const cookies = response.headers.get("Set-Cookie") || "";
    const sessionMatch = cookies.match(/__Host-kprv_session=([^;,]+)/);
    const csrfMatch = cookies.match(/__Host-kprv_csrf=([^;,]+)/);
    expect(sessionMatch).not.toBeNull();
    expect(csrfMatch).not.toBeNull();
    expect(cookies).toContain("__Host-kprv_session=" + sessionMatch[1] + "; Path=/; Secure; SameSite=Lax; HttpOnly");
    expect(cookies).toContain("__Host-kprv_csrf=" + csrfMatch[1] + "; Path=/; Secure; SameSite=Lax");
    const csrfCookieAttributes = cookies.slice(cookies.indexOf("__Host-kprv_csrf="));
    expect(csrfCookieAttributes).not.toContain("HttpOnly");

    const sessionToken = decodeURIComponent(sessionMatch[1]);
    const csrfCookieToken = decodeURIComponent(csrfMatch[1]);
    expect(csrfCookieToken).toBe(csrfToken);
    const user = await env.DB.prepare("SELECT id FROM users WHERE username = ?").bind(ADMIN_USERNAME).first();
    const stored = await env.DB.prepare(
      "SELECT token_hash, csrf_token_hash FROM sessions WHERE user_id = ? AND revoked_at IS NULL",
    ).bind(user.id).first();
    expect(stored).not.toBeNull();
    expect(stored.token_hash).not.toBe(sessionToken);
    expect(stored.csrf_token_hash).not.toBe(csrfCookieToken);
    expect(JSON.stringify(payload)).not.toContain(sessionToken);
    expect(JSON.stringify(payload)).not.toMatch(/password_hash|csrf_token_hash|token_hash/i);
    authCookie = `__Host-kprv_session=${sessionMatch[1]}; __Host-kprv_csrf=${csrfToken}`;
  });

  it("treats malformed percent-encoded cookies as unauthenticated instead of crashing", async () => {
    const response = await call("/api/auth/me", {
      headers: { Cookie: "__Host-kprv_session=%E0%A4%A; __Host-kprv_csrf=%ZZ" },
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ user: null });
  });

  it("exposes audit events only to an authenticated Admin", async () => {
    const anonymous = await call("/api/admin/audit-logs");
    expect(anonymous.status).toBe(401);

    const response = await call("/api/admin/audit-logs?limit=20", {
      headers: { Cookie: authCookie },
    });
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.logs).toEqual(expect.arrayContaining([
      expect.objectContaining({
        action: "admin.bootstrap",
        actorUsername: "System",
        details: expect.objectContaining({ username: ADMIN_USERNAME }),
      }),
    ]));
    expect(payload.logs.length).toBeLessThanOrEqual(20);
    expect(payload.logs[0]).not.toHaveProperty("detailsJson");
  });

  it("rate-limits repeated failed login attempts for the same username and IP", async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await call("/api/auth/login", {
        method: "POST",
        headers: { Origin: ORIGIN, "CF-Connecting-IP": "192.0.2.45" },
        body: { username: "lockout-probe", password: "Definitely-Wrong-Password-123!" },
      });
      expect(response.status).toBe(401);
    }

    const locked = await call("/api/auth/login", {
      method: "POST",
      headers: { Origin: ORIGIN, "CF-Connecting-IP": "192.0.2.45" },
      body: { username: "lockout-probe", password: "Definitely-Wrong-Password-123!" },
    });
    expect(locked.status).toBe(429);
    expect(locked.headers.get("retry-after")).toBe("900");
  });

  it("keeps the login lockout effective when failures arrive concurrently", async () => {
    const attempts = await Promise.all(Array.from({ length: 8 }, () => call("/api/auth/login", {
      method: "POST",
      headers: { Origin: ORIGIN, "CF-Connecting-IP": "192.0.2.46" },
      body: { username: "concurrent-lockout-probe", password: "Definitely-Wrong-Password-123!" },
    })));
    expect(attempts.every((response) => [401, 429].includes(response.status))).toBe(true);

    const locked = await call("/api/auth/login", {
      method: "POST",
      headers: { Origin: ORIGIN, "CF-Connecting-IP": "192.0.2.46" },
      body: { username: "concurrent-lockout-probe", password: "Definitely-Wrong-Password-123!" },
    });
    expect(locked.status).toBe(429);
    expect(locked.headers.get("retry-after")).toBe("900");
  });

  it("rejects Admin API access without a session", async () => {
    const paths = ["/api/admin/class-sections", "/api/admin/accounts", "/api/admin/teacher-assignments"];
    for (const path of paths) {
      const response = await call(path);
      expect(response.status).toBe(401);
    }
  });

  it("rejects unauthenticated access across every protected role and Admin API group", async () => {
    const protectedRequests = [
      ["GET", "/api/auth/me"],
      ["POST", "/api/auth/logout", 200],
      ["POST", "/api/auth/change-password"],
      ["GET", "/api/teacher/assignments"],
      ["GET", "/api/student/profile"],
      ["GET", "/api/parent/children"],
      ["GET", "/api/parent/fees"],
      ["POST", "/api/parent/fees/00000000-0000-4000-8000-000000000000/checkout"],
      ["POST", "/api/parent/fees/verify"],
      ["GET", "/api/parent/fees/payments/00000000-0000-4000-8000-000000000000/receipt"],
      ["GET", "/api/admin/profile"],
      ["GET", "/api/admin/audit-logs"],
      ["GET", "/api/admin/fees/charges"],
      ["POST", "/api/admin/fees/charges"],
      ["GET", "/api/admin/fees/payments/00000000-0000-4000-8000-000000000000/receipt"],
      ["GET", "/api/admin/teacher-assignments"],
      ["GET", "/api/admin/accounts"],
      ["POST", "/api/admin/accounts"],
      ["GET", "/api/admin/students"],
      ["POST", "/api/admin/students"],
      ["POST", "/api/admin/students/import/preview"],
      ["GET", "/api/admin/students/import/history"],
      ["POST", "/api/admin/students/import/commit"],
      ["GET", "/api/admin/class-sections"],
      ["POST", "/api/admin/class-sections"],
    ];
    for (const [method, path, expectedStatus = 401] of protectedRequests) {
      const response = await call(path, {
        method,
        headers: { Origin: ORIGIN },
        body: method === "GET" ? undefined : {},
      });
      expect(response.status, `${method} ${path}`).toBe(expectedStatus);
    }
  });

  it("prevents an Admin session from entering Teacher, Student or Parent APIs", async () => {
    const paymentId = "00000000-0000-4000-8000-000000000000";
    const requests = [
      ["GET", "/api/teacher/assignments"],
      ["GET", "/api/student/profile"],
      ["GET", "/api/parent/children"],
      ["GET", "/api/parent/fees"],
      ["POST", `/api/parent/fees/${paymentId}/checkout`],
      ["POST", "/api/parent/fees/verify"],
      ["GET", `/api/parent/fees/payments/${paymentId}/receipt`],
    ];
    for (const [method, path] of requests) {
      const response = await call(path, {
        method,
        headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
        body: method === "POST" ? {} : undefined,
      });
      expect(response.status, `${method} ${path}`).toBe(403);
    }
  });

  it("requires CSRF for Admin account create and update routes", async () => {
    const create = await call("/api/admin/accounts", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie },
      body: { role: "teacher", username: "csrf-account-check", fullName: "CSRF Account Check" },
    });
    expect(create.status).toBe(403);

    const update = await call("/api/admin/accounts/00000000-0000-4000-8000-000000000000", {
      method: "PATCH",
      headers: { Origin: ORIGIN, Cookie: authCookie },
      body: { isActive: false },
    });
    expect(update.status).toBe(403);
  });

  it("requires CSRF for Admin write requests", async () => {
    const response = await call("/api/admin/class-sections", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie },
      body: { className: "Class 7", sectionName: "A", academicYear: "2026-2027" },
    });
    expect(response.status).toBe(403);
  });

  it("rejects an incorrect CSRF token on Admin write requests", async () => {
    const response = await call("/api/admin/class-sections", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": "incorrect-csrf-token" },
      body: { className: "Class 8", sectionName: "A", academicYear: "2026-2027" },
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: expect.stringContaining("Security token"),
    });
  });

  it("creates and lists class sections with a valid Admin session and CSRF token", async () => {
    const created = await call("/api/admin/class-sections", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { className: "Class 7", sectionName: "A", academicYear: "2026-2027" },
    });
    expect(created.status).toBe(201);
    const payload = await created.json();
    expect(payload.classSection).toMatchObject({
      className: "Class 7",
      sectionName: "A",
      academicYear: "2026-2027",
    });

    const listed = await call("/api/admin/class-sections", {
      headers: { Cookie: authCookie },
    });
    expect(listed.status).toBe(200);
    expect((await listed.json()).classSections).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: payload.classSection.id })]),
    );
  });

  it("creates a student only with an active class section and valid CSRF", async () => {
    const sectionsResponse = await call("/api/admin/class-sections", {
      headers: { Cookie: authCookie },
    });
    const sections = (await sectionsResponse.json()).classSections;
    const section = sections.find((item) => item.className === "Class 7" && item.sectionName === "A");
    expect(section).toBeDefined();

    const response = await call("/api/admin/students", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: {
        admissionNumber: "KPRV-TEST-001",
        fullName: "Integration Test Student",
        classSectionId: section.id,
        admissionDate: "2026-12-21",
      },
    });
    expect(response.status).toBe(201);
    expect((await response.json()).student).toMatchObject({
      admissionNumber: "KPRV-TEST-001",
      fullName: "Integration Test Student",
      classSectionId: section.id,
    });

    const searched = await call("/api/admin/students?q=Integration&limit=100", {
      headers: { Cookie: authCookie },
    });
    expect(searched.status).toBe(200);
    const searchPayload = await searched.json();
    expect(searchPayload.students).toEqual(
      expect.arrayContaining([expect.objectContaining({
        id: expect.any(String),
        fullName: "Integration Test Student",
        admissionNumber: "KPRV-TEST-001",
        className: "Class 7",
        sectionName: "A",
        isActive: 1,
      })]),
    );
    expect(searchPayload.students.length).toBeLessThanOrEqual(100);
  });


  it("creates and lists Admin fee charges with class-wide scope and validates inputs", async () => {
    const anonymous = await call("/api/admin/fees/charges");
    expect(anonymous.status).toBe(401);
    const noCsrf = await call("/api/admin/fees/charges", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie },
      body: { feeType: "monthly", title: "December Fee", academicYear: "2026-2027", amountPaise: 90000, classSectionId: "00000000-0000-4000-8000-000000000000" },
    });
    expect(noCsrf.status).toBe(403);

    const section = await env.DB.prepare(
      "SELECT id FROM class_sections WHERE class_name = 'Class 7' AND section_name = 'A' AND academic_year = '2026-2027' AND is_active = 1",
    ).first();
    expect(section).not.toBeNull();
    const invalid = await call("/api/admin/fees/charges", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { feeType: "monthly", title: "December Fee", academicYear: "2026-2027", amountPaise: 0, classSectionId: section.id },
    });
    expect(invalid.status).toBe(400);

    const created = await call("/api/admin/fees/charges", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: {
        feeType: "monthly", title: "December Monthly Fee", academicYear: "2026-2027",
        periodLabel: "December 2026", amountPaise: 90000, dueDate: "2026-12-31",
        classSectionId: section.id,
      },
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ success: true, createdCount: 1 });

    const listed = await call("/api/admin/fees/charges?status=pending&academicYear=2026-2027", {
      headers: { Cookie: authCookie },
    });
    expect(listed.status).toBe(200);
    const payload = await listed.json();
    expect(payload.feeCharges).toEqual(expect.arrayContaining([
      expect.objectContaining({
        studentName: "Integration Test Student",
        admissionNumber: "KPRV-TEST-001",
        feeType: "monthly",
        amountPaise: 90000,
        paidPaise: 0,
        balancePaise: 90000,
        status: "pending",
      }),
    ]));

    const duplicate = await call("/api/admin/fees/charges", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: {
        feeType: "monthly", title: "December Monthly Fee", academicYear: "2026-2027",
        periodLabel: "December 2026", amountPaise: 90000, dueDate: "2026-12-31",
        classSectionId: section.id,
      },
    });
    expect(duplicate.status).toBe(409);

    const charge = payload.feeCharges.find((row) => row.title === "December Monthly Fee");
    expect(charge).toBeDefined();
    const halfPayment = await call("/api/admin/fees/charges/" + charge.id + "/payments", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { amountPaise: 45000 },
    });
    expect(halfPayment.status).toBe(201);
    const receipt = await halfPayment.json();
    const historyAnonymous = await call("/api/admin/fees/charges/" + charge.id + "/payments");
    expect(historyAnonymous.status).toBe(401);
    const paymentHistory = await call("/api/admin/fees/charges/" + charge.id + "/payments", {
      headers: { Cookie: authCookie },
    });
    expect(paymentHistory.status).toBe(200);
    expect((await paymentHistory.json()).payments).toEqual([
      expect.objectContaining({ paymentId: receipt.paymentId, amountPaise: 45000, status: "success", receiptNumber: receipt.receiptNumber }),
    ]);
    expect(receipt.receiptNumber).toMatch(/^KPRV-\d{4}-/);
    const receiptDetails = await call("/api/admin/fees/payments/" + receipt.paymentId + "/receipt", {
      headers: { Cookie: authCookie },
    });
    expect(receiptDetails.status).toBe(200);
    expect((await receiptDetails.json()).receipt).toMatchObject({
      receiptNumber: receipt.receiptNumber,
      studentName: "Integration Test Student",
      admissionNumber: "KPRV-TEST-001",
      feeTitle: "December Monthly Fee",
      amountPaise: 45000,
      chargeAmountPaise: 90000,
    });
    const anonymousReceipt = await call("/api/admin/fees/payments/" + receipt.paymentId + "/receipt");
    expect(anonymousReceipt.status).toBe(401);


    const overpayment = await call("/api/admin/fees/charges/" + charge.id + "/payments", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { amountPaise: 50000 },
    });
    expect(overpayment.status).toBe(409);

    const partPaid = await call("/api/admin/fees/charges?status=part_paid&academicYear=2026-2027", {
      headers: { Cookie: authCookie },
    });
    expect(partPaid.status).toBe(200);
    expect((await partPaid.json()).feeCharges).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: charge.id, paidPaise: 45000, balancePaise: 45000, status: "part_paid" }),
    ]));

    const finalPayment = await call("/api/admin/fees/charges/" + charge.id + "/payments", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { amountPaise: 45000 },
    });
    expect(finalPayment.status).toBe(201);
    const paid = await call("/api/admin/fees/charges?status=paid&academicYear=2026-2027", {
      headers: { Cookie: authCookie },
    });
    expect((await paid.json()).feeCharges).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: charge.id, paidPaise: 90000, balancePaise: 0, status: "paid" }),
    ]));
  });

  it("creates a Student login once, returns a temporary password and requires first-login change", async () => {
    const student = await env.DB.prepare(
      "SELECT id FROM students WHERE admission_number = ? COLLATE NOCASE AND is_active = 1",
    ).bind("KPRV-TEST-001").first();
    expect(student).not.toBeNull();

    const created = await call("/api/admin/accounts", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: {
        role: "student",
        username: "student-login-integration",
        fullName: "Integration Test Student",
        studentId: student.id,
      },
    });
    expect(created.status).toBe(201);
    const payload = await created.json();
    expect(payload.account).toMatchObject({ role: "student", username: "student-login-integration", mustChangePassword: true });
    expect(payload.temporaryPassword).toBeTruthy();

    const login = await call("/api/auth/login", {
      method: "POST",
      headers: { Origin: ORIGIN },
      body: { username: payload.account.username, password: payload.temporaryPassword },
    });
    expect(login.status).toBe(200);
    const loginPayload = await login.json();
    expect(loginPayload.user.mustChangePassword).toBe(true);
    const studentSessionMatch = (login.headers.get("Set-Cookie") || "").match(/__Host-kprv_session=([^;,]+)/);
    expect(studentSessionMatch).not.toBeNull();
    const studentCookie = "__Host-kprv_session=" + studentSessionMatch[1] + "; __Host-kprv_csrf=" + loginPayload.csrfToken;

    const forcedChangeBlocked = await call("/api/student/profile", { headers: { Cookie: studentCookie } });
    expect(forcedChangeBlocked.status).toBe(403);

    const passwordChanged = await call("/api/auth/change-password", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: studentCookie, "X-CSRF-Token": loginPayload.csrfToken },
      body: { currentPassword: payload.temporaryPassword, newPassword: "Student-Changed-Password-123!" },
    });
    expect(passwordChanged.status).toBe(200);

    const ownProfile = await call("/api/student/profile", { headers: { Cookie: studentCookie } });
    expect(ownProfile.status).toBe(200);
    const ownProfilePayload = await ownProfile.json();
    expectNoCredentialFields(ownProfilePayload, "Student profile");
    expect(ownProfilePayload).toMatchObject({
      student: {
        fullName: "Integration Test Student",
        admissionNumber: "KPRV-TEST-001",
        className: "Class 7",
        sectionName: "A",
        academicYear: "2026-2027",
        status: "Active",
      },
    });
    const adminDenied = await call("/api/student/profile", { headers: { Cookie: authCookie } });
    expect(adminDenied.status).toBe(403);
    const studentCannotReadTeacherAssignments = await call("/api/teacher/assignments", { headers: { Cookie: studentCookie } });
    expect(studentCannotReadTeacherAssignments.status).toBe(403);
    const studentCannotReadParentChildren = await call("/api/parent/children", { headers: { Cookie: studentCookie } });
    expect(studentCannotReadParentChildren.status).toBe(403);
    const studentDeniedRoutes = [
      "/api/admin/profile", "/api/admin/audit-logs", "/api/admin/fees/charges",
      "/api/admin/accounts", "/api/admin/students", "/api/admin/class-sections",
      "/api/admin/teacher-assignments",
      "/api/admin/fees/payments/00000000-0000-4000-8000-000000000000/receipt",
      "/api/parent/fees",
      "/api/parent/fees/payments/00000000-0000-4000-8000-000000000000/receipt",
    ];
    for (const path of studentDeniedRoutes) {
      const denied = await call(path, { headers: { Cookie: studentCookie } });
      expect(denied.status, `Student must not access ${path}`).toBe(403);
    }


    const duplicate = await call("/api/admin/accounts", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: {
        role: "student",
        username: "student-login-integration-duplicate",
        fullName: "Integration Test Student",
        studentId: student.id,
      },
    });
    expect(duplicate.status).toBe(409);
  });

  it("keeps each Student profile scoped to the authenticated student account", async () => {
    const section = await env.DB.prepare(
      "SELECT id FROM class_sections WHERE class_name = 'Class 7' AND section_name = 'A' AND academic_year = '2026-2027' AND is_active = 1",
    ).first();
    expect(section).not.toBeNull();

    const createdStudent = await call("/api/admin/students", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: {
        admissionNumber: "KPRV-STUDENT-ISOLATION-002",
        fullName: "Second Isolation Student",
        classSectionId: section.id,
        admissionDate: "2026-12-22",
      },
    });
    expect(createdStudent.status).toBe(201);
    const studentId = (await createdStudent.json()).student.id;

    const createdAccount = await call("/api/admin/accounts", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: {
        role: "student",
        username: "student-isolation-two",
        fullName: "Second Isolation Student",
        studentId,
      },
    });
    expect(createdAccount.status).toBe(201);
    const account = await createdAccount.json();

    const login = await call("/api/auth/login", {
      method: "POST",
      headers: { Origin: ORIGIN },
      body: { username: account.account.username, password: account.temporaryPassword },
    });
    expect(login.status).toBe(200);
    const loginPayload = await login.json();
    const sessionMatch = (login.headers.get("Set-Cookie") || "").match(/__Host-kprv_session=([^;,]+)/);
    expect(sessionMatch).not.toBeNull();
    const studentCookie = `__Host-kprv_session=${sessionMatch[1]}; __Host-kprv_csrf=${loginPayload.csrfToken}`;

    const changed = await call("/api/auth/change-password", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: studentCookie, "X-CSRF-Token": loginPayload.csrfToken },
      body: { currentPassword: account.temporaryPassword, newPassword: "Isolation-Student-Password-123!" },
    });
    expect(changed.status).toBe(200);

    const profile = await call("/api/student/profile", { headers: { Cookie: studentCookie } });
    expect(profile.status).toBe(200);
    const payload = await profile.json();
    expect(payload.student).toMatchObject({
      fullName: "Second Isolation Student",
      admissionNumber: "KPRV-STUDENT-ISOLATION-002",
      className: "Class 7",
      sectionName: "A",
    });
    expect(JSON.stringify(payload)).not.toContain("KPRV-TEST-001");
    expect(JSON.stringify(payload)).not.toContain("Integration Test Student");
  });

  it("previews XLSX rows, flags duplicates and does not create students", async () => {
    const workbookFiles = {
      "xl/workbook.xml": strToU8('<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Students" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      "xl/_rels/workbook.xml.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
            "xl/worksheets/sheet1.xml": strToU8(
        '<worksheet><sheetData>' +
        '<row r="1"><c r="A1" t="inlineStr"><is><t>Admission No</t></is></c><c r="B1" t="inlineStr"><is><t>Full Name</t></is></c><c r="C1" t="inlineStr"><is><t>Class</t></is></c><c r="D1" t="inlineStr"><is><t>Section</t></is></c></row>' +
        '<row r="2"><c r="A2" t="inlineStr"><is><t>KPRV-IMPORT-001</t></is></c><c r="B2" t="inlineStr"><is><t>Preview Student</t></is></c><c r="C2" t="inlineStr"><is><t>Class 7</t></is></c><c r="D2" t="inlineStr"><is><t>A</t></is></c></row>' +
        '<row r="3"><c r="A3" t="inlineStr"><is><t>KPRV-TEST-001</t></is></c><c r="B3" t="inlineStr"><is><t>Formula Test</t></is></c><c r="C3" t="inlineStr"><is><t>Class 7</t></is></c><c r="D3" t="inlineStr"><is><t>A</t></is></c></row>' +
        '</sheetData></worksheet>',
      ),
    };
    const bytes = zipSync(workbookFiles);
    const form = new FormData();
    form.set("file", new File([bytes], "students.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }));
    const response = await exports.default.fetch(new Request(`${BASE}/api/admin/students/import/preview`, {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: form,
    }));
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.summary).toEqual({ totalRows: 2, validRows: 1, invalidRows: 1 });
    expect(payload.rows[0].status).toBe("valid");
    expect(payload.rows[1].errors).toContain("Admission number already exists in the student register.");
    const imported = await env.DB.prepare(
      "SELECT id FROM students WHERE admission_number = ? COLLATE NOCASE",
    ).bind("KPRV-IMPORT-001").first();
    expect(imported).toBeNull();

    await env.DB.prepare(
      "UPDATE import_rows SET row_data_json = json_set(row_data_json, '$.fullName', ?) WHERE batch_id = ? AND row_number = 3",
    ).bind("=2+2", payload.batchId).run();

    const history = await call("/api/admin/students/import/history", {
      headers: { Cookie: authCookie },
    });
    expect(history.status).toBe(200);
    const historyPayload = await history.json();
    expect(historyPayload.batches).toEqual(
      expect.arrayContaining([expect.objectContaining({
        id: payload.batchId,
        fileName: "students.xlsx",
        status: "uploaded",
        invalidRows: 1,
      })]),
    );

    const report = await exports.default.fetch(new Request(
      BASE + "/api/admin/students/import/" + payload.batchId + "/errors.csv",
      { headers: { Cookie: authCookie } },
    ));
    expect(report.status).toBe(200);
    expect(report.headers.get("content-type")).toContain("text/csv");
    const csv = await report.text();
    expect(csv).toContain("Admission number");
    expect(csv).toContain("KPRV-TEST-001");
    expect(csv).toContain("Admission number already exists");
    expect(csv).toContain("'=2+2");
  });

  it("rechecks admission-number duplicates at commit time after a preview", async () => {
    const sectionResponse = await call("/api/admin/class-sections", {
      headers: { Cookie: authCookie },
    });
    const sections = (await sectionResponse.json()).classSections;
    const section = sections.find((item) => item.className === "Class 7" && item.sectionName === "A");
    expect(section).toBeDefined();

    const workbookFiles = {
      "xl/workbook.xml": strToU8('<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Students" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      "xl/_rels/workbook.xml.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
            "xl/worksheets/sheet1.xml": strToU8(
        '<worksheet><sheetData>' +
        '<row r="1"><c r="A1" t="inlineStr"><is><t>Admission No</t></is></c><c r="B1" t="inlineStr"><is><t>Full Name</t></is></c><c r="C1" t="inlineStr"><is><t>Class</t></is></c><c r="D1" t="inlineStr"><is><t>Section</t></is></c></row>' +
        '<row r="2"><c r="A2" t="inlineStr"><is><t>KPRV-STALE-COMMIT-001</t></is></c><c r="B2" t="inlineStr"><is><t>Stale Preview Student</t></is></c><c r="C2" t="inlineStr"><is><t>Class 7</t></is></c><c r="D2" t="inlineStr"><is><t>A</t></is></c></row>' +
        '</sheetData></worksheet>',
      ),
    };
    const form = new FormData();
    form.set("file", new File([zipSync(workbookFiles)], "stale-commit.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }));
    const previewResponse = await exports.default.fetch(new Request(`${BASE}/api/admin/students/import/preview`, {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: form,
    }));
    expect(previewResponse.status).toBe(200);
    const preview = await previewResponse.json();
    expect(preview.summary).toEqual({ totalRows: 1, validRows: 1, invalidRows: 0 });

    const created = await call("/api/admin/students", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: {
        admissionNumber: "KPRV-STALE-COMMIT-001",
        fullName: "Added After Preview",
        classSectionId: section.id,
      },
    });
    expect(created.status).toBe(201);

    const committed = await call("/api/admin/students/import/commit", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { batchId: preview.batchId },
    });
    expect(committed.status).toBe(409);
    expect(await committed.json()).toMatchObject({
      error: expect.stringContaining("now exists"),
    });

    const batch = await env.DB.prepare(
      "SELECT status FROM import_batches WHERE id = ?",
    ).bind(preview.batchId).first();
    expect(batch.status).toBe("validated");
  });

  it("rejects expired and future-dated Excel import previews", async () => {
    const sectionsResponse = await call("/api/admin/class-sections", {
      headers: { Cookie: authCookie },
    });
    const sections = (await sectionsResponse.json()).classSections;
    const section = sections.find((item) => item.className === "Class 7" && item.sectionName === "A");
    expect(section).toBeDefined();

    const workbookFiles = {
      "xl/workbook.xml": strToU8('<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Students" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      "xl/_rels/workbook.xml.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
            "xl/worksheets/sheet1.xml": strToU8(
        '<worksheet><sheetData>' +
        '<row r="1"><c r="A1" t="inlineStr"><is><t>Admission No</t></is></c><c r="B1" t="inlineStr"><is><t>Full Name</t></is></c><c r="C1" t="inlineStr"><is><t>Class</t></is></c><c r="D1" t="inlineStr"><is><t>Section</t></is></c></row>' +
        '<row r="2"><c r="A2" t="inlineStr"><is><t>KPRV-EXPIRED-001</t></is></c><c r="B2" t="inlineStr"><is><t>Expired Preview Student</t></is></c><c r="C2" t="inlineStr"><is><t>Class 7</t></is></c><c r="D2" t="inlineStr"><is><t>A</t></is></c></row>' +
        '</sheetData></worksheet>',
      ),
    };
    const form = new FormData();
    form.set("file", new File([zipSync(workbookFiles)], "expired-preview.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }));
    const previewResponse = await exports.default.fetch(new Request(`${BASE}/api/admin/students/import/preview`, {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: form,
    }));
    expect(previewResponse.status).toBe(200);
    const preview = await previewResponse.json();

    await env.DB.prepare(
      "UPDATE import_batches SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-25 hours') WHERE id = ?",
    ).bind(preview.batchId).run();

    const expiredResponse = await call("/api/admin/students/import/commit", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { batchId: preview.batchId },
    });
    expect(expiredResponse.status).toBe(409);
    expect(await expiredResponse.json()).toMatchObject({
      error: expect.stringContaining("expired"),
    });

    const student = await env.DB.prepare(
      "SELECT id FROM students WHERE admission_number = ? COLLATE NOCASE",
    ).bind("KPRV-EXPIRED-001").first();
    expect(student).toBeNull();
    const batch = await env.DB.prepare(
      "SELECT status FROM import_batches WHERE id = ?",
    ).bind(preview.batchId).first();
    expect(batch.status).toBe("validated");

    await env.DB.prepare(
      "UPDATE import_batches SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+1 hour') WHERE id = ?",
    ).bind(preview.batchId).run();
    const futureResponse = await call("/api/admin/students/import/commit", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { batchId: preview.batchId },
    });
    expect(futureResponse.status).toBe(409);
    expect(await futureResponse.json()).toMatchObject({
      error: expect.stringContaining("expired"),
    });
  });

  it("keeps import history, CSV reports and commits private to the creating Admin", async () => {
    const workbookFiles = {
      "xl/workbook.xml": strToU8('<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Students" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      "xl/_rels/workbook.xml.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
            "xl/worksheets/sheet1.xml": strToU8(
        '<worksheet><sheetData>' +
        '<row r="1"><c r="A1" t="inlineStr"><is><t>Admission No</t></is></c><c r="B1" t="inlineStr"><is><t>Full Name</t></is></c><c r="C1" t="inlineStr"><is><t>Class</t></is></c><c r="D1" t="inlineStr"><is><t>Section</t></is></c></row>' +
        '<row r="2"><c r="A2" t="inlineStr"><is><t>KPRV-OWNER-PRIVATE-001</t></is></c><c r="B2" t="inlineStr"><is><t>Private Import Student</t></is></c><c r="C2" t="inlineStr"><is><t>Class 7</t></is></c><c r="D2" t="inlineStr"><is><t>A</t></is></c></row>' +
        '</sheetData></worksheet>',
      ),
    };
    const form = new FormData();
    form.set("file", new File([zipSync(workbookFiles)], "private-import.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }));
    const previewResponse = await exports.default.fetch(new Request(`${BASE}/api/admin/students/import/preview`, {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: form,
    }));
    expect(previewResponse.status).toBe(200);
    const preview = await previewResponse.json();

    const otherAdminId = crypto.randomUUID();
    const otherSessionToken = "other-admin-session-token-for-isolation-test";
    const otherCsrfToken = "other-admin-csrf-token-for-isolation-test";
    const digest = async (value) => {
      const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return btoa(binary).replace(/=/g, "").replaceAll("+", "-").replaceAll("/", "_");
    };
    await env.DB.prepare(
      "INSERT INTO users (id, username, password_hash, role, is_active, must_change_password) VALUES (?, ?, ?, 'admin', 1, 0)",
    ).bind(otherAdminId, "second-integration-admin", "test-only-password-hash").run();
    await env.DB.prepare(
      "INSERT INTO sessions (id, user_id, token_hash, csrf_token_hash, expires_at) VALUES (?, ?, ?, ?, ?)",
    ).bind(crypto.randomUUID(), otherAdminId, await digest(otherSessionToken), await digest(otherCsrfToken),
      new Date(Date.now() + 60 * 60 * 1000).toISOString()).run();
    const otherCookie = `__Host-kprv_session=${otherSessionToken}; __Host-kprv_csrf=${otherCsrfToken}`;

    const history = await call("/api/admin/students/import/history", {
      headers: { Cookie: otherCookie },
    });
    expect(history.status).toBe(200);
    expect((await history.json()).batches).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: preview.batchId })]),
    );

    const report = await exports.default.fetch(new Request(
      `${BASE}/api/admin/students/import/${preview.batchId}/errors.csv`,
      { headers: { Cookie: otherCookie } },
    ));
    expect(report.status).toBe(404);

    const commit = await call("/api/admin/students/import/commit", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: otherCookie, "X-CSRF-Token": otherCsrfToken },
      body: { batchId: preview.batchId },
    });
    expect(commit.status).toBe(404);
    const student = await env.DB.prepare(
      "SELECT id FROM students WHERE admission_number = ? COLLATE NOCASE",
    ).bind("KPRV-OWNER-PRIVATE-001").first();
    expect(student).toBeNull();
  });

  it("commits a valid XLSX preview once and prevents a second import", async () => {
    const workbookFiles = {
      "xl/workbook.xml": strToU8('<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Students" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      "xl/_rels/workbook.xml.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
            "xl/worksheets/sheet1.xml": strToU8(
        '<worksheet><sheetData>' +
        '<row r="1"><c r="A1" t="inlineStr"><is><t>Admission No</t></is></c><c r="B1" t="inlineStr"><is><t>Full Name</t></is></c><c r="C1" t="inlineStr"><is><t>Class</t></is></c><c r="D1" t="inlineStr"><is><t>Section</t></is></c></row>' +
        '<row r="2"><c r="A2" t="inlineStr"><is><t>KPRV-IMPORT-COMMIT-001</t></is></c><c r="B2" t="inlineStr"><is><t>Commit Test Student</t></is></c><c r="C2" t="inlineStr"><is><t>Class 7</t></is></c><c r="D2" t="inlineStr"><is><t>A</t></is></c></row>' +
        '</sheetData></worksheet>',
      ),
    };
    const form = new FormData();
    form.set("file", new File([zipSync(workbookFiles)], "commit-test.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }));
    const previewResponse = await exports.default.fetch(new Request(`${BASE}/api/admin/students/import/preview`, {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: form,
    }));
    expect(previewResponse.status).toBe(200);
    const preview = await previewResponse.json();
    expect(preview.summary).toEqual({ totalRows: 1, validRows: 1, invalidRows: 0 });

    const commitHeaders = { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken };
    const committed = await call("/api/admin/students/import/commit", {
      method: "POST",
      headers: commitHeaders,
      body: { batchId: preview.batchId, createStudentAccounts: true },
    });
    expect(committed.status).toBe(200);
    const committedPayload = await committed.json();
    expect(committedPayload).toMatchObject({ success: true, importedCount: 1, studentAccountsCreated: 1 });
    expect(committedPayload.createdAccounts).toHaveLength(1);
    expect(committedPayload.createdAccounts[0]).toMatchObject({
      admissionNumber: "KPRV-IMPORT-COMMIT-001",
      fullName: "Commit Test Student",
    });
    expect(committedPayload.createdAccounts[0].username).toMatch(/^stu-/);
    expect(committedPayload.createdAccounts[0].temporaryPassword).toBeTruthy();

    const student = await env.DB.prepare(
      "SELECT s.id, s.admission_number, s.full_name, s.user_id, u.username, u.role, u.must_change_password, u.password_hash " +
      "FROM students s LEFT JOIN users u ON u.id = s.user_id WHERE s.admission_number = ? COLLATE NOCASE",
    ).bind("KPRV-IMPORT-COMMIT-001").first();
    expect(student).toMatchObject({
      admission_number: "KPRV-IMPORT-COMMIT-001",
      full_name: "Commit Test Student",
      username: committedPayload.createdAccounts[0].username,
      role: "student",
      must_change_password: 1,
    });
    expect(student.user_id).toBeTruthy();
    expect(student.password_hash).not.toBe(committedPayload.createdAccounts[0].temporaryPassword);
    const accountDirectory = await call("/api/admin/accounts", { headers: { Cookie: authCookie } });
    expect(accountDirectory.status).toBe(200);
    const directoryEntry = (await accountDirectory.json()).accounts.find((item) => item.id === student.user_id);
    expect(directoryEntry).toMatchObject({
      username: committedPayload.createdAccounts[0].username,
      admissionNumber: "KPRV-IMPORT-COMMIT-001",
      className: "Class 7",
      sectionName: "A",
    });
    const studentLogin = await call("/api/auth/login", {
      method: "POST",
      headers: { Origin: ORIGIN },
      body: { username: committedPayload.createdAccounts[0].username, password: committedPayload.createdAccounts[0].temporaryPassword },
    });
    expect(studentLogin.status).toBe(200);
    expect((await studentLogin.json()).user.mustChangePassword).toBe(true);

    const repeated = await call("/api/admin/students/import/commit", {
      method: "POST",
      headers: commitHeaders,
      body: { batchId: preview.batchId },
    });
    expect(repeated.status).toBe(409);
  });

  it("creates, filters, deactivates and safely reactivates teacher class assignments", async () => {
    const anonymousList = await call("/api/admin/teacher-assignments");
    expect(anonymousList.status).toBe(401);
    const anonymousCreate = await call("/api/admin/teacher-assignments", {
      method: "POST", body: { teacherId: "invalid", classSectionId: "invalid" },
    });
    expect(anonymousCreate.status).toBe(401);

    const sectionResponse = await call("/api/admin/class-sections", {
      headers: { Cookie: authCookie },
    });
    const sections = (await sectionResponse.json()).classSections;
    const section = sections.find((item) => item.className === "Class 7" && item.sectionName === "A");
    expect(section).toBeDefined();

    const missingCsrf = await call("/api/admin/teacher-assignments", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie },
      body: { teacherId: "invalid", classSectionId: section.id },
    });
    expect(missingCsrf.status).toBe(403);

    const invalidFilter = await call("/api/admin/teacher-assignments?teacherId=invalid", {
      headers: { Cookie: authCookie },
    });
    expect(invalidFilter.status).toBe(400);

    const createdTeacher = await call("/api/admin/accounts", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: {
        role: "teacher",
        username: "assignment-teacher",
        fullName: "Assignment Test Teacher",
        staffCode: "T-ASSIGN-001",
      },
    });
    expect(createdTeacher.status).toBe(201);
    const teacherCreation = await createdTeacher.json();
    const teacherAccount = teacherCreation.account;
    const teacherProfile = await env.DB.prepare(
      "SELECT id FROM teacher_profiles WHERE user_id = ?",
    ).bind(teacherAccount.id).first();
    expect(teacherProfile).not.toBeNull();

    const disabledTeacher = await call("/api/admin/accounts/" + teacherAccount.id, {
      method: "PATCH",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { isActive: false },
    });
    expect(disabledTeacher.status).toBe(200);
    const blockedAssignment = await call("/api/admin/teacher-assignments", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { teacherId: teacherProfile.id, classSectionId: section.id },
    });
    expect(blockedAssignment.status).toBe(404);
    const reenabledTeacher = await call("/api/admin/accounts/" + teacherAccount.id, {
      method: "PATCH",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { isActive: true },
    });
    expect(reenabledTeacher.status).toBe(200);

    const invalidTeacher = await call("/api/admin/teacher-assignments", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { teacherId: "invalid", classSectionId: section.id },
    });
    expect(invalidTeacher.status).toBe(400);

    const secondSectionResponse = await call("/api/admin/class-sections", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { className: "Class 8", sectionName: "B", academicYear: "2026-2027" },
    });
    expect(secondSectionResponse.status).toBe(201);
    const secondSection = (await secondSectionResponse.json()).classSection;
    const secondTeacherResponse = await call("/api/admin/accounts", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { role: "teacher", username: "assignment-teacher-second", fullName: "Second Assignment Teacher", staffCode: "T-ASSIGN-002" },
    });
    expect(secondTeacherResponse.status).toBe(201);
    const secondTeacherAccount = (await secondTeacherResponse.json()).account;
    const secondTeacherProfile = await env.DB.prepare(
      "SELECT id FROM teacher_profiles WHERE user_id = ?",
    ).bind(secondTeacherAccount.id).first();
    expect(secondTeacherProfile).not.toBeNull();
    const secondAssignmentResponse = await call("/api/admin/teacher-assignments", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { teacherId: secondTeacherProfile.id, classSectionId: secondSection.id },
    });
    expect(secondAssignmentResponse.status).toBe(201);
    const secondAssignment = (await secondAssignmentResponse.json()).assignment;

    const created = await call("/api/admin/teacher-assignments", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { teacherId: teacherProfile.id, classSectionId: section.id },
    });
    expect(created.status).toBe(201);
    const assignment = (await created.json()).assignment;
    expect(assignment).toMatchObject({
      teacherId: teacherProfile.id,
      classSectionId: section.id,
      isActive: true,
    });
    const teacherLogin = await call("/api/auth/login", {
      method: "POST",
      headers: { Origin: ORIGIN },
      body: { username: teacherAccount.username, password: teacherCreation.temporaryPassword },
    });
    expect(teacherLogin.status).toBe(200);
    const teacherLoginPayload = await teacherLogin.json();
    expect(teacherLoginPayload.user).toMatchObject({ role: "teacher", mustChangePassword: true });
    const teacherSessionMatch = (teacherLogin.headers.get("Set-Cookie") || "").match(/__Host-kprv_session=([^;,]+)/);
    expect(teacherSessionMatch).not.toBeNull();
    const teacherCookie = "__Host-kprv_session=" + teacherSessionMatch[1] + "; __Host-kprv_csrf=" + teacherLoginPayload.csrfToken;

    const forcedChangeBlocked = await call("/api/teacher/assignments", { headers: { Cookie: teacherCookie } });
    expect(forcedChangeBlocked.status).toBe(403);

    const passwordChanged = await call("/api/auth/change-password", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: teacherCookie, "X-CSRF-Token": teacherLoginPayload.csrfToken },
      body: { currentPassword: teacherCreation.temporaryPassword, newPassword: "Teacher-Changed-Password-123!" },
    });
    expect(passwordChanged.status).toBe(200);

    const teacherAssignments = await call("/api/teacher/assignments", { headers: { Cookie: teacherCookie } });
    expect(teacherAssignments.status).toBe(200);
    const teacherPayload = await teacherAssignments.json();
    expectNoCredentialFields(teacherPayload, "Teacher assignments");
    expect(teacherPayload.teacher).toMatchObject({ fullName: "Assignment Test Teacher", staffCode: "T-ASSIGN-001" });
    expect(teacherPayload.assignments).toEqual([
      expect.objectContaining({ classSectionId: section.id, className: "Class 7", sectionName: "A", academicYear: "2026-2027" }),
    ]);
    expect(teacherPayload.summary).toMatchObject({ assignedSections: 1 });
    expect(teacherPayload.assignments).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ classSectionId: secondSection.id })]),
    );
    const otherTeacherAssignment = await env.DB.prepare(
      "SELECT teacher_id, class_section_id FROM teacher_class_sections WHERE id = ?",
    ).bind(secondAssignment.id).first();
    expect(otherTeacherAssignment).toMatchObject({
      teacher_id: secondTeacherProfile.id,
      class_section_id: secondSection.id,
    });

    const teacherCannotReadStudentProfile = await call("/api/student/profile", { headers: { Cookie: teacherCookie } });
    expect(teacherCannotReadStudentProfile.status).toBe(403);
    const teacherCannotReadParentChildren = await call("/api/parent/children", { headers: { Cookie: teacherCookie } });
    expect(teacherCannotReadParentChildren.status).toBe(403);

    const teacherDeniedRoleRoutes = [
      "/api/admin/profile",
      "/api/admin/audit-logs",
      "/api/admin/fees/charges",
      "/api/admin/accounts",
      "/api/admin/students",
      "/api/admin/class-sections",
      "/api/admin/teacher-assignments",
      "/api/student/profile",
      "/api/parent/children",
      "/api/parent/fees",
      "/api/admin/fees/payments/00000000-0000-4000-8000-000000000000/receipt",
      "/api/parent/fees/payments/00000000-0000-4000-8000-000000000000/receipt",
    ];
    for (const path of teacherDeniedRoleRoutes) {
      const response = await call(path, { headers: { Cookie: teacherCookie } });
      expect(response.status, `Teacher denied from ${path}`).toBe(403);
    }

    const adminBlocked = await call("/api/teacher/assignments", { headers: { Cookie: authCookie } });
    expect(adminBlocked.status).toBe(403);


    const creationAudit = await env.DB.prepare(
      "SELECT COUNT(*) AS total FROM audit_logs WHERE entity_id = ? AND action = ?",
    ).bind(assignment.id, "teacher.assignment.create").first();
    expect(Number(creationAudit.total)).toBe(1);

    const filtered = await call(
      "/api/admin/teacher-assignments?teacherId=" + teacherProfile.id,
      { headers: { Cookie: authCookie } },
    );
    expect(filtered.status).toBe(200);
    expect((await filtered.json()).assignments).toEqual(
      expect.arrayContaining([expect.objectContaining({
        id: assignment.id,
        teacherName: "Assignment Test Teacher",
        className: "Class 7",
        sectionName: "A",
      })]),
    );

    const removed = await call("/api/admin/teacher-assignments/" + assignment.id, {
      method: "DELETE",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
    });
    expect(removed.status).toBe(200);
    expect((await removed.json()).assignment.isActive).toBe(false);
    const deactivationAudit = await env.DB.prepare(
      "SELECT COUNT(*) AS total FROM audit_logs WHERE entity_id = ? AND action = ?",
    ).bind(assignment.id, "teacher.assignment.deactivate").first();
    expect(Number(deactivationAudit.total)).toBe(1);

    const reactivated = await call("/api/admin/teacher-assignments", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { teacherId: teacherProfile.id, classSectionId: section.id },
    });
    expect(reactivated.status).toBe(201);
    expect((await reactivated.json()).assignment.id).toBe(assignment.id);

    const finalRemoval = await call("/api/admin/teacher-assignments/" + assignment.id, {
      method: "DELETE",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
    });
    expect(finalRemoval.status).toBe(200);
  });

  it("creates a Parent account, updates child links and returns linked student details", async () => {
    const student = await env.DB.prepare(
      "SELECT id FROM students WHERE admission_number = ? COLLATE NOCASE AND is_active = 1",
    ).bind("KPRV-TEST-001").first();
    expect(student).not.toBeNull();

    const malformedCreate = await call("/api/admin/accounts", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: {
        role: "parent",
        username: "parent-link-malformed",
        fullName: "Malformed Parent",
        studentIds: [student.id, null],
      },
    });
    expect(malformedCreate.status).toBe(400);

    const created = await call("/api/admin/accounts", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: {
        role: "parent",
        username: "parent-link-test",
        fullName: "Parent Link Integration",
        studentIds: [student.id],
      },
    });
    expect(created.status).toBe(201);

    const parentCreation = await created.json();
    const parent = parentCreation.account;
    const parentLogin = await call("/api/auth/login", {
      method: "POST",
      headers: { Origin: ORIGIN },
      body: { username: parent.username, password: parentCreation.temporaryPassword },
    });
    expect(parentLogin.status).toBe(200);
    const parentLoginPayload = await parentLogin.json();
    expect(parentLoginPayload.user).toMatchObject({ role: "parent", mustChangePassword: true });
    const parentSessionMatch = (parentLogin.headers.get("Set-Cookie") || "").match(/__Host-kprv_session=([^;,]+)/);
    expect(parentSessionMatch).not.toBeNull();
    const parentCookie = "__Host-kprv_session=" + parentSessionMatch[1] + "; __Host-kprv_csrf=" + parentLoginPayload.csrfToken;

    const parentForcedChange = await call("/api/parent/children", { headers: { Cookie: parentCookie } });
    expect(parentForcedChange.status).toBe(403);
    const parentPasswordChange = await call("/api/auth/change-password", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: parentCookie, "X-CSRF-Token": parentLoginPayload.csrfToken },
      body: { currentPassword: parentCreation.temporaryPassword, newPassword: "Parent-Changed-Password-123!" },
    });
    expect(parentPasswordChange.status).toBe(200);
    const ownChildren = await call("/api/parent/children", { headers: { Cookie: parentCookie } });
    expect(ownChildren.status).toBe(200);
    const parentDeniedRoutes = [
      "/api/admin/profile", "/api/admin/audit-logs", "/api/admin/fees/charges",
      "/api/admin/accounts", "/api/admin/students", "/api/admin/class-sections",
      "/api/admin/teacher-assignments", "/api/teacher/assignments", "/api/student/profile",
    ];
    for (const path of parentDeniedRoutes) {
      const denied = await call(path, { headers: { Cookie: parentCookie } });
      expect(denied.status, `Parent must not access ${path}`).toBe(403);
    }
    const parentDeniedAdminReceipt = await call("/api/admin/fees/payments/00000000-0000-4000-8000-000000000000/receipt", { headers: { Cookie: parentCookie } });
    expect(parentDeniedAdminReceipt.status).toBe(403);
    const ownChildrenPayload = await ownChildren.json();
    expectNoCredentialFields(ownChildrenPayload, "Parent children");
    expect(ownChildrenPayload.parent.fullName).toBe("Parent Link Integration");
    expect(ownChildrenPayload.children).toHaveLength(1);
    expect(ownChildrenPayload.children[0]).toMatchObject({
      fullName: "Integration Test Student",
      admissionNumber: "KPRV-TEST-001",
      className: "Class 7",
      sectionName: "A",
      academicYear: "2026-2027",
    });
    expect(ownChildrenPayload.children[0]).not.toHaveProperty("userId");
    const ownFees = await call("/api/parent/fees", { headers: { Cookie: parentCookie } });
    expect(ownFees.status).toBe(200);
    const ownFeesPayload = await ownFees.json();
    expect(ownFeesPayload.feeCharges).toEqual(expect.arrayContaining([
      expect.objectContaining({
        childName: "Integration Test Student",
        admissionNumber: "KPRV-TEST-001",
        title: "December Monthly Fee",
        amountPaise: 90000,
        paidPaise: 45000,
        balancePaise: 45000,
        status: "part_paid",
      }),
    ]));

    // A second family in the same class must not see this parent's child, fee, or receipt.
    const classSection = await env.DB.prepare(
      "SELECT id FROM class_sections WHERE class_name = 'Class 7' AND section_name = 'A' AND academic_year = '2026-2027' AND is_active = 1",
    ).first();
    expect(classSection).not.toBeNull();
    const secondStudentResponse = await call("/api/admin/students", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: {
        admissionNumber: "KPRV-TEST-002",
        fullName: "Second Family Student",
        classSectionId: classSection.id,
        admissionDate: "2026-12-22",
      },
    });
    expect(secondStudentResponse.status).toBe(201);
    const secondStudent = (await secondStudentResponse.json()).student;

    const secondParentCreated = await call("/api/admin/accounts", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: {
        role: "parent",
        username: "parent-isolation-test",
        fullName: "Second Family Parent",
        studentIds: [secondStudent.id],
      },
    });
    expect(secondParentCreated.status).toBe(201);
    const secondParentPayload = await secondParentCreated.json();
    const secondParentLogin = await call("/api/auth/login", {
      method: "POST",
      headers: { Origin: ORIGIN },
      body: { username: secondParentPayload.account.username, password: secondParentPayload.temporaryPassword },
    });
    expect(secondParentLogin.status).toBe(200);
    const secondParentLoginPayload = await secondParentLogin.json();
    const secondParentSessionMatch = (secondParentLogin.headers.get("Set-Cookie") || "").match(/__Host-kprv_session=([^;,]+)/);
    expect(secondParentSessionMatch).not.toBeNull();
    const secondParentCookie = `__Host-kprv_session=${secondParentSessionMatch[1]}; __Host-kprv_csrf=${secondParentLoginPayload.csrfToken}`;
    const secondParentChanged = await call("/api/auth/change-password", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: secondParentCookie, "X-CSRF-Token": secondParentLoginPayload.csrfToken },
      body: { currentPassword: secondParentPayload.temporaryPassword, newPassword: "Second-Parent-Changed-123!" },
    });
    expect(secondParentChanged.status).toBe(200);

    const isolationChargeCreated = await call("/api/admin/fees/charges", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: {
        feeType: "monthly",
        title: "Cross-Parent Isolation Fee",
        academicYear: "2026-2027",
        periodLabel: "Isolation Test",
        amountPaise: 20000,
        classSectionId: classSection.id,
      },
    });
    expect(isolationChargeCreated.status).toBe(201);
    const isolationCharges = await call("/api/admin/fees/charges?academicYear=2026-2027", {
      headers: { Cookie: authCookie },
    });
    expect(isolationCharges.status).toBe(200);
    const secondStudentCharge = (await isolationCharges.json()).feeCharges.find((item) =>
      item.admissionNumber === "KPRV-TEST-002" && item.title === "Cross-Parent Isolation Fee");
    expect(secondStudentCharge).toBeDefined();
    const secondStudentPayment = await call("/api/admin/fees/charges/" + secondStudentCharge.id + "/payments", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { amountPaise: 20000 },
    });
    expect(secondStudentPayment.status).toBe(201);
    const secondStudentReceipt = await secondStudentPayment.json();

    const firstParentCannotSeeSecondChild = await call("/api/parent/children", { headers: { Cookie: parentCookie } });
    expect(firstParentCannotSeeSecondChild.status).toBe(200);
    expect((await firstParentCannotSeeSecondChild.json()).children).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ admissionNumber: "KPRV-TEST-002" })]),
    );
    const firstParentFeesAfterSecondFamily = await call("/api/parent/fees", { headers: { Cookie: parentCookie } });
    expect(firstParentFeesAfterSecondFamily.status).toBe(200);
    expect((await firstParentFeesAfterSecondFamily.json()).feeCharges).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ admissionNumber: "KPRV-TEST-002" })]),
    );
    const firstParentCannotReadSecondReceipt = await call(
      "/api/parent/fees/payments/" + secondStudentReceipt.paymentId + "/receipt",
      { headers: { Cookie: parentCookie } },
    );
    expect(firstParentCannotReadSecondReceipt.status).toBe(404);
    const secondParentCanReadOwnReceipt = await call(
      "/api/parent/fees/payments/" + secondStudentReceipt.paymentId + "/receipt",
      { headers: { Cookie: secondParentCookie } },
    );
    expect(secondParentCanReadOwnReceipt.status).toBe(200);
    expect((await secondParentCanReadOwnReceipt.json()).receipt.admissionNumber).toBe("KPRV-TEST-002");

    const paidCharge = ownFeesPayload.feeCharges.find((item) => item.title === "December Monthly Fee");
    expect(paidCharge?.latestPaymentId).toBeTruthy();
    const ownParentReceipt = await call("/api/parent/fees/payments/" + paidCharge.latestPaymentId + "/receipt", {
      headers: { Cookie: parentCookie },
    });
    expect(ownParentReceipt.status).toBe(200);
    const ownParentReceiptPayload = await ownParentReceipt.json();
    expect(ownParentReceiptPayload.receipt).toMatchObject({
      paymentId: paidCharge.latestPaymentId,
      studentName: "Integration Test Student",
      admissionNumber: "KPRV-TEST-001",
    });
    expect(ownParentReceiptPayload.receipt).not.toHaveProperty("passwordHash");
    expect(ownParentReceiptPayload.receipt).not.toHaveProperty("userId");

    const checkoutWithoutCsrf = await call("/api/parent/fees/" + paidCharge.id + "/checkout", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: parentCookie },
      body: {},
    });
    expect(checkoutWithoutCsrf.status).toBe(403);
    const verifyWithoutCsrf = await call("/api/parent/fees/verify", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: parentCookie },
      body: {},
    });
    expect(verifyWithoutCsrf.status).toBe(403);

    const adminCannotReadParentChildren = await call("/api/parent/children", { headers: { Cookie: authCookie } });
    expect(adminCannotReadParentChildren.status).toBe(403);
    const adminCannotReadParentFees = await call("/api/parent/fees", { headers: { Cookie: authCookie } });
    expect(adminCannotReadParentFees.status).toBe(403);
    const parentCannotReadTeacherAssignments = await call("/api/teacher/assignments", { headers: { Cookie: parentCookie } });
    expect(parentCannotReadTeacherAssignments.status).toBe(403);
    const parentCannotReadStudentProfile = await call("/api/student/profile", { headers: { Cookie: parentCookie } });
    expect(parentCannotReadStudentProfile.status).toBe(403);


    const updated = await call("/api/admin/accounts/" + parent.id, {
      method: "PATCH",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { studentIds: [student.id, student.id] },
    });
    expect(updated.status).toBe(200);
    expect((await updated.json()).account).toMatchObject({ id: parent.id, role: "parent" });
    const linkAudit = await env.DB.prepare(
      "SELECT details_json FROM audit_logs WHERE entity_id = ? AND action = ? ORDER BY created_at DESC LIMIT 1",
    ).bind(parent.id, "account.update").first();
    expect(linkAudit).not.toBeNull();
    expect(JSON.parse(linkAudit.details_json).parentLinksUpdated).toBe(true);

    const accounts = await call("/api/admin/accounts", {
      headers: { Cookie: authCookie },
    });
    expect(accounts.status).toBe(200);
    const listedParent = (await accounts.json()).accounts.find((item) => item.id === parent.id);
    expect(listedParent.linkedStudents).toEqual([
      expect.objectContaining({
        id: student.id,
        fullName: "Integration Test Student",
        admissionNumber: "KPRV-TEST-001",
        className: "Class 7",
        sectionName: "A",
      }),
    ]);

    const malformedLinks = await call("/api/admin/accounts/" + parent.id, {
      method: "PATCH",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { studentIds: [null] },
    });
    expect(malformedLinks.status).toBe(400);
    const stillLinked = await call("/api/admin/accounts", { headers: { Cookie: authCookie } });
    const parentStillLinked = (await stillLinked.json()).accounts.find((item) => item.id === parent.id);
    expect(parentStillLinked.linkedStudents).toHaveLength(1);

    const unlinked = await call("/api/admin/accounts/" + parent.id, {
      method: "PATCH",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { studentIds: [] },
    });
    expect(unlinked.status).toBe(200);
    const afterUnlink = await call("/api/admin/accounts", { headers: { Cookie: authCookie } });
    const parentAfterUnlink = (await afterUnlink.json()).accounts.find((item) => item.id === parent.id);
    expect(parentAfterUnlink.linkedStudents).toEqual([]);
    const receiptAfterUnlink = await call("/api/parent/fees/payments/" + paidCharge.latestPaymentId + "/receipt", {
      headers: { Cookie: parentCookie },
    });
    expect(receiptAfterUnlink.status).toBe(404);
    const feesAfterUnlink = await call("/api/parent/fees", { headers: { Cookie: parentCookie } });
    expect(feesAfterUnlink.status).toBe(200);
    expect((await feesAfterUnlink.json()).feeCharges).toEqual([]);

    const deactivateParent = await call("/api/admin/accounts/" + parent.id, {
      method: "PATCH",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { isActive: false },
    });
    expect(deactivateParent.status).toBe(200);
    const inactiveParentSession = await call("/api/auth/me", { headers: { Cookie: parentCookie } });
    expect(inactiveParentSession.status).toBe(401);
    const inactiveParentChildren = await call("/api/parent/children", { headers: { Cookie: parentCookie } });
    expect(inactiveParentChildren.status).toBe(401);
    const inactiveParentFees = await call("/api/parent/fees", { headers: { Cookie: parentCookie } });
    expect(inactiveParentFees.status).toBe(401);
    const inactiveParentReceipt = await call("/api/parent/fees/payments/" + paidCharge.latestPaymentId + "/receipt", {
      headers: { Cookie: parentCookie },
    });
    expect(inactiveParentReceipt.status).toBe(401);

    const relinked = await call("/api/admin/accounts/" + parent.id, {
      method: "PATCH",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { studentIds: [student.id] },
    });
    expect(relinked.status).toBe(200);

    const archived = await call("/api/admin/students/" + student.id, {
      method: "PATCH",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { isActive: false },
    });
    expect(archived.status).toBe(200);
    const refreshedAccounts = await call("/api/admin/accounts", { headers: { Cookie: authCookie } });
    const refreshedParent = (await refreshedAccounts.json()).accounts.find((item) => item.id === parent.id);
    expect(refreshedParent.linkedStudents).toEqual([]);
  });

  it("resets account passwords, revokes old sessions and requires a first-login password change", async () => {
    const created = await call("/api/admin/accounts", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: {
        role: "teacher",
        username: "password-reset-integration",
        fullName: "Password Reset Integration",
      },
    });
    expect(created.status).toBe(201);
    const createdPayload = await created.json();
    const account = createdPayload.account;

    const firstLogin = await call("/api/auth/login", {
      method: "POST",
      headers: { Origin: ORIGIN },
      body: { username: account.username, password: createdPayload.temporaryPassword },
    });
    expect(firstLogin.status).toBe(200);
    const firstLoginPayload = await firstLogin.json();
    expect(firstLoginPayload.user.mustChangePassword).toBe(true);
    const firstSessionMatch = (firstLogin.headers.get("Set-Cookie") || "").match(/__Host-kprv_session=([^;,]+)/);
    expect(firstSessionMatch).not.toBeNull();
    const firstCookie = `__Host-kprv_session=${firstSessionMatch[1]}; __Host-kprv_csrf=${firstLoginPayload.csrfToken}`;

    const renamed = await call("/api/admin/accounts/" + account.id, {
      method: "PATCH",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { username: "password-reset-renamed" },
    });
    expect(renamed.status).toBe(200);
    expect((await renamed.json()).account.username).toBe("password-reset-renamed");
    const listedAfterRename = await call("/api/admin/accounts", { headers: { Cookie: authCookie } });
    const renamedRow = (await listedAfterRename.json()).accounts.find((item) => item.id === account.id);
    expect(renamedRow.username).toBe("password-reset-renamed");
    const renameAudit = await env.DB.prepare(
      "SELECT details_json FROM audit_logs WHERE entity_id = ? AND action = ? ORDER BY created_at DESC LIMIT 1",
    ).bind(account.id, "account.update").first();
    expect(JSON.parse(renameAudit.details_json).usernameChanged).toBe(true);

    const secondAccountResponse = await call("/api/admin/accounts", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { role: "teacher", username: "rename-conflict-account", fullName: "Rename Conflict Account", staffCode: "R-CONFLICT-01" },
    });
    expect(secondAccountResponse.status).toBe(201);
    const conflictAccount = (await secondAccountResponse.json()).account;
    const collision = await call("/api/admin/accounts/" + account.id, {
      method: "PATCH",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { username: conflictAccount.username },
    });
    expect(collision.status).toBe(409);
    const invalidUserId = await call("/api/admin/accounts/" + account.id, {
      method: "PATCH",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { username: "x" },
    });
    expect(invalidUserId.status).toBe(400);
    const unchangedAccount = await env.DB.prepare("SELECT username FROM users WHERE id = ?").bind(account.id).first();
    expect(unchangedAccount.username).toBe("password-reset-renamed");

    const reset = await call("/api/admin/accounts/" + account.id, {
      method: "PATCH",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { resetPassword: true },
    });
    expect(reset.status).toBe(200);
    const resetPayload = await reset.json();
    expect(resetPayload.temporaryPassword).toBeTruthy();
    const resetAudit = await env.DB.prepare(
      "SELECT details_json FROM audit_logs WHERE entity_id = ? AND action = ? ORDER BY created_at DESC LIMIT 1",
    ).bind(account.id, "account.update").first();
    expect(resetAudit).not.toBeNull();
    expect(JSON.parse(resetAudit.details_json).passwordReset).toBe(true);

    const oldSession = await call("/api/auth/me", { headers: { Cookie: firstCookie } });
    expect(oldSession.status).toBe(401);

    const forcedLogin = await call("/api/auth/login", {
      method: "POST",
      headers: { Origin: ORIGIN },
      body: { username: "password-reset-renamed", password: resetPayload.temporaryPassword },
    });
    expect(forcedLogin.status).toBe(200);
    const forcedPayload = await forcedLogin.json();
    expect(forcedPayload.user.mustChangePassword).toBe(true);
    const forcedSessionMatch = (forcedLogin.headers.get("Set-Cookie") || "").match(/__Host-kprv_session=([^;,]+)/);
    expect(forcedSessionMatch).not.toBeNull();
    const forcedCookie = `__Host-kprv_session=${forcedSessionMatch[1]}; __Host-kprv_csrf=${forcedPayload.csrfToken}`;

    const changed = await call("/api/auth/change-password", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: forcedCookie, "X-CSRF-Token": forcedPayload.csrfToken },
      body: { currentPassword: resetPayload.temporaryPassword, newPassword: "Updated-Teacher-Password-123!" },
    });
    expect(changed.status).toBe(200);

    const verifiedLogin = await call("/api/auth/login", {
      method: "POST",
      headers: { Origin: ORIGIN },
      body: { username: "password-reset-renamed", password: "Updated-Teacher-Password-123!" },
    });
    expect(verifiedLogin.status).toBe(200);
    const verifiedPayload = await verifiedLogin.json();
    expect(verifiedPayload.user.mustChangePassword).toBe(false);
    const verifiedSessionMatch = (verifiedLogin.headers.get("Set-Cookie") || "").match(/__Host-kprv_session=([^;,]+)/);
    expect(verifiedSessionMatch).not.toBeNull();
    const verifiedCookie = `__Host-kprv_session=${verifiedSessionMatch[1]}; __Host-kprv_csrf=${verifiedPayload.csrfToken}`;

    const deactivated = await call("/api/admin/accounts/" + account.id, {
      method: "PATCH",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { isActive: false },
    });
    expect(deactivated.status).toBe(200);
    const inactiveSession = await call("/api/auth/me", { headers: { Cookie: verifiedCookie } });
    expect(inactiveSession.status).toBe(401);
  });

  it("revokes active Teacher and Student sessions immediately when either account is deactivated", async () => {
    const section = await env.DB.prepare(
      "SELECT id FROM class_sections WHERE class_name = 'Class 7' AND section_name = 'A' AND academic_year = '2026-2027' AND is_active = 1",
    ).first();
    expect(section).not.toBeNull();

    const studentCreated = await call("/api/admin/students", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: {
        admissionNumber: "KPRV-SESSION-REVOKE-001",
        fullName: "Session Revocation Student",
        classSectionId: section.id,
        admissionDate: "2026-12-22",
      },
    });
    expect(studentCreated.status).toBe(201);
    const studentId = (await studentCreated.json()).student.id;

    const accounts = [
      {
        role: "teacher",
        username: "teacher-session-revoke",
        fullName: "Session Revocation Teacher",
        staffCode: "T-REVOKE-001",
        protectedPath: "/api/teacher/assignments",
      },
      {
        role: "student",
        username: "student-session-revoke",
        fullName: "Session Revocation Student",
        studentId,
        protectedPath: "/api/student/profile",
      },
    ];

    for (const details of accounts) {
      const created = await call("/api/admin/accounts", {
        method: "POST",
        headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
        body: details,
      });
      expect(created.status, details.role).toBe(201);
      const account = await created.json();

      const login = await call("/api/auth/login", {
        method: "POST",
        headers: { Origin: ORIGIN },
        body: { username: account.account.username, password: account.temporaryPassword },
      });
      expect(login.status, details.role).toBe(200);
      const loginPayload = await login.json();
      const sessionMatch = (login.headers.get("Set-Cookie") || "").match(/__Host-kprv_session=([^;,]+)/);
      expect(sessionMatch, details.role).not.toBeNull();
      const cookie = `__Host-kprv_session=${sessionMatch[1]}; __Host-kprv_csrf=${loginPayload.csrfToken}`;

      const changed = await call("/api/auth/change-password", {
        method: "POST",
        headers: { Origin: ORIGIN, Cookie: cookie, "X-CSRF-Token": loginPayload.csrfToken },
        body: { currentPassword: account.temporaryPassword, newPassword: `Revoked-${details.role}-Password-123!` },
      });
      expect(changed.status, details.role).toBe(200);

      const activeProfile = await call(details.protectedPath, { headers: { Cookie: cookie } });
      expect(activeProfile.status, details.role).toBe(200);

      const deactivated = await call("/api/admin/accounts/" + account.account.id, {
        method: "PATCH",
        headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
        body: { isActive: false },
      });
      expect(deactivated.status, details.role).toBe(200);

      const revokedSession = await call("/api/auth/me", { headers: { Cookie: cookie } });
      expect(revokedSession.status, details.role).toBe(401);
      const revokedFeatureAccess = await call(details.protectedPath, { headers: { Cookie: cookie } });
      expect(revokedFeatureAccess.status, details.role).toBe(401);

      const storedSessions = await env.DB.prepare(
        "SELECT revoked_at AS revokedAt FROM sessions WHERE user_id = ?",
      ).bind(account.account.id).all();
      expect(storedSessions.results.length, details.role).toBeGreaterThan(0);
      expect(storedSessions.results.every((session) => Boolean(session.revokedAt)), details.role).toBe(true);

      const reactivated = await call("/api/admin/accounts/" + account.account.id, {
        method: "PATCH",
        headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
        body: { isActive: true },
      });
      expect(reactivated.status, details.role).toBe(200);
      const oldSessionAfterReactivation = await call("/api/auth/me", { headers: { Cookie: cookie } });
      expect(oldSessionAfterReactivation.status, details.role).toBe(401);
    }
  });

  it("revokes a linked Student account session when the student is archived and keeps it revoked after reactivation", async () => {
    const section = await env.DB.prepare(
      "SELECT id FROM class_sections WHERE class_name = 'Class 7' AND section_name = 'A' AND academic_year = '2026-2027' AND is_active = 1",
    ).first();
    expect(section).not.toBeNull();
    const createdStudent = await call("/api/admin/students", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { admissionNumber: "KPRV-ARCHIVE-SESSION-001", fullName: "Archive Session Student", classSectionId: section.id },
    });
    expect(createdStudent.status).toBe(201);
    const studentId = (await createdStudent.json()).student.id;
    const createdAccount = await call("/api/admin/accounts", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { role: "student", username: "archive-session-student", fullName: "Archive Session Student", studentId },
    });
    expect(createdAccount.status).toBe(201);
    const account = await createdAccount.json();
    const login = await call("/api/auth/login", {
      method: "POST", headers: { Origin: ORIGIN },
      body: { username: account.account.username, password: account.temporaryPassword },
    });
    expect(login.status).toBe(200);
    const loginPayload = await login.json();
    const match = (login.headers.get("Set-Cookie") || "").match(/__Host-kprv_session=([^;,]+)/);
    expect(match).not.toBeNull();
    const cookie = `__Host-kprv_session=${match[1]}; __Host-kprv_csrf=${loginPayload.csrfToken}`;
    const changed = await call("/api/auth/change-password", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: cookie, "X-CSRF-Token": loginPayload.csrfToken },
      body: { currentPassword: account.temporaryPassword, newPassword: "Archive-Session-Student-123!" },
    });
    expect(changed.status).toBe(200);
    expect((await call("/api/student/profile", { headers: { Cookie: cookie } })).status).toBe(200);

    const archived = await call("/api/admin/students/" + studentId, {
      method: "PATCH",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { isActive: false },
    });
    expect(archived.status).toBe(200);
    const stored = await env.DB.prepare("SELECT revoked_at AS revokedAt FROM sessions WHERE user_id = ?").bind(account.account.id).all();
    expect(stored.results.length).toBeGreaterThan(0);
    expect(stored.results.every((session) => Boolean(session.revokedAt))).toBe(true);
    expect((await call("/api/auth/me", { headers: { Cookie: cookie } })).status).toBe(401);
    const archivedAccount = await env.DB.prepare(
      "SELECT is_active AS isActive FROM users WHERE id = ?",
    ).bind(account.account.id).first();
    expect(Number(archivedAccount.isActive)).toBe(0);
    const blockedFreshLogin = await call("/api/auth/login", {
      method: "POST", headers: { Origin: ORIGIN },
      body: { username: account.account.username, password: "Archive-Session-Student-123!" },
    });
    expect(blockedFreshLogin.status).toBe(401);

    const reactivated = await call("/api/admin/students/" + studentId, {
      method: "PATCH",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { isActive: true },
    });
    expect(reactivated.status).toBe(200);
    expect((await call("/api/auth/me", { headers: { Cookie: cookie } })).status).toBe(401);
    const restoredAccount = await env.DB.prepare(
      "SELECT is_active AS isActive FROM users WHERE id = ?",
    ).bind(account.account.id).first();
    expect(Number(restoredAccount.isActive)).toBe(0);
    const stillBlockedLogin = await call("/api/auth/login", {
      method: "POST", headers: { Origin: ORIGIN },
      body: { username: account.account.username, password: "Archive-Session-Student-123!" },
    });
    expect(stillBlockedLogin.status).toBe(401);
  });

  it("rejects an expired authentication session", async () => {
    const sessionToken = "expired-session-token-for-integration-test";
    const csrf = "expired-session-csrf-token";
    const digest = async (value) => {
      const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return btoa(binary).replace(/=/g, "").replaceAll("+", "-").replaceAll("/", "_");
    };
    const admin = await env.DB.prepare("SELECT id FROM users WHERE username = ?").bind(ADMIN_USERNAME).first();
    await env.DB.prepare(
      "INSERT INTO sessions (id, user_id, token_hash, csrf_token_hash, expires_at) VALUES (?, ?, ?, ?, ?)",
    ).bind(crypto.randomUUID(), admin.id, await digest(sessionToken), await digest(csrf),
      new Date(Date.now() - 60 * 1000).toISOString()).run();

    const response = await call("/api/auth/me", {
      headers: { Cookie: `__Host-kprv_session=${sessionToken}; __Host-kprv_csrf=${csrf}` },
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ user: null });
  });


  it("lets an administrator change their persistent username only after confirming the current password", async () => {
    const current = await call("/api/admin/profile", { headers: { Cookie: authCookie } });
    expect(current.status).toBe(200);
    expect((await current.json()).profile.username).toBe(ADMIN_USERNAME);

    const missingCsrf = await call("/api/admin/profile", {
      method: "PATCH",
      headers: { Origin: ORIGIN, Cookie: authCookie },
      body: { username: "csrf-missing-profile", currentPassword: ADMIN_PASSWORD },
    });
    expect(missingCsrf.status).toBe(403);

    const incorrectCsrf = await call("/api/admin/profile", {
      method: "PATCH",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": "incorrect-csrf-token" },
      body: { username: "csrf-invalid-profile", currentPassword: ADMIN_PASSWORD },
    });
    expect(incorrectCsrf.status).toBe(403);

    const unchanged = await call("/api/admin/profile", { headers: { Cookie: authCookie } });
    expect((await unchanged.json()).profile.username).toBe(ADMIN_USERNAME);

    const invalid = await call("/api/admin/profile", {
      method: "PATCH",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { username: "ab", currentPassword: ADMIN_PASSWORD },
    });
    expect(invalid.status).toBe(400);

    const wrongPassword = await call("/api/admin/profile", {
      method: "PATCH",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { username: "integration-admin-updated", currentPassword: "Wrong-Password-123!" },
    });
    expect(wrongPassword.status).toBe(401);

    const changed = await call("/api/admin/profile", {
      method: "PATCH",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: { username: "integration-admin-updated", currentPassword: ADMIN_PASSWORD },
    });
    expect(changed.status).toBe(200);
    expect(await changed.json()).toMatchObject({
      success: true,
      profile: { username: "integration-admin-updated" },
    });
    const refreshed = await call("/api/admin/profile", { headers: { Cookie: authCookie } });
    expect((await refreshed.json()).profile.username).toBe("integration-admin-updated");
    const sessionIdentity = await call("/api/auth/me", { headers: { Cookie: authCookie } });
    expect((await sessionIdentity.json()).user.username).toBe("integration-admin-updated");
    const audit = await env.DB.prepare(
      "SELECT action FROM audit_logs WHERE action = 'admin.username.change' AND entity_id = (SELECT id FROM users WHERE username = 'integration-admin-updated')",
    ).first();
    expect(audit?.action).toBe("admin.username.change");
  });

  it("preserves the current session on password change and revokes every other session", async () => {
    const created = await call("/api/admin/accounts", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      body: {
        role: "teacher",
        username: "password-change-session-scope",
        fullName: "Password Change Session Scope",
      },
    });
    expect(created.status).toBe(201);
    const createdPayload = await created.json();
    const account = createdPayload.account;
    const username = account.username;
    const oldPassword = createdPayload.temporaryPassword;

    const firstLogin = await call("/api/auth/login", {
      method: "POST",
      headers: { Origin: ORIGIN },
      body: { username, password: oldPassword },
    });
    expect(firstLogin.status).toBe(200);
    const firstPayload = await firstLogin.json();
    const firstMatch = (firstLogin.headers.get("Set-Cookie") || "").match(/__Host-kprv_session=([^;,]+)/);
    expect(firstMatch).not.toBeNull();
    const firstCookie = `__Host-kprv_session=${firstMatch[1]}; __Host-kprv_csrf=${firstPayload.csrfToken}`;

    const secondLogin = await call("/api/auth/login", {
      method: "POST",
      headers: { Origin: ORIGIN },
      body: { username, password: oldPassword },
    });
    expect(secondLogin.status).toBe(200);
    const secondPayload = await secondLogin.json();
    const secondMatch = (secondLogin.headers.get("Set-Cookie") || "").match(/__Host-kprv_session=([^;,]+)/);
    expect(secondMatch).not.toBeNull();
    const secondCookie = `__Host-kprv_session=${secondMatch[1]}; __Host-kprv_csrf=${secondPayload.csrfToken}`;

    const changed = await call("/api/auth/change-password", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: firstCookie, "X-CSRF-Token": firstPayload.csrfToken },
      body: { currentPassword: oldPassword, newPassword: "Teacher-New-Password-123!" },
    });
    expect(changed.status).toBe(200);

    const currentSession = await call("/api/auth/me", { headers: { Cookie: firstCookie } });
    expect(currentSession.status).toBe(200);
    expect((await currentSession.json()).user).toMatchObject({ username, role: "teacher", mustChangePassword: false });
    const otherSession = await call("/api/auth/me", { headers: { Cookie: secondCookie } });
    expect(otherSession.status).toBe(401);

    const oldCredential = await call("/api/auth/login", {
      method: "POST",
      headers: { Origin: ORIGIN },
      body: { username, password: oldPassword },
    });
    expect(oldCredential.status).toBe(401);
    const newCredential = await call("/api/auth/login", {
      method: "POST",
      headers: { Origin: ORIGIN },
      body: { username, password: "Teacher-New-Password-123!" },
    });
    expect(newCredential.status).toBe(200);
    expect((await newCredential.json()).user.mustChangePassword).toBe(false);
  });

  it("returns explicit 405 Allow headers for Admin import and receipt routes", async () => {
    const batchId = "00000000-0000-4000-8000-000000000000";
    const paymentId = "00000000-0000-4000-8000-000000000000";
    const cases = [
      ["GET", "/api/admin/students/import/preview", "POST"],
      ["POST", "/api/admin/students/import/history", "GET"],
      ["POST", `/api/admin/students/import/${batchId}/errors.csv`, "GET"],
      ["GET", "/api/admin/students/import/commit", "POST"],
      ["POST", `/api/admin/fees/payments/${paymentId}/receipt`, "GET"],
      ["PUT", "/api/admin/profile", "GET, PATCH"],
      ["POST", "/api/admin/audit-logs", "GET"],
      ["PUT", "/api/admin/fees/charges", "GET, POST"],
      ["PUT", "/api/admin/teacher-assignments", "GET, POST, DELETE"],
      ["DELETE", "/api/admin/accounts", "GET, POST, PATCH"],
      ["DELETE", "/api/admin/students", "GET, POST, PATCH"],
      ["DELETE", "/api/admin/students/00000000-0000-4000-8000-000000000000", "GET, POST, PATCH"],
      ["DELETE", "/api/admin/class-sections", "GET, POST, PATCH"],
      ["DELETE", "/api/admin/class-sections/00000000-0000-4000-8000-000000000000", "GET, POST, PATCH"],
      ["DELETE", "/api/admin/accounts/00000000-0000-4000-8000-000000000000", "GET, POST, PATCH"],
      ["PUT", "/api/admin/teacher-assignments/00000000-0000-4000-8000-000000000000", "GET, POST, DELETE"],
      ["PUT", "/api/admin/fees/charges/00000000-0000-4000-8000-000000000000/payments", "GET, POST"],
      ["DELETE", "/api/admin/fees/charges/00000000-0000-4000-8000-000000000000", "GET, POST"],
    ];
    for (const [method, path, allowed] of cases) {
      const response = await call(path, {
        method,
        headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
      });
      expect(response.status, `${method} ${path}`).toBe(405);
      expect(response.headers.get("Allow"), `${method} ${path}`).toBe(allowed);
    }
  });

  it("returns 405 and an Allow header for unsupported methods on static role and auth routes", async () => {
    const paymentId = "00000000-0000-4000-8000-000000000000";
    const cases = [
      ["POST", "/api/health", "GET"],
      ["GET", "/api/auth/login", "POST"],
      ["POST", "/api/auth/me", "GET"],
      ["GET", "/api/auth/logout", "POST"],
      ["POST", "/api/teacher/assignments", "GET"],
      ["POST", "/api/student/profile", "GET"],
      ["POST", "/api/parent/children", "GET"],
      ["POST", "/api/parent/fees", "GET"],
      ["GET", `/api/parent/fees/${paymentId}/checkout`, "POST"],
      ["GET", "/api/parent/fees/verify", "POST"],
      ["POST", `/api/parent/fees/payments/${paymentId}/receipt`, "GET"],
      ["GET", "/api/webhooks/cashfree", "POST"],
    ];
    for (const [method, path, allowed] of cases) {
      const response = await call(path, { method });
      expect(response.status, `${method} ${path}`).toBe(405);
      expect(response.headers.get("Allow"), `${method} ${path}`).toBe(allowed);
    }
  });

  it("revokes the session on logout and rejects it afterwards", async () => {
    const logout = await call("/api/auth/logout", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie, "X-CSRF-Token": csrfToken },
    });
    expect(logout.status).toBe(200);
    expect(await logout.json()).toMatchObject({ success: true });
    expect(logout.headers.get("Set-Cookie")).toContain("Max-Age=0");

    const me = await call("/api/auth/me", { headers: { Cookie: authCookie } });
    expect(me.status).toBe(401);
    expect(await me.json()).toMatchObject({ user: null });
  });

  it("fails closed on invalid Cashfree signatures and treats processed webhook events as duplicates", async () => {
    const secret = "test-only-cashfree-webhook-secret";
    const webhookEnv = { DB: env.DB, CASHFREE_SECRET_KEY: secret };
    const timestamp = "1760000000";
    const version = "2026-12-29";
    const rawBody = JSON.stringify({ type: "PAYMENT_PENDING_WEBHOOK", data: {} });
    const signature = await cashfreeSignature(secret, timestamp, rawBody);
    const sendWebhook = (sig, webhookVersion = version, eventId = "cashfree-test-event-001") =>
      worker.fetch(new Request(`${BASE}/api/webhooks/cashfree`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-webhook-signature": sig,
          "x-webhook-timestamp": timestamp,
          "x-webhook-version": webhookVersion,
          "x-idempotency-key": eventId,
        },
        body: rawBody,
      }), webhookEnv);

    const unconfigured = await worker.fetch(new Request(`${BASE}/api/webhooks/cashfree`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: rawBody,
    }), { DB: env.DB });
    expect(unconfigured.status).toBe(503);

    const invalidSignature = await sendWebhook("invalid-signature");
    expect(invalidSignature.status).toBe(401);

    const invalidVersion = await sendWebhook(signature, "2026-02-30", "cashfree-invalid-version");
    expect(invalidVersion.status).toBe(401);

    await env.DB.prepare(
      "INSERT INTO payment_webhook_events (id, provider, provider_event_id, event_type, processed_at) VALUES (?, 'cashfree', ?, ?, ?)",
    ).bind(crypto.randomUUID(), "cashfree-test-event-001", "PAYMENT_PENDING_WEBHOOK", new Date().toISOString()).run();
    const duplicate = await sendWebhook(signature);
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toMatchObject({ received: true, duplicate: true });
    const eventCount = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM payment_webhook_events WHERE provider = 'cashfree' AND provider_event_id = ?",
    ).bind("cashfree-test-event-001").first();
    expect(Number(eventCount.count)).toBe(1);
  });

  it("records one Cashfree success payment only when the signed order and amount match", async () => {
    const charge = await env.DB.prepare(
      "SELECT id, amount_paise AS amountPaise FROM fee_charges ORDER BY created_at LIMIT 1",
    ).first();
    const admin = await env.DB.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").first();
    expect(charge).not.toBeNull();
    expect(admin).not.toBeNull();

    const secret = "test-only-cashfree-webhook-secret";
    const webhookEnv = { DB: env.DB, CASHFREE_SECRET_KEY: secret };
    const paymentId = crypto.randomUUID();
    const orderId = "kprv-test-order-" + crypto.randomUUID();
    const providerPaymentId = "987654321";
    const amountPaise = Number(charge.amountPaise);
    const amount = amountPaise / 100;
    await env.DB.prepare(
      "INSERT INTO fee_payments (id, charge_id, provider, provider_order_id, amount_paise, status, initiated_by) VALUES (?, ?, 'cashfree', ?, ?, 'created', ?)",
    ).bind(paymentId, charge.id, orderId, amountPaise, admin.id).run();

    const timestamp = "1760000001";
    const eventId = "cashfree-success-event-" + crypto.randomUUID();
    const rawBody = JSON.stringify({
      type: "PAYMENT_SUCCESS_WEBHOOK",
      data: {
        order: { order_id: orderId, order_currency: "INR", order_amount: amount },
        payment: { payment_status: "SUCCESS", payment_amount: amount, cf_payment_id: providerPaymentId },
      },
    });
    const signature = await cashfreeSignature(secret, timestamp, rawBody);
    const request = () => worker.fetch(new Request(`${BASE}/api/webhooks/cashfree`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-webhook-signature": signature,
        "x-webhook-timestamp": timestamp,
        "x-webhook-version": "2026-12-29",
        "x-idempotency-key": eventId,
      },
      body: rawBody,
    }), webhookEnv);

    const accepted = await request();
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toMatchObject({ received: true });
    const paid = await env.DB.prepare(
      "SELECT status, provider_payment_id AS providerPaymentId, receipt_number AS receiptNumber, verified_at AS verifiedAt FROM fee_payments WHERE id = ?",
    ).bind(paymentId).first();
    expect(paid).toMatchObject({ status: "success", providerPaymentId, receiptNumber: expect.stringMatching(/^KPRV-\d{4}-[A-Z0-9]{8}$/) });
    expect(paid.verifiedAt).toBeTruthy();

    const audit = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM audit_logs WHERE entity_id = ? AND action = 'fee.payment.online'",
    ).bind(paymentId).first();
    expect(Number(audit.count)).toBe(1);

    const duplicate = await request();
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toMatchObject({ received: true, duplicate: true });
    const auditAfterDuplicate = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM audit_logs WHERE entity_id = ? AND action = 'fee.payment.online'",
    ).bind(paymentId).first();
    expect(Number(auditAfterDuplicate.count)).toBe(1);
  });

  it("does not issue receipts for Cashfree amount mismatches, pending events, or failed events", async () => {
    const admin = await env.DB.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").first();
    expect(admin).not.toBeNull();
    const secret = "test-only-cashfree-webhook-secret";
    const webhookEnv = { DB: env.DB, CASHFREE_SECRET_KEY: secret };
    const timestamp = "1760000002";
    const version = "2026-12-29";

    const createPayment = async (label) => {
      const studentId = crypto.randomUUID();
      const chargeId = crypto.randomUUID();
      const paymentId = crypto.randomUUID();
      const orderId = "kprv-" + label + "-" + crypto.randomUUID();
      await env.DB.prepare(
        "INSERT INTO students (id, admission_number, full_name) VALUES (?, ?, ?)",
      ).bind(studentId, "KPRV-" + label.toUpperCase() + "-" + crypto.randomUUID().slice(0, 6), "Cashfree " + label + " Test").run();
      await env.DB.prepare(
        "INSERT INTO fee_charges (id, student_id, fee_type_id, title, academic_year, amount_paise, created_by) VALUES (?, ?, 'fee_monthly', ?, '2026-2027', 50000, ?)",
      ).bind(chargeId, studentId, "Cashfree " + label + " Test Fee", admin.id).run();
      await env.DB.prepare(
        "INSERT INTO fee_payments (id, charge_id, provider, provider_order_id, amount_paise, status, initiated_by) VALUES (?, ?, 'cashfree', ?, 50000, 'created', ?)",
      ).bind(paymentId, chargeId, orderId, admin.id).run();
      return { paymentId, orderId };
    };

    const send = async ({ type, orderId, eventId, paymentAmount, orderAmount, paymentStatus }) => {
      const rawBody = JSON.stringify({
        type,
        data: {
          order: { order_id: orderId, order_currency: "INR", order_amount: orderAmount },
          payment: { payment_status: paymentStatus, payment_amount: paymentAmount, cf_payment_id: "987654321" },
        },
      });
      const signature = await cashfreeSignature(secret, timestamp, rawBody);
      return worker.fetch(new Request(`${BASE}/api/webhooks/cashfree`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-webhook-signature": signature,
          "x-webhook-timestamp": timestamp,
          "x-webhook-version": version,
          "x-idempotency-key": eventId,
        },
        body: rawBody,
      }), webhookEnv);
    };

    const mismatch = await createPayment("amount-mismatch");
    const mismatchResponse = await send({
      type: "PAYMENT_SUCCESS_WEBHOOK",
      orderId: mismatch.orderId,
      eventId: "cashfree-amount-mismatch-" + crypto.randomUUID(),
      paymentAmount: 400,
      orderAmount: 400,
      paymentStatus: "SUCCESS",
    });
    expect(mismatchResponse.status).toBe(200);
    const mismatchStored = await env.DB.prepare(
      "SELECT status, receipt_number AS receiptNumber FROM fee_payments WHERE id = ?",
    ).bind(mismatch.paymentId).first();
    expect(mismatchStored).toEqual({ status: "created", receiptNumber: null });

    const pending = await createPayment("pending");
    const pendingResponse = await send({
      type: "PAYMENT_PENDING_WEBHOOK",
      orderId: pending.orderId,
      eventId: "cashfree-pending-" + crypto.randomUUID(),
      paymentAmount: 500,
      orderAmount: 500,
      paymentStatus: "PENDING",
    });
    expect(pendingResponse.status).toBe(200);
    const pendingStored = await env.DB.prepare(
      "SELECT status, receipt_number AS receiptNumber FROM fee_payments WHERE id = ?",
    ).bind(pending.paymentId).first();
    expect(pendingStored).toEqual({ status: "created", receiptNumber: null });

    const failed = await createPayment("failed");
    const failedResponse = await send({
      type: "PAYMENT_FAILED_WEBHOOK",
      orderId: failed.orderId,
      eventId: "cashfree-failed-" + crypto.randomUUID(),
      paymentAmount: 500,
      orderAmount: 500,
      paymentStatus: "FAILED",
    });
    expect(failedResponse.status).toBe(200);
    const failedStored = await env.DB.prepare(
      "SELECT status, receipt_number AS receiptNumber FROM fee_payments WHERE id = ?",
    ).bind(failed.paymentId).first();
    expect(failedStored).toEqual({ status: "created", receiptNumber: null });
  });

  it("prevents a Cashfree provider payment reference from being reused across fee records", async () => {
    const admin = await env.DB.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").first();
    expect(admin).not.toBeNull();
    const createRecord = async (suffix) => {
      const studentId = crypto.randomUUID();
      const chargeId = crypto.randomUUID();
      const paymentId = crypto.randomUUID();
      await env.DB.prepare(
        "INSERT INTO students (id, admission_number, full_name) VALUES (?, ?, ?)",
      ).bind(studentId, "KPRV-REF-" + suffix + "-" + crypto.randomUUID().slice(0, 6), "Cashfree Reference " + suffix).run();
      await env.DB.prepare(
        "INSERT INTO fee_charges (id, student_id, fee_type_id, title, academic_year, amount_paise, created_by) VALUES (?, ?, 'fee_monthly', ?, '2026-2027', 50000, ?)",
      ).bind(chargeId, studentId, "Cashfree Reference " + suffix, admin.id).run();
      await env.DB.prepare(
        "INSERT INTO fee_payments (id, charge_id, provider, amount_paise, status, initiated_by) VALUES (?, ?, 'cashfree', 50000, 'created', ?)",
      ).bind(paymentId, chargeId, admin.id).run();
      return paymentId;
    };

    const firstPaymentId = await createRecord("FIRST");
    const secondPaymentId = await createRecord("SECOND");
    const providerReference = String(Date.now()) + String(crypto.getRandomValues(new Uint32Array(1))[0]);
    await env.DB.prepare(
      "UPDATE fee_payments SET provider_payment_id = ?, status = 'success', receipt_number = ?, verified_at = ? WHERE id = ?",
    ).bind(providerReference, "KPRV-2026-UNIQUE001", new Date().toISOString(), firstPaymentId).run();

    let duplicateProviderReferenceRejected = false;
    try {
      await env.DB.prepare(
        "UPDATE fee_payments SET provider_payment_id = ?, status = 'success', receipt_number = ?, verified_at = ? WHERE id = ?",
      ).bind(providerReference, "KPRV-2026-UNIQUE002", new Date().toISOString(), secondPaymentId).run();
    } catch {
      duplicateProviderReferenceRejected = true;
    }
    expect(duplicateProviderReferenceRejected).toBe(true);
    const second = await env.DB.prepare(
      "SELECT status, provider_payment_id AS providerPaymentId, receipt_number AS receiptNumber FROM fee_payments WHERE id = ?",
    ).bind(secondPaymentId).first();
    expect(second).toEqual({ status: "created", providerPaymentId: null, receiptNumber: null });
  });

  it("enforces one open Cashfree order per fee charge at the database level", async () => {
    const admin = await env.DB.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").first();
    expect(admin).not.toBeNull();
    const studentId = crypto.randomUUID();
    const chargeId = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO students (id, admission_number, full_name) VALUES (?, ?, ?)",
    ).bind(studentId, "KPRV-INDEX-" + crypto.randomUUID().slice(0, 8), "Cashfree Index Test Student").run();
    await env.DB.prepare(
      "INSERT INTO fee_charges (id, student_id, fee_type_id, title, academic_year, amount_paise, created_by) VALUES (?, ?, 'fee_monthly', ?, '2026-2027', 50000, ?)",
    ).bind(chargeId, studentId, "Cashfree Open Order Index Test", admin.id).run();

    const firstPaymentId = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO fee_payments (id, charge_id, provider, provider_order_id, amount_paise, status, initiated_by) VALUES (?, ?, 'cashfree', ?, 50000, 'created', ?)",
    ).bind(firstPaymentId, chargeId, "kprv-index-first-" + firstPaymentId, admin.id).run();

    let duplicateOpenOrderRejected = false;
    try {
      const duplicatePaymentId = crypto.randomUUID();
      await env.DB.prepare(
        "INSERT INTO fee_payments (id, charge_id, provider, provider_order_id, amount_paise, status, initiated_by) VALUES (?, ?, 'cashfree', ?, 50000, 'created', ?)",
      ).bind(duplicatePaymentId, chargeId, "kprv-index-second-" + duplicatePaymentId, admin.id).run();
    } catch {
      duplicateOpenOrderRejected = true;
    }
    expect(duplicateOpenOrderRejected).toBe(true);

    await env.DB.prepare("UPDATE fee_payments SET status = 'failed' WHERE id = ?")
      .bind(firstPaymentId).run();
    const retryPaymentId = crypto.randomUUID();
    const retry = await env.DB.prepare(
      "INSERT INTO fee_payments (id, charge_id, provider, provider_order_id, amount_paise, status, initiated_by) VALUES (?, ?, 'cashfree', ?, 50000, 'created', ?)",
    ).bind(retryPaymentId, chargeId, "kprv-index-retry-" + retryPaymentId, admin.id).run();
    expect(Number(retry.meta?.changes || 0)).toBe(1);
    const openOrders = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM fee_payments WHERE charge_id = ? AND provider = 'cashfree' AND status = 'created'",
    ).bind(chargeId).first();
    expect(Number(openOrders.count)).toBe(1);
  });

  it("rejects login requests without a valid same-origin JSON request", async () => {
    const missingOrigin = await exports.default.fetch(new Request(`${BASE}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: ADMIN_USERNAME, password: ADMIN_PASSWORD }),
    }));
    expect(missingOrigin.status).toBe(403);

    const foreignOrigin = await exports.default.fetch(new Request(`${BASE}/api/auth/login`, {
      method: "POST",
      headers: { Origin: "https://attacker.invalid", "Content-Type": "application/json" },
      body: JSON.stringify({ username: ADMIN_USERNAME, password: ADMIN_PASSWORD }),
    }));
    expect(foreignOrigin.status).toBe(403);

    const wrongContentType = await exports.default.fetch(new Request(`${BASE}/api/auth/login`, {
      method: "POST",
      headers: { Origin: ORIGIN, "Content-Type": "text/plain" },
      body: JSON.stringify({ username: ADMIN_USERNAME, password: ADMIN_PASSWORD }),
    }));
    expect(wrongContentType.status).toBe(400);

    for (const contentType of ["application/jsonp", "text/application/json"]) {
      const deceptiveContentType = await exports.default.fetch(new Request(`${BASE}/api/auth/login`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Content-Type": contentType },
        body: JSON.stringify({ username: ADMIN_USERNAME, password: ADMIN_PASSWORD }),
      }));
      expect(deceptiveContentType.status, contentType).toBe(400);
    }

    const jsonWithCharset = await exports.default.fetch(new Request(`${BASE}/api/auth/login`, {
      method: "POST",
      headers: { Origin: ORIGIN, "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ username: "missing-test-account", password: "not-a-real-password" }),
    }));
    expect(jsonWithCharset.status).toBe(401);

    const malformedJson = await exports.default.fetch(new Request(`${BASE}/api/auth/login`, {
      method: "POST",
      headers: { Origin: ORIGIN, "Content-Type": "application/json" },
      body: "{\"username\":",
    }));
    expect(malformedJson.status).toBe(400);

    const oversized = await exports.default.fetch(new Request(`${BASE}/api/auth/login`, {
      method: "POST",
      headers: { Origin: ORIGIN, "Content-Type": "application/json" },
      body: JSON.stringify({ username: ADMIN_USERNAME, password: "x".repeat(17000) }),
    }));
    expect(oversized.status).toBe(400);
  });


});
