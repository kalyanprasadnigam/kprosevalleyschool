import { beforeAll, describe, expect, it } from "vitest";
import { applyD1Migrations } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";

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

  it("rejects bootstrap requests without a same-origin header", async () => {
    const response = await call("/api/setup/bootstrap-admin", {
      method: "POST",
      body: { setupToken: BOOTSTRAP_TOKEN, username: ADMIN_USERNAME, password: ADMIN_PASSWORD },
    });
    expect(response.status).toBe(403);
  });

  it("creates only one administrator through the protected bootstrap route", async () => {
    const response = await call("/api/setup/bootstrap-admin", {
      method: "POST",
      headers: { Origin: ORIGIN },
      body: { setupToken: BOOTSTRAP_TOKEN, username: ADMIN_USERNAME, password: ADMIN_PASSWORD },
    });
    expect(response.status).toBe(201);
    expect((await response.json()).success).toBe(true);

    const second = await call("/api/setup/bootstrap-admin", {
      method: "POST",
      headers: { Origin: ORIGIN },
      body: { setupToken: BOOTSTRAP_TOKEN, username: "second-admin", password: ADMIN_PASSWORD },
    });
    expect(second.status).toBe(409);
  });

  it("authenticates the administrator and creates a session", async () => {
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
    expect(sessionMatch).not.toBeNull();
    authCookie = `__Host-kprv_session=${sessionMatch[1]}; __Host-kprv_csrf=${csrfToken}`;
  });

  it("rejects Admin API access without a session", async () => {
    const response = await call("/api/admin/class-sections");
    expect(response.status).toBe(401);
  });

  it("requires CSRF for Admin write requests", async () => {
    const response = await call("/api/admin/class-sections", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authCookie },
      body: { className: "Class 7", sectionName: "A", academicYear: "2026-2027" },
    });
    expect(response.status).toBe(403);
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
  });
});
