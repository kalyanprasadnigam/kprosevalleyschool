import { parseStudentXlsx } from "./xlsx-import.js";
const SESSION_COOKIE = "__Host-kprv_session";
const CSRF_COOKIE = "__Host-kprv_csrf";
const SESSION_SECONDS = 8 * 60 * 60;
const PASSWORD_ITERATIONS = 310000;
const encoder = new TextEncoder();

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
      "referrer-policy": "same-origin",
      ...extraHeaders,
    },
  });
}

function parseCookies(header = "") {
  const cookies = {};
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      // Ignore malformed cookie values instead of failing the entire request.
      delete cookies[key];
    }
  }
  return cookies;
}

function toBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function fromBase64Url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

function randomToken(byteLength = 32) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return toBase64Url(new Uint8Array(digest));
}

function constantTimeEqual(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i += 1) difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return difference === 0;
}

async function hashPassword(password) {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: PASSWORD_ITERATIONS },
    key,
    256,
  );
  return `pbkdf2-sha256$${PASSWORD_ITERATIONS}$${toBase64Url(salt)}$${toBase64Url(new Uint8Array(bits))}`;
}

async function verifyPassword(password, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2-sha256") return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 100000 || iterations > 1000000) return false;
  try {
    const salt = fromBase64Url(parts[2]);
    const expected = fromBase64Url(parts[3]);
    const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt, iterations },
      key,
      expected.length * 8,
    );
    const actual = toBase64Url(new Uint8Array(bits));
    return constantTimeEqual(actual, parts[3]);
  } catch {
    return false;
  }
}

function cookie(name, value, options = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, "Path=/", "Secure", "SameSite=Lax"];
  if (options.httpOnly) parts.push("HttpOnly");
  if (options.maxAge !== undefined) parts.push(`Max-Age=${options.maxAge}`);
  return parts.join("; ");
}

function clearCookie(name, httpOnly = false) {
  return cookie(name, "", { httpOnly, maxAge: 0 });
}

function isSameOrigin(request) {
  const origin = request.headers.get("Origin");
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

async function readJson(request) {
  const type = request.headers.get("Content-Type") || "";
  const mediaType = type.split(";", 1)[0].trim().toLowerCase();
  if (mediaType !== "application/json") throw new Error("Expected JSON request.");
  const raw = await request.text();
  if (encoder.encode(raw).byteLength > 16384) throw new Error("Request is too large.");
  return JSON.parse(raw);
}

async function getSession(request, db) {
  const cookies = parseCookies(request.headers.get("Cookie") || "");
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;
  const tokenHash = await sha256(token);
  const row = await db.prepare(
    `SELECT s.id AS session_id, s.user_id, s.csrf_token_hash, s.expires_at,
            u.username, u.role, u.is_active, u.must_change_password
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND u.is_active = 1`,
  ).bind(tokenHash, new Date().toISOString()).first();
  return row ? { ...row, cookies } : null;
}

async function requireCsrf(request, session) {
  const cookieToken = session.cookies[CSRF_COOKIE] || "";
  const headerToken = request.headers.get("X-CSRF-Token") || "";
  if (!cookieToken || !headerToken || !constantTimeEqual(cookieToken, headerToken)) return false;
  return constantTimeEqual(await sha256(cookieToken), session.csrf_token_hash);
}

async function recordLoginFailure(db, identifierHash) {
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const windowCutoff = new Date(nowMs - 15 * 60 * 1000).toISOString();
  const lockedUntil = new Date(nowMs + 15 * 60 * 1000).toISOString();
  // Keep the counter update atomic so simultaneous failed requests cannot overwrite one another.
  await db.prepare(
    `INSERT INTO login_attempts (identifier_hash, failed_count, window_started_at, locked_until)
     VALUES (?, 1, ?, NULL)
     ON CONFLICT(identifier_hash) DO UPDATE SET
       failed_count = CASE
         WHEN login_attempts.window_started_at > ? THEN login_attempts.failed_count + 1
         ELSE 1
       END,
       window_started_at = CASE
         WHEN login_attempts.window_started_at > ? THEN login_attempts.window_started_at
         ELSE excluded.window_started_at
       END,
       locked_until = CASE
         WHEN (CASE WHEN login_attempts.window_started_at > ?
                    THEN login_attempts.failed_count + 1 ELSE 1 END) >= 5
         THEN ? ELSE NULL
       END`,
  ).bind(identifierHash, now, windowCutoff, windowCutoff, windowCutoff, lockedUntil).run();
}

async function handleLogin(request, env) {
  if (!isSameOrigin(request)) return json({ error: "Request origin rejected." }, 403);
  let body;
  try { body = await readJson(request); } catch { return json({ error: "Invalid request." }, 400); }
  const username = typeof body.username === "string" ? body.username.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (username.length < 3 || username.length > 80 || !password || password.length > 256) {
    return json({ error: "Username or password is incorrect." }, 401);
  }

  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const identifierHash = await sha256(`${username.toLowerCase()}:${ip}`);
  const attempt = await env.DB.prepare(
    "SELECT failed_count, window_started_at, locked_until FROM login_attempts WHERE identifier_hash = ?",
  ).bind(identifierHash).first();
  if (attempt?.locked_until && Date.parse(attempt.locked_until) > Date.now()) {
    return json({ error: "Too many attempts. Please try again later." }, 429, { "retry-after": "900" });
  }

  const user = await env.DB.prepare(
    "SELECT id, username, password_hash, role, must_change_password FROM users WHERE username = ? COLLATE NOCASE AND is_active = 1",
  ).bind(username).first();

  const valid = user ? await verifyPassword(password, user.password_hash) : false;
  if (!valid) {
    await recordLoginFailure(env.DB, identifierHash);
    return json({ error: "Username or password is incorrect." }, 401);
  }

  await env.DB.prepare("DELETE FROM login_attempts WHERE identifier_hash = ?").bind(identifierHash).run();
  const sessionId = crypto.randomUUID();
  const sessionToken = randomToken();
  const csrfToken = randomToken();
  const expiresAt = new Date(Date.now() + SESSION_SECONDS * 1000).toISOString();
  await env.DB.prepare(
    "INSERT INTO sessions (id, user_id, token_hash, csrf_token_hash, expires_at) VALUES (?, ?, ?, ?, ?)",
  ).bind(sessionId, user.id, await sha256(sessionToken), await sha256(csrfToken), expiresAt).run();

  const response = json({
    user: { id: user.id, username: user.username, role: user.role, mustChangePassword: Boolean(user.must_change_password) },
    csrfToken,
  });
  response.headers.append("Set-Cookie", cookie(SESSION_COOKIE, sessionToken, { httpOnly: true, maxAge: SESSION_SECONDS }));
  response.headers.append("Set-Cookie", cookie(CSRF_COOKIE, csrfToken, { maxAge: SESSION_SECONDS }));
  return response;
}

async function handleMe(request, env) {
  const session = await getSession(request, env.DB);
  if (!session) return json({ user: null }, 401);
  return json({
    user: {
      id: session.user_id,
      username: session.username,
      role: session.role,
      mustChangePassword: Boolean(session.must_change_password),
    },
  });
}

async function handleLogout(request, env) {
  if (!isSameOrigin(request)) return json({ error: "Request origin rejected." }, 403);
  const session = await getSession(request, env.DB);
  if (session) {
    if (!(await requireCsrf(request, session))) return json({ error: "Security token check failed." }, 403);
    await env.DB.prepare("UPDATE sessions SET revoked_at = ? WHERE id = ?")
      .bind(new Date().toISOString(), session.session_id).run();
  }
  const response = json({ success: true });
  response.headers.append("Set-Cookie", clearCookie(SESSION_COOKIE, true));
  response.headers.append("Set-Cookie", clearCookie(CSRF_COOKIE));
  return response;
}

async function handleChangePassword(request, env) {
  if (!isSameOrigin(request)) return json({ error: "Request origin rejected." }, 403);
  const session = await getSession(request, env.DB);
  if (!session) return json({ error: "Authentication required." }, 401);
  if (!(await requireCsrf(request, session))) return json({ error: "Security token check failed." }, 403);

  let body;
  try { body = await readJson(request); } catch { return json({ error: "Invalid request." }, 400); }
  const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
  const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
  if (newPassword.length < 12 || newPassword.length > 256) {
    return json({ error: "New password must be at least 12 characters." }, 400);
  }
  const user = await env.DB.prepare("SELECT password_hash FROM users WHERE id = ? AND is_active = 1")
    .bind(session.user_id).first();
  if (!user || !(await verifyPassword(currentPassword, user.password_hash))) {
    return json({ error: "Current password is incorrect." }, 400);
  }

  const passwordHash = await hashPassword(newPassword);
  await env.DB.batch([
    env.DB.prepare("UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?")
      .bind(passwordHash, new Date().toISOString(), session.user_id),
    env.DB.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id <> ? AND revoked_at IS NULL")
      .bind(new Date().toISOString(), session.user_id, session.session_id),
  ]);
  return json({ success: true, message: "Password updated." });
}


async function handleBootstrapAdmin(request, env) {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, { allow: "POST" });
  if (!isSameOrigin(request)) return json({ error: "Request origin rejected." }, 403);
  if (typeof env.ADMIN_BOOTSTRAP_TOKEN !== "string" || env.ADMIN_BOOTSTRAP_TOKEN.length < 32) {
    return json({ error: "Admin setup is not enabled." }, 503);
  }

  let body;
  try { body = await readJson(request); } catch { return json({ error: "Invalid request." }, 400); }
  const suppliedToken = typeof body.setupToken === "string" ? body.setupToken : "";
  if (!constantTimeEqual(suppliedToken, env.ADMIN_BOOTSTRAP_TOKEN)) {
    return json({ error: "Setup authorization failed." }, 403);
  }

  const existingAdmin = await env.DB.prepare(
    "SELECT id FROM users WHERE role = 'admin' LIMIT 1",
  ).first();
  if (existingAdmin) return json({ error: "Administrator setup has already been completed." }, 409);

  const username = typeof body.username === "string" ? body.username.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username) || password.length < 12 || password.length > 256) {
    return json({ error: "Use a 3-40 character username and a password of at least 12 characters." }, 400);
  }

  const id = crypto.randomUUID();
  const passwordHash = await hashPassword(password);
  let created;
  try {
    created = await env.DB.prepare(
      "INSERT INTO users (id, username, password_hash, role, must_change_password) SELECT ?, ?, ?, 'admin', 0 WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin')",
    ).bind(id, username, passwordHash).run();
  } catch {
    return json({ error: "Administrator could not be created. The username may already be in use." }, 409);
  }
  if (Number(created.meta?.changes || 0) !== 1) {
    return json({ error: "Administrator setup has already been completed." }, 409);
  }
  await env.DB.prepare(
    "INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, details_json) VALUES (?, NULL, 'admin.bootstrap', 'user', ?, ?)",
  ).bind(crypto.randomUUID(), id, JSON.stringify({ username })).run();
  return json({ success: true, message: "Administrator account created. Remove the bootstrap secret after setup." }, 201);
}

async function requireTeacher(request, env) {
  const session = await getSession(request, env.DB);
  if (!session) return { error: json({ error: "Authentication required." }, 401) };
  if (session.role !== "teacher") return { error: json({ error: "Teacher access required." }, 403) };
  if (session.must_change_password) return { error: json({ error: "Change your password before using teacher features." }, 403) };
  return { session };
}

async function handleTeacherAssignments(request, env) {
  const auth = await requireTeacher(request, env);
  if (auth.error) return auth.error;
  const teacher = await env.DB.prepare("SELECT tp.id, tp.full_name AS fullName, tp.staff_code AS staffCode FROM teacher_profiles tp JOIN users u ON u.id = tp.user_id WHERE tp.user_id = ? AND tp.is_active = 1 AND u.is_active = 1 AND u.role = 'teacher'").bind(auth.session.user_id).first();
  if (!teacher) return json({ error: "Teacher profile is inactive or unavailable." }, 403);
  const result = await env.DB.prepare("SELECT cs.id AS classSectionId, cs.class_name AS className, cs.section_name AS sectionName, cs.academic_year AS academicYear, COUNT(s.id) AS studentCount FROM teacher_class_sections tcs JOIN class_sections cs ON cs.id = tcs.class_section_id AND cs.is_active = 1 LEFT JOIN students s ON s.class_section_id = cs.id AND s.is_active = 1 WHERE tcs.teacher_id = ? AND tcs.is_active = 1 GROUP BY cs.id, cs.class_name, cs.section_name, cs.academic_year ORDER BY cs.class_name, cs.section_name, cs.academic_year").bind(teacher.id).all();
  const assignments = result.results || [];
  return json({ teacher: { fullName: teacher.fullName, staffCode: teacher.staffCode }, assignments, summary: { assignedSections: assignments.length, studentsAcrossAssignedSections: assignments.reduce((total, item) => total + Number(item.studentCount || 0), 0) } });
}

async function requireStudent(request, env) {
  const session = await getSession(request, env.DB);
  if (!session) return { error: json({ error: "Authentication required." }, 401) };
  if (session.role !== "student") return { error: json({ error: "Student access required." }, 403) };
  if (session.must_change_password) return { error: json({ error: "Change your password before using student features." }, 403) };
  return { session };
}

async function handleStudentProfile(request, env) {
  const auth = await requireStudent(request, env);
  if (auth.error) return auth.error;
  const student = await env.DB.prepare(
    "SELECT s.id, s.full_name AS fullName, s.admission_number AS admissionNumber, s.admission_date AS admissionDate, s.is_active AS isActive, cs.class_name AS className, cs.section_name AS sectionName, cs.academic_year AS academicYear FROM students s LEFT JOIN class_sections cs ON cs.id = s.class_section_id AND cs.is_active = 1 JOIN users u ON u.id = s.user_id WHERE s.user_id = ? AND s.is_active = 1 AND u.is_active = 1 AND u.role = 'student' LIMIT 1",
  ).bind(auth.session.user_id).first();
  if (!student) return json({ error: "Student profile is inactive or unavailable." }, 403);
  return json({ student: {
    fullName: student.fullName,
    admissionNumber: student.admissionNumber,
    admissionDate: student.admissionDate,
    className: student.className,
    sectionName: student.sectionName,
    academicYear: student.academicYear,
    status: "Active",
  } });
}

async function requireParent(request, env) {
  const session = await getSession(request, env.DB);
  if (!session) return { error: json({ error: "Authentication required." }, 401) };
  if (session.role !== "parent") return { error: json({ error: "Parent access required." }, 403) };
  if (session.must_change_password) return { error: json({ error: "Change your password before using parent features." }, 403) };
  return { session };
}

async function handleParentChildren(request, env) {
  const auth = await requireParent(request, env);
  if (auth.error) return auth.error;
  const guardian = await env.DB.prepare(
    "SELECT gp.id, gp.full_name AS fullName FROM guardian_profiles gp JOIN users u ON u.id = gp.user_id WHERE gp.user_id = ? AND u.is_active = 1 AND u.role = 'parent' LIMIT 1",
  ).bind(auth.session.user_id).first();
  if (!guardian) return json({ error: "Parent profile is inactive or unavailable." }, 403);
  const result = await env.DB.prepare(
    "SELECT s.id, s.full_name AS fullName, s.admission_number AS admissionNumber, s.admission_date AS admissionDate, cs.class_name AS className, cs.section_name AS sectionName, cs.academic_year AS academicYear FROM student_guardians sg JOIN students s ON s.id = sg.student_id AND s.is_active = 1 LEFT JOIN class_sections cs ON cs.id = s.class_section_id AND cs.is_active = 1 WHERE sg.guardian_id = ? ORDER BY s.full_name COLLATE NOCASE",
  ).bind(guardian.id).all();
  return json({ parent: { fullName: guardian.fullName }, children: result.results || [] });
}

async function handleAdminFeeReceipt(request, env, paymentId) {
  if (request.method !== "GET") return json({ error: "Method not allowed." }, 405, { allow: "GET" });
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;
  const receipt = await env.DB.prepare(
    "SELECT p.id AS paymentId, p.receipt_number AS receiptNumber, p.amount_paise AS amountPaise, " +
    "p.provider AS paymentProvider, p.provider_payment_id AS providerPaymentId, p.verified_at AS issuedAt, c.title AS feeTitle, c.academic_year AS academicYear, " +
    "c.period_label AS periodLabel, c.amount_paise AS chargeAmountPaise, c.due_date AS dueDate, " +
    "ft.label AS feeTypeLabel, s.full_name AS studentName, s.admission_number AS admissionNumber, " +
    "cs.class_name AS className, cs.section_name AS sectionName " +
    "FROM fee_payments p JOIN fee_charges c ON c.id = p.charge_id " +
    "JOIN students s ON s.id = c.student_id JOIN fee_types ft ON ft.id = c.fee_type_id " +
    "LEFT JOIN class_sections cs ON cs.id = s.class_section_id " +
    "WHERE p.id = ? AND p.status = 'success' LIMIT 1",
  ).bind(paymentId).first();
  if (!receipt) return json({ error: "Receipt not found." }, 404);
  return json({ receipt: { ...receipt, amountPaise: Number(receipt.amountPaise), chargeAmountPaise: Number(receipt.chargeAmountPaise) } });
}


async function hmacSha256Base64(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
  let binary = "";
  for (const byte of signature) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function cashfreeConfig(env) {
  if (env.CASHFREE_MODE !== "sandbox" || !env.CASHFREE_APP_ID || !env.CASHFREE_SECRET_KEY) return null;
  return {
    baseUrl: "https://sandbox.cashfree.com/pg",
    headers: {
      "x-client-id": env.CASHFREE_APP_ID,
      "x-client-secret": env.CASHFREE_SECRET_KEY,
      "x-api-version": "2025-01-01",
      "content-type": "application/json",
      accept: "application/json",
    },
  };
}

async function handleParentFeeCheckout(request, env, chargeId) {
  const auth = await requireParent(request, env);
  if (auth.error) return auth.error;
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, { allow: "POST" });
  if (!isSameOrigin(request) || !(await requireCsrf(request, auth.session))) {
    return json({ error: "Security token check failed." }, 403);
  }
  const provider = await cashfreeConfig(env);
  if (!provider) return json({ error: "Cashfree Sandbox is not configured yet. Please contact the school office." }, 503);
  const guardian = await env.DB.prepare(
    "SELECT gp.id, gp.full_name AS fullName, gp.phone, gp.email FROM guardian_profiles gp JOIN users u ON u.id = gp.user_id " +
    "WHERE gp.user_id = ? AND u.is_active = 1 AND u.role = 'parent' LIMIT 1",
  ).bind(auth.session.user_id).first();
  if (!guardian) return json({ error: "Parent profile is inactive or unavailable." }, 403);
  const phoneDigits = String(guardian.phone || "").replace(/[^\d]/g, "");
  const phone = phoneDigits.length === 10 ? "+91" + phoneDigits :
    (phoneDigits.length === 12 && phoneDigits.startsWith("91") ? "+" + phoneDigits : "");
  if (!phone) {
    return json({ error: "Please ask the school office to update the parent mobile number before online payment." }, 409);
  }
  const charge = await env.DB.prepare(
    "SELECT c.id, c.title, c.amount_paise AS amountPaise, c.status, s.full_name AS childName, " +
    "COALESCE((SELECT SUM(p.amount_paise) FROM fee_payments p WHERE p.charge_id = c.id AND p.status = 'success'), 0) AS paidPaise " +
    "FROM fee_charges c JOIN students s ON s.id = c.student_id AND s.is_active = 1 " +
    "JOIN student_guardians sg ON sg.student_id = s.id AND sg.guardian_id = ? " +
    "WHERE c.id = ? LIMIT 1",
  ).bind(guardian.id, chargeId).first();
  if (!charge) return json({ error: "Fee charge not found for your linked children." }, 404);
  if (charge.status === "waived") return json({ error: "This fee has been waived." }, 409);
  const amountPaise = Number(charge.amountPaise) - Number(charge.paidPaise);
  if (!Number.isSafeInteger(amountPaise) || amountPaise < 100) {
    return json({ error: "There is no outstanding balance for this fee." }, 409);
  }

  const existingPending = await env.DB.prepare(
    "SELECT id AS paymentId, provider_order_id AS orderId, amount_paise AS amountPaise " +
    "FROM fee_payments WHERE charge_id = ? AND provider = 'cashfree' AND status = 'created' " +
    "AND provider_order_id IS NOT NULL ORDER BY created_at DESC LIMIT 1",
  ).bind(chargeId).first();
  if (existingPending) {
    if (Number(existingPending.amountPaise) !== amountPaise) {
      return json({ error: "An earlier Cashfree order is still open for a different balance. Please contact the school office." }, 409);
    }
    const lookup = await fetch(provider.baseUrl + "/orders/" + encodeURIComponent(existingPending.orderId), { headers: provider.headers });
    const order = await lookup.json().catch(() => ({}));
    if (!lookup.ok || typeof order.payment_session_id !== "string") {
      return json({ error: "The existing Cashfree order could not be resumed. Please contact the school office." }, 502);
    }
    return json({
      paymentId: existingPending.paymentId, orderId: existingPending.orderId,
      paymentSessionId: order.payment_session_id, amountPaise,
      mode: "sandbox", description: charge.title,
    }, 200);
  }

  const paymentId = crypto.randomUUID();
  const created = await env.DB.prepare(
    "INSERT INTO fee_payments (id, charge_id, provider, amount_paise, status, initiated_by) " +
    "SELECT ?, ?, 'cashfree', ?, 'created', ? WHERE NOT EXISTS (" +
    "SELECT 1 FROM fee_payments WHERE charge_id = ? AND provider = 'cashfree' AND status = 'created')",
  ).bind(paymentId, chargeId, amountPaise, auth.session.user_id, chargeId).run();
  if (Number(created.meta?.changes || 0) !== 1) {
    return json({ error: "A Cashfree payment order is already being prepared. Please refresh in a moment." }, 409);
  }

  const orderId = "kprv_" + paymentId.replace(/-/g, "");
  const origin = new URL(request.url).origin;
  let response;
  try {
    response = await fetch(provider.baseUrl + "/orders", {
      method: "POST",
      headers: provider.headers,
      body: JSON.stringify({
        order_id: orderId,
        order_amount: Number((amountPaise / 100).toFixed(2)),
        order_currency: "INR",
        customer_details: {
          customer_id: "parent_" + guardian.id.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40),
          customer_name: String(guardian.fullName || "Parent").slice(0, 100),
          customer_phone: phone,
          ...(typeof guardian.email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guardian.email) ? { customer_email: guardian.email.slice(0, 100) } : {}),
        },
        order_note: ("School fee: " + charge.title).slice(0, 250),
        order_meta: {
          return_url: origin + "/school-portal/parent.html?payment_return=1&fee_payment_id=" + paymentId + "&order_id={order_id}",
        },
      }),
    });
  } catch {
    await env.DB.prepare("UPDATE fee_payments SET status = 'failed' WHERE id = ? AND status = 'created'").bind(paymentId).run();
    return json({ error: "Cashfree is temporarily unavailable. Please try again." }, 502);
  }
  const order = await response.json().catch(() => ({}));
  if (!response.ok || order.order_id !== orderId || typeof order.payment_session_id !== "string" ||
      Number((Number(order.order_amount) * 100).toFixed(0)) !== amountPaise || order.order_currency !== "INR") {
    await env.DB.prepare("UPDATE fee_payments SET status = 'failed' WHERE id = ? AND status = 'created'").bind(paymentId).run();
    return json({ error: "Cashfree could not create a valid payment session. Please try again." }, 502);
  }
  const linked = await env.DB.prepare(
    "UPDATE fee_payments SET provider_order_id = ? WHERE id = ? AND provider = 'cashfree' AND status = 'created'",
  ).bind(orderId, paymentId).run();
  if (Number(linked.meta?.changes || 0) !== 1) {
    return json({ error: "The Cashfree order could not be linked safely. Please contact the school office." }, 409);
  }
  return json({ paymentId, orderId, paymentSessionId: order.payment_session_id, amountPaise, mode: "sandbox", description: charge.title }, 201);
}

async function handleParentFeeVerify(request, env) {
  const auth = await requireParent(request, env);
  if (auth.error) return auth.error;
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, { allow: "POST" });
  if (!isSameOrigin(request) || !(await requireCsrf(request, auth.session))) {
    return json({ error: "Security token check failed." }, 403);
  }
  const provider = await cashfreeConfig(env);
  if (!provider) return json({ error: "Cashfree Sandbox is not configured yet." }, 503);
  let body;
  try { body = await readJson(request); } catch { return json({ error: "Invalid payment response." }, 400); }
  const feePaymentId = typeof body.feePaymentId === "string" ? body.feePaymentId : "";
  const orderId = typeof body.orderId === "string" ? body.orderId : "";
  if (!/^[A-Fa-f0-9-]{36}$/.test(feePaymentId) || !/^kprv_[a-f0-9]{32}$/.test(orderId)) {
    return json({ error: "Cashfree payment order details are invalid." }, 400);
  }
  const guardian = await env.DB.prepare(
    "SELECT gp.id FROM guardian_profiles gp WHERE gp.user_id = ? LIMIT 1",
  ).bind(auth.session.user_id).first();
  if (!guardian) return json({ error: "Parent profile is unavailable." }, 403);
  const pending = await env.DB.prepare(
    "SELECT fp.id, fp.charge_id AS chargeId, fp.amount_paise AS amountPaise, fp.provider_order_id AS orderId, " +
    "fp.provider_payment_id AS providerPaymentId, fp.status " +
    "FROM fee_payments fp JOIN fee_charges c ON c.id = fp.charge_id " +
    "JOIN students s ON s.id = c.student_id JOIN student_guardians sg ON sg.student_id = s.id " +
    "WHERE fp.provider = 'cashfree' AND fp.id = ? AND fp.provider_order_id = ? AND sg.guardian_id = ? LIMIT 1",
  ).bind(feePaymentId, orderId, guardian.id).first();
  if (!pending) return json({ error: "This Cashfree order does not belong to your account." }, 404);
  if (pending.status === "success") return json({ success: true, alreadyVerified: true });

  let order;
  let payments;
  try {
    const [orderResponse, paymentsResponse] = await Promise.all([
      fetch(provider.baseUrl + "/orders/" + encodeURIComponent(orderId), { headers: provider.headers }),
      fetch(provider.baseUrl + "/orders/" + encodeURIComponent(orderId) + "/payments", { headers: provider.headers }),
    ]);
    order = await orderResponse.json().catch(() => ({}));
    payments = await paymentsResponse.json().catch(() => []);
    if (!orderResponse.ok || !paymentsResponse.ok) return json({ error: "Cashfree payment status could not yet be confirmed. Please refresh in a moment." }, 502);
  } catch {
    return json({ error: "Cashfree payment status could not yet be confirmed. Please refresh in a moment." }, 502);
  }
  const paid = Array.isArray(payments) ? payments.find((item) => item.payment_status === "SUCCESS") : null;
  if (order.order_status !== "PAID" || order.order_id !== orderId || order.order_currency !== "INR" ||
      Number((Number(order.order_amount) * 100).toFixed(0)) !== Number(pending.amountPaise) ||
      !paid || Number((Number(paid.payment_amount) * 100).toFixed(0)) !== Number(pending.amountPaise)) {
    return json({ error: "Cashfree has not confirmed a successful payment for this exact fee amount yet. Do not retry if money was debited; refresh or contact the school office." }, 409);
  }
  const providerPaymentId = String(paid.cf_payment_id || "");
  if (!/^\d{1,30}$/.test(providerPaymentId)) return json({ error: "Cashfree payment reference is not valid yet." }, 409);
  const receiptNumber = "KPRV-" + new Date().getFullYear() + "-" + crypto.randomUUID().slice(0, 8).toUpperCase();
  const verifiedAt = new Date().toISOString();
  const update = await env.DB.prepare(
    "UPDATE fee_payments SET provider_payment_id = ?, status = 'success', receipt_number = ?, verified_at = ? " +
    "WHERE id = ? AND provider = 'cashfree' AND provider_order_id = ? AND status = 'created' AND amount_paise = ?",
  ).bind(providerPaymentId, receiptNumber, verifiedAt, pending.id, orderId, Number(pending.amountPaise)).run();
  if (Number(update.meta?.changes || 0) !== 1) {
    const current = await env.DB.prepare("SELECT status, provider_payment_id FROM fee_payments WHERE id = ?").bind(pending.id).first();
    if (current?.status !== "success" || current.provider_payment_id !== providerPaymentId) {
      return json({ error: "Payment record changed. Please refresh the fee overview." }, 409);
    }
  } else {
    await env.DB.prepare(
      "INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, details_json) " +
      "VALUES (?, ?, 'fee.payment.online', 'fee_payment', ?, ?)",
    ).bind(crypto.randomUUID(), auth.session.user_id, pending.id,
      JSON.stringify({ chargeId: pending.chargeId, amountPaise: Number(pending.amountPaise), provider: "cashfree", receiptNumber })).run();
  }
  return json({ success: true, receiptNumber });
}

async function handleCashfreeWebhook(request, env) {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, { allow: "POST" });
  if (!env.CASHFREE_SECRET_KEY) return json({ error: "Webhook is not configured." }, 503);
  const rawBody = await request.text();
  if (encoder.encode(rawBody).byteLength > 1048576) return json({ error: "Payload too large." }, 413);
  const signature = request.headers.get("x-webhook-signature") || "";
  const timestamp = request.headers.get("x-webhook-timestamp") || "";
  const webhookVersion = request.headers.get("x-webhook-version") || "";
  const parsedWebhookVersion = /^\d{4}-\d{2}-\d{2}$/.test(webhookVersion)
    ? new Date(webhookVersion + "T00:00:00.000Z")
    : null;
  const validWebhookVersion = parsedWebhookVersion &&
    Number.isFinite(parsedWebhookVersion.getTime()) &&
    parsedWebhookVersion.toISOString().slice(0, 10) === webhookVersion;
  const expected = await hmacSha256Base64(env.CASHFREE_SECRET_KEY, timestamp + rawBody);
  if (!timestamp || !/^\d{10,16}$/.test(timestamp) || !validWebhookVersion ||
      !signature || !constantTimeEqual(expected, signature)) {
    return json({ error: "Invalid Cashfree webhook signature." }, 401);
  }
  let event;
  try { event = JSON.parse(rawBody); } catch { return json({ error: "Invalid webhook payload." }, 400); }
  const eventId = request.headers.get("x-idempotency-key") || (timestamp + ":" + signature);
  if (eventId.length > 200 || typeof event.type !== "string") {
    return json({ error: "Webhook event metadata is missing." }, 400);
  }
  const prior = await env.DB.prepare(
    "SELECT id, processed_at AS processedAt FROM payment_webhook_events WHERE provider = 'cashfree' AND provider_event_id = ? LIMIT 1",
  ).bind(eventId).first();
  if (prior?.processedAt) return json({ received: true, duplicate: true });
  await env.DB.prepare(
    "INSERT OR IGNORE INTO payment_webhook_events (id, provider, provider_event_id, event_type) VALUES (?, 'cashfree', ?, ?)",
  ).bind(crypto.randomUUID(), eventId, event.type).run();

  const orderId = event.data?.order?.order_id;
  const payment = event.data?.payment;
  if (event.type === "PAYMENT_SUCCESS_WEBHOOK" && typeof orderId === "string" &&
      event.data?.order?.order_currency === "INR" && payment?.payment_status === "SUCCESS") {
    const amountPaise = Math.round(Number(payment.payment_amount) * 100);
    const orderAmountPaise = Math.round(Number(event.data.order.order_amount) * 100);
    const providerPaymentId = String(payment.cf_payment_id || "");
    if (!Number.isSafeInteger(amountPaise) || amountPaise < 100 || orderAmountPaise !== amountPaise || !/^\d{1,30}$/.test(providerPaymentId)) {
      return json({ error: "Cashfree payment details are invalid." }, 400);
    }
    const receiptNumber = "KPRV-" + new Date().getFullYear() + "-" + crypto.randomUUID().slice(0, 8).toUpperCase();
    const verifiedAt = new Date().toISOString();
    const update = await env.DB.prepare(
      "UPDATE fee_payments SET provider_payment_id = ?, status = 'success', receipt_number = ?, verified_at = ? " +
      "WHERE provider = 'cashfree' AND provider_order_id = ? AND amount_paise = ? AND status = 'created'",
    ).bind(providerPaymentId, receiptNumber, verifiedAt, orderId, amountPaise).run();
    if (Number(update.meta?.changes || 0) === 1) {
      const row = await env.DB.prepare("SELECT id, charge_id AS chargeId, initiated_by AS actorId FROM fee_payments WHERE provider_payment_id = ?").bind(providerPaymentId).first();
      if (row) await env.DB.prepare(
        "INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, details_json) VALUES (?, ?, 'fee.payment.online', 'fee_payment', ?, ?)",
      ).bind(crypto.randomUUID(), row.actorId, row.id,
        JSON.stringify({ chargeId: row.chargeId, amountPaise, provider: "cashfree", receiptNumber, source: "webhook" })).run();
    }
  }
  await env.DB.prepare(
    "UPDATE payment_webhook_events SET processed_at = ? WHERE provider = 'cashfree' AND provider_event_id = ?",
  ).bind(new Date().toISOString(), eventId).run();
  return json({ received: true });
}


async function handleParentFeeReceipt(request, env, paymentId) {
  const auth = await requireParent(request, env);
  if (auth.error) return auth.error;
  if (request.method !== "GET") return json({ error: "Method not allowed." }, 405, { allow: "GET" });
  const guardian = await env.DB.prepare(
    "SELECT gp.id FROM guardian_profiles gp JOIN users u ON u.id = gp.user_id " +
    "WHERE gp.user_id = ? AND u.is_active = 1 AND u.role = 'parent' LIMIT 1",
  ).bind(auth.session.user_id).first();
  if (!guardian) return json({ error: "Parent profile is inactive or unavailable." }, 403);
  const receipt = await env.DB.prepare(
    "SELECT p.id AS paymentId, p.receipt_number AS receiptNumber, p.amount_paise AS amountPaise, " +
    "p.provider AS paymentProvider, p.provider_payment_id AS providerPaymentId, p.verified_at AS issuedAt, " +
    "c.title AS feeTitle, c.academic_year AS academicYear, c.period_label AS periodLabel, " +
    "c.amount_paise AS chargeAmountPaise, c.due_date AS dueDate, ft.label AS feeTypeLabel, " +
    "s.full_name AS studentName, s.admission_number AS admissionNumber, " +
    "cs.class_name AS className, cs.section_name AS sectionName " +
    "FROM fee_payments p JOIN fee_charges c ON c.id = p.charge_id " +
    "JOIN students s ON s.id = c.student_id AND s.is_active = 1 " +
    "JOIN student_guardians sg ON sg.student_id = s.id AND sg.guardian_id = ? " +
    "JOIN fee_types ft ON ft.id = c.fee_type_id LEFT JOIN class_sections cs ON cs.id = s.class_section_id " +
    "WHERE p.id = ? AND p.status = 'success' LIMIT 1",
  ).bind(guardian.id, paymentId).first();
  if (!receipt) return json({ error: "Receipt not found for your linked children." }, 404);
  return json({ receipt: { ...receipt, amountPaise: Number(receipt.amountPaise), chargeAmountPaise: Number(receipt.chargeAmountPaise) } });
}

async function handleParentFees(request, env) {
  const auth = await requireParent(request, env);
  if (auth.error) return auth.error;
  const guardian = await env.DB.prepare(
    "SELECT gp.id FROM guardian_profiles gp JOIN users u ON u.id = gp.user_id " +
    "WHERE gp.user_id = ? AND u.is_active = 1 AND u.role = 'parent' LIMIT 1",
  ).bind(auth.session.user_id).first();
  if (!guardian) return json({ error: "Parent profile is inactive or unavailable." }, 403);
  const result = await env.DB.prepare(
    "SELECT c.id, s.full_name AS childName, s.admission_number AS admissionNumber, " +
    "c.title, c.academic_year AS academicYear, c.period_label AS periodLabel, " +
    "c.amount_paise AS amountPaise, c.due_date AS dueDate, ft.label AS feeTypeLabel, " +
    "COALESCE(SUM(CASE WHEN p.status = 'success' THEN p.amount_paise ELSE 0 END), 0) AS paidPaise, " +
    "(SELECT fp.id FROM fee_payments fp WHERE fp.charge_id = c.id AND fp.status = 'success' ORDER BY fp.verified_at DESC LIMIT 1) AS latestPaymentId, " +
    "CASE WHEN c.status = 'waived' THEN 'waived' " +
    "WHEN COALESCE(SUM(CASE WHEN p.status = 'success' THEN p.amount_paise ELSE 0 END), 0) >= c.amount_paise THEN 'paid' " +
    "WHEN COALESCE(SUM(CASE WHEN p.status = 'success' THEN p.amount_paise ELSE 0 END), 0) > 0 THEN 'part_paid' ELSE 'pending' END AS status " +
    "FROM student_guardians sg JOIN students s ON s.id = sg.student_id AND s.is_active = 1 " +
    "JOIN fee_charges c ON c.student_id = s.id JOIN fee_types ft ON ft.id = c.fee_type_id " +
    "LEFT JOIN fee_payments p ON p.charge_id = c.id WHERE sg.guardian_id = ? " +
    "GROUP BY c.id ORDER BY c.created_at DESC, s.full_name COLLATE NOCASE LIMIT 200",
  ).bind(guardian.id).all();
  const feeCharges = (result.results || []).map((row) => ({
    ...row,
    amountPaise: Number(row.amountPaise),
    paidPaise: Number(row.paidPaise),
    balancePaise: Math.max(0, Number(row.amountPaise) - Number(row.paidPaise)),
  }));
  return json({ feeCharges });
}

async function requireAdmin(request, env) {
  const session = await getSession(request, env.DB);
  if (!session) return { error: json({ error: "Authentication required." }, 401) };
  if (session.role !== "admin") return { error: json({ error: "Administrator access required." }, 403) };
  if (session.must_change_password) {
    return { error: json({ error: "Change your password before using administrator features." }, 403) };
  }
  if (request.method !== "GET" && !(await requireCsrf(request, session))) {
    return { error: json({ error: "Security token check failed." }, 403) };
  }
  return { session };
}

async function handleAdminProfile(request, env) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;
  if (request.method === "GET") {
    const profile = await env.DB.prepare(
      "SELECT username FROM users WHERE id = ? AND role = 'admin' AND is_active = 1 LIMIT 1",
    ).bind(auth.session.user_id).first();
    if (!profile) return json({ error: "Administrator account is unavailable." }, 403);
    return json({ profile: { username: profile.username } });
  }
  if (request.method === "PATCH") {
    if (!isSameOrigin(request) || !(await requireCsrf(request, auth.session))) {
      return json({ error: "Security token check failed." }, 403);
    }
    let body;
    try { body = await readJson(request); } catch { return json({ error: "Invalid request." }, 400); }
    const username = typeof body.username === "string" ? body.username.trim() : "";
    const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
    if (!/^[A-Za-z0-9._-]{3,40}$/.test(username) || !currentPassword || currentPassword.length > 256) {
      return json({ error: "Enter a valid username (3–40 characters) and your current password." }, 400);
    }
    const current = await env.DB.prepare(
      "SELECT username, password_hash AS passwordHash FROM users WHERE id = ? AND role = 'admin' AND is_active = 1 LIMIT 1",
    ).bind(auth.session.user_id).first();
    if (!current) return json({ error: "Administrator account is unavailable." }, 403);
    if (!(await verifyPassword(currentPassword, current.passwordHash))) {
      return json({ error: "Current password is incorrect." }, 401);
    }
    const duplicate = await env.DB.prepare(
      "SELECT id FROM users WHERE username = ? COLLATE NOCASE AND id <> ? LIMIT 1",
    ).bind(username, auth.session.user_id).first();
    if (duplicate) return json({ error: "That username is already in use. Choose another one." }, 409);
    const updatedAt = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare("UPDATE users SET username = ?, updated_at = ? WHERE id = ? AND role = 'admin'")
        .bind(username, updatedAt, auth.session.user_id),
      env.DB.prepare(
        "INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, details_json) VALUES (?, ?, 'admin.username.change', 'user', ?, ?)",
      ).bind(crypto.randomUUID(), auth.session.user_id, auth.session.user_id,
        JSON.stringify({ previousUsername: current.username, newUsername: username })),
    ]);
    return json({ success: true, profile: { username }, message: "Administrator username updated successfully." });
  }
  return json({ error: "Method not allowed." }, 405, { allow: "GET, PATCH" });
}


async function handleAdminAuditLogs(request, env) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;
  if (request.method !== "GET") return json({ error: "Method not allowed." }, 405, { allow: "GET" });

  const url = new URL(request.url);
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 50));
  const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);
  const action = (url.searchParams.get("action") || "").trim().slice(0, 80);
  const entityType = (url.searchParams.get("entityType") || "").trim().slice(0, 80);
  const filters = [];
  const values = [];
  if (action) { filters.push("a.action = ?"); values.push(action); }
  if (entityType) { filters.push("a.entity_type = ?"); values.push(entityType); }
  const where = filters.length ? "WHERE " + filters.join(" AND ") : "";
  const result = await env.DB.prepare(
    "SELECT a.id, a.actor_user_id AS actorUserId, u.username AS actorUsername, " +
    "a.action, a.entity_type AS entityType, a.entity_id AS entityId, a.details_json AS detailsJson, a.created_at AS createdAt " +
    "FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id " + where +
    " ORDER BY a.created_at DESC, a.id DESC LIMIT ? OFFSET ?",
  ).bind(...values, limit + 1, offset).all();
  const rows = result.results || [];
  const logs = rows.slice(0, limit).map((row) => {
    let details = null;
    try { details = row.detailsJson ? JSON.parse(row.detailsJson) : null; } catch { details = null; }
    return {
      id: row.id,
      actorUserId: row.actorUserId,
      actorUsername: row.actorUsername || "System",
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      details,
      createdAt: row.createdAt,
    };
  });
  return json({ logs, limit, offset, hasMore: rows.length > limit });
}

async function handleAdminFees(request, env) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;
  const paymentMatch = new URL(request.url).pathname.match(/^\/api\/admin\/fees\/charges\/([A-Za-z0-9-]{36})\/payments$/);
  if (request.method === "GET" && paymentMatch) {
    const charge = await env.DB.prepare(
      "SELECT c.id, c.title, s.full_name AS studentName, s.admission_number AS admissionNumber " +
      "FROM fee_charges c JOIN students s ON s.id = c.student_id WHERE c.id = ? LIMIT 1",
    ).bind(paymentMatch[1]).first();
    if (!charge) return json({ error: "Fee charge not found." }, 404);
    const result = await env.DB.prepare(
      "SELECT id AS paymentId, provider, amount_paise AS amountPaise, status, receipt_number AS receiptNumber, " +
      "verified_at AS verifiedAt, created_at AS createdAt FROM fee_payments WHERE charge_id = ? " +
      "ORDER BY created_at DESC, id DESC LIMIT 100",
    ).bind(paymentMatch[1]).all();
    return json({ charge, payments: (result.results || []).map((row) => ({
      ...row, amountPaise: Number(row.amountPaise),
    })) });
  }

  if (request.method === "POST" && paymentMatch) {
    let body;
    try { body = await readJson(request); } catch { return json({ error: "Invalid request." }, 400); }
    const amountPaise = Number(body.amountPaise);
    if (!Number.isSafeInteger(amountPaise) || amountPaise < 100 || amountPaise > 1000000000) {
      return json({ error: "Enter a valid payment amount of at least ₹1." }, 400);
    }
    const chargeId = paymentMatch[1];
    const charge = await env.DB.prepare("SELECT id, status FROM fee_charges WHERE id = ?").bind(chargeId).first();
    if (!charge) return json({ error: "Fee charge not found." }, 404);
    if (charge.status === "waived") return json({ error: "A waived fee cannot receive a payment." }, 409);
    const paymentId = crypto.randomUUID();
    const receiptNumber = "KPRV-" + new Date().getFullYear() + "-" + crypto.randomUUID().slice(0, 8).toUpperCase();
    const verifiedAt = new Date().toISOString();
    const paymentBatch = await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO fee_payments (id, charge_id, provider, amount_paise, status, receipt_number, initiated_by, verified_at) " +
        "SELECT ?, c.id, 'manual', ?, 'success', ?, ?, ? FROM fee_charges c WHERE c.id = ? AND c.status <> 'waived' " +
        "AND ? <= c.amount_paise - COALESCE((SELECT SUM(p.amount_paise) FROM fee_payments p WHERE p.charge_id = c.id AND p.status = 'success'), 0)",
      ).bind(paymentId, amountPaise, receiptNumber, auth.session.user_id, verifiedAt, chargeId, amountPaise),
      env.DB.prepare(
        "INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, details_json) " +
        "SELECT ?, ?, 'fee.payment.manual', 'fee_payment', ?, ? WHERE EXISTS (SELECT 1 FROM fee_payments WHERE id = ?)",
      ).bind(crypto.randomUUID(), auth.session.user_id, paymentId,
        JSON.stringify({ chargeId, amountPaise, receiptNumber }), paymentId),
    ]);
    if (Number(paymentBatch[0]?.meta?.changes || 0) !== 1) return json({ error: "Payment exceeds the outstanding balance or this fee has changed. Refresh the fee register." }, 409);
    return json({ success: true, paymentId, receiptNumber, amountPaise, verifiedAt }, 201);
  }

  if (request.method === "GET") {
    const url = new URL(request.url);
    const classSectionId = (url.searchParams.get("classSectionId") || "").trim().slice(0, 80);
    const academicYear = (url.searchParams.get("academicYear") || "").trim().slice(0, 9);
    const status = (url.searchParams.get("status") || "all").trim().toLowerCase();
    const search = (url.searchParams.get("q") || "").trim().slice(0, 80);
    if (!["all", "pending", "part_paid", "paid", "waived"].includes(status)) return json({ error: "Invalid fee status filter." }, 400);
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") || 50), 1), 100);
    const offset = Math.max(Number(url.searchParams.get("offset") || 0), 0);
    const sql = "SELECT c.id, c.title, c.academic_year AS academicYear, c.period_label AS periodLabel, " +
      "c.amount_paise AS amountPaise, c.due_date AS dueDate, c.notes, c.created_at AS createdAt, " +
      "s.id AS studentId, s.full_name AS studentName, s.admission_number AS admissionNumber, " +
      "cs.class_name AS className, cs.section_name AS sectionName, ft.code AS feeType, ft.label AS feeTypeLabel, " +
      "COALESCE(SUM(CASE WHEN p.status = 'success' THEN p.amount_paise ELSE 0 END), 0) AS paidPaise, " +
      "CASE WHEN c.status = 'waived' THEN 'waived' " +
      "WHEN COALESCE(SUM(CASE WHEN p.status = 'success' THEN p.amount_paise ELSE 0 END), 0) >= c.amount_paise THEN 'paid' " +
      "WHEN COALESCE(SUM(CASE WHEN p.status = 'success' THEN p.amount_paise ELSE 0 END), 0) > 0 THEN 'part_paid' ELSE 'pending' END AS status " +
      "FROM fee_charges c JOIN students s ON s.id = c.student_id " +
      "LEFT JOIN class_sections cs ON cs.id = s.class_section_id JOIN fee_types ft ON ft.id = c.fee_type_id " +
      "LEFT JOIN fee_payments p ON p.charge_id = c.id " +
      "WHERE (? = '' OR s.class_section_id = ?) AND (? = '' OR c.academic_year = ?) " +
      "AND (? = '' OR s.full_name LIKE '%' || ? || '%' OR s.admission_number LIKE '%' || ? || '%') " +
      "GROUP BY c.id HAVING (? = 'all' OR CASE WHEN c.status = 'waived' THEN 'waived' " +
      "WHEN COALESCE(SUM(CASE WHEN p.status = 'success' THEN p.amount_paise ELSE 0 END), 0) >= c.amount_paise THEN 'paid' " +
      "WHEN COALESCE(SUM(CASE WHEN p.status = 'success' THEN p.amount_paise ELSE 0 END), 0) > 0 THEN 'part_paid' ELSE 'pending' END = ?) " +
      "ORDER BY c.created_at DESC, s.full_name COLLATE NOCASE LIMIT ? OFFSET ?";
    const result = await env.DB.prepare(sql).bind(classSectionId, classSectionId, academicYear, academicYear,
      search, search, search, status, status, limit + 1, offset).all();
    const rows = result.results || [];
    return json({ feeCharges: rows.slice(0, limit).map((row) => ({
      ...row, amountPaise: Number(row.amountPaise), paidPaise: Number(row.paidPaise),
      balancePaise: Math.max(0, Number(row.amountPaise) - Number(row.paidPaise)),
    })), limit, offset, hasMore: rows.length > limit });
  }
  if (request.method === "POST") {
    let body;
    try { body = await readJson(request); } catch { return json({ error: "Invalid request." }, 400); }
    const feeType = typeof body.feeType === "string" ? body.feeType.trim() : "";
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const academicYear = typeof body.academicYear === "string" ? body.academicYear.trim() : "";
    const periodLabel = typeof body.periodLabel === "string" ? body.periodLabel.trim() : null;
    const amountPaise = Number(body.amountPaise);
    const dueDate = typeof body.dueDate === "string" && body.dueDate ? body.dueDate : null;
    const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 500) : null;
    if (!["monthly", "registration", "trip", "manual_extra"].includes(feeType)) return json({ error: "Choose a valid fee type." }, 400);
    if (!title || title.length > 120 || !/^\d{4}-\d{4}$/.test(academicYear) ||
        !Number.isSafeInteger(amountPaise) || amountPaise < 100 || amountPaise > 1000000000 ||
        (periodLabel && periodLabel.length > 40) ||
        (dueDate && (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || Number.isNaN(Date.parse(dueDate)) ||
          new Date(dueDate).toISOString().slice(0, 10) !== dueDate))) {
      return json({ error: "Enter a title, academic year, amount of at least ₹1, and a valid optional due date." }, 400);
    }
    let studentIds = [];
    if (Array.isArray(body.studentIds)) {
      if (!body.studentIds.length || body.studentIds.length > 500 ||
          body.studentIds.some((id) => typeof id !== "string" || !/^[A-Za-z0-9-]{36}$/.test(id))) {
        return json({ error: "Choose between 1 and 500 valid student records." }, 400);
      }
      studentIds = [...new Set(body.studentIds)];
      if (studentIds.length !== body.studentIds.length) return json({ error: "The student selection contains duplicates." }, 400);
    } else if (typeof body.studentId === "string") {
      studentIds = [body.studentId];
    } else if (typeof body.classSectionId === "string") {
      const classSectionId = body.classSectionId.trim();
      if (!/^[A-Za-z0-9-]{36}$/.test(classSectionId)) return json({ error: "Choose a valid class/section." }, 400);
      const activeStudents = await env.DB.prepare(
        "SELECT id FROM students WHERE class_section_id = ? AND is_active = 1 ORDER BY full_name COLLATE NOCASE LIMIT 501",
      ).bind(classSectionId).all();
      studentIds = (activeStudents.results || []).map((row) => row.id);
      if (!studentIds.length) return json({ error: "No active students were found in this class/section." }, 400);
      if (studentIds.length > 500) return json({ error: "This class has more than 500 active students. Use smaller selections." }, 413);
    }
    if (!studentIds.length || studentIds.some((id) => !/^[A-Za-z0-9-]{36}$/.test(id))) return json({ error: "Choose a student or an active class/section." }, 400);
    const placeholders = studentIds.map(() => "?").join(",");
    const activeResult = await env.DB.prepare(
      "SELECT id FROM students WHERE is_active = 1 AND id IN (" + placeholders + ")",
    ).bind(...studentIds).all();
    if ((activeResult.results || []).length !== studentIds.length) return json({ error: "One or more selected students are unavailable or archived." }, 409);
    const typeRow = await env.DB.prepare("SELECT id, label FROM fee_types WHERE code = ? AND is_active = 1").bind(feeType).first();
    if (!typeRow) return json({ error: "This fee type is not available." }, 400);
    for (const studentId of studentIds) {
      const duplicate = await env.DB.prepare(
        "SELECT id FROM fee_charges WHERE student_id = ? AND fee_type_id = ? AND title = ? AND academic_year = ? " +
        "AND ((period_label IS NULL AND ? IS NULL) OR period_label = ?) AND status <> 'waived' LIMIT 1",
      ).bind(studentId, typeRow.id, title, academicYear, periodLabel || null, periodLabel || null).first();
      if (duplicate) return json({ error: "A matching fee charge already exists for one or more selected students. Change the period or title to avoid duplicate billing." }, 409);
    }
    const chargeIds = studentIds.map(() => crypto.randomUUID());
    const statements = [];
    for (let index = 0; index < studentIds.length; index += 1) {
      statements.push(env.DB.prepare(
        "INSERT INTO fee_charges (id, student_id, fee_type_id, title, academic_year, period_label, amount_paise, due_date, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).bind(chargeIds[index], studentIds[index], typeRow.id, title, academicYear,
        periodLabel || null, amountPaise, dueDate, notes, auth.session.user_id));
    }
    statements.push(env.DB.prepare(
      "INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, details_json) VALUES (?, ?, 'fee.charge.create', 'fee_charge_batch', ?, ?)",
    ).bind(crypto.randomUUID(), auth.session.user_id, chargeIds[0],
      JSON.stringify({ feeType, title, academicYear, periodLabel: periodLabel || null, amountPaise, studentCount: studentIds.length })));
    try { await env.DB.batch(statements); } catch { return json({ error: "Fee charges could not be created. Please refresh and try again." }, 409); }
    return json({ success: true, createdCount: chargeIds.length, chargeIds }, 201);
  }
  return json({ error: "Method not allowed." }, 405, { allow: "GET, POST" });
}

async function handleAdminStudents(request, env) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  if (request.method === "GET") {
    const url = new URL(request.url);
    const search = (url.searchParams.get("q") || "").trim().slice(0, 80);
    const classSectionId = (url.searchParams.get("classSectionId") || "").trim().slice(0, 80);
    const status = (url.searchParams.get("status") || "all").trim().toLowerCase();
    if (!["all", "active", "archived"].includes(status)) return json({ error: "Invalid student status filter." }, 400);
    const activeOnly = status === "active" ? 1 : status === "archived" ? 0 : null;
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") || 50), 1), 100);
    const offset = Math.max(Number(url.searchParams.get("offset") || 0), 0);
    const rows = await env.DB.prepare(
      `SELECT s.id, s.admission_number AS admissionNumber, s.full_name AS fullName,
              s.admission_date AS admissionDate, s.is_active AS isActive,
              cs.class_name AS className, cs.section_name AS sectionName,
              cs.academic_year AS academicYear, s.class_section_id AS classSectionId
       FROM students s LEFT JOIN class_sections cs ON cs.id = s.class_section_id
       WHERE (? = '' OR s.full_name LIKE '%' || ? || '%' OR s.admission_number LIKE '%' || ? || '%')
         AND (? = '' OR s.class_section_id = ?)
         AND (? IS NULL OR s.is_active = ?)
       ORDER BY s.full_name COLLATE NOCASE LIMIT ? OFFSET ?`,
    ).bind(search, search, search, classSectionId, classSectionId, activeOnly, activeOnly, limit + 1, offset).all();
    const results = rows.results || [];
    const hasMore = results.length > limit;
    return json({ students: results.slice(0, limit), limit, offset, hasMore });
  }

  if (request.method === "POST") {
    let body;
    try { body = await readJson(request); } catch { return json({ error: "Invalid request." }, 400); }
    const admissionNumber = typeof body.admissionNumber === "string" ? body.admissionNumber.trim() : "";
    const fullName = typeof body.fullName === "string" ? body.fullName.trim() : "";
    const classSectionId = typeof body.classSectionId === "string" ? body.classSectionId.trim() : "";
    const admissionDate = typeof body.admissionDate === "string" && body.admissionDate ? body.admissionDate : null;
    if (!admissionNumber || admissionNumber.length > 40 || !fullName || fullName.length > 120 || !classSectionId) {
      return json({ error: "Admission number, student name and class/section are required." }, 400);
    }
    if (admissionDate && !/^\d{4}-\d{2}-\d{2}$/.test(admissionDate)) {
      return json({ error: "Admission date must use YYYY-MM-DD." }, 400);
    }
    const section = await env.DB.prepare(
      "SELECT id FROM class_sections WHERE id = ? AND is_active = 1",
    ).bind(classSectionId).first();
    if (!section) return json({ error: "Selected class/section is not available." }, 400);
    const duplicate = await env.DB.prepare(
      "SELECT id FROM students WHERE admission_number = ? COLLATE NOCASE",
    ).bind(admissionNumber).first();
    if (duplicate) return json({ error: "Admission number already exists." }, 409);

    const id = crypto.randomUUID();
    try {
      await env.DB.batch([
        env.DB.prepare(
          "INSERT INTO students (id, admission_number, full_name, class_section_id, admission_date) VALUES (?, ?, ?, ?, ?)",
        ).bind(id, admissionNumber, fullName, classSectionId, admissionDate),
        env.DB.prepare(
          "INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, details_json) VALUES (?, ?, 'student.create', 'student', ?, ?)",
        ).bind(crypto.randomUUID(), auth.session.user_id, id, JSON.stringify({ admissionNumber, classSectionId })),
      ]);
    } catch {
      return json({ error: "Student could not be created. Check for duplicate admission details." }, 409);
    }
    return json({ success: true, student: { id, admissionNumber, fullName, classSectionId, admissionDate } }, 201);
  }

  if (request.method === "PATCH") {
    const match = new URL(request.url).pathname.match(/^\/api\/admin\/students\/([A-Za-z0-9-]{36})$/);
    if (!match) return json({ error: "Student not found." }, 404);
    let body;
    try { body = await readJson(request); } catch { return json({ error: "Invalid request." }, 400); }
    const studentId = match[1];
    const existing = await env.DB.prepare(
      "SELECT id, user_id, full_name, class_section_id, admission_date, is_active FROM students WHERE id = ?",
    ).bind(studentId).first();
    if (!existing) return json({ error: "Student not found." }, 404);

    const fullName = body.fullName === undefined ? existing.full_name :
      (typeof body.fullName === "string" ? body.fullName.trim() : "");
    const classSectionId = body.classSectionId === undefined ? existing.class_section_id :
      (typeof body.classSectionId === "string" ? body.classSectionId.trim() : "");
    const admissionDate = body.admissionDate === undefined ? existing.admission_date :
      (typeof body.admissionDate === "string" && body.admissionDate ? body.admissionDate : null);
    const isActive = body.isActive === undefined ? existing.is_active :
      (body.isActive === true ? 1 : body.isActive === false ? 0 : -1);
    if (!fullName || fullName.length > 120 || !classSectionId || isActive < 0 ||
        (admissionDate && !/^\d{4}-\d{2}-\d{2}$/.test(admissionDate))) {
      return json({ error: "Invalid student details." }, 400);
    }
    const section = await env.DB.prepare(
      "SELECT id FROM class_sections WHERE id = ? AND is_active = 1",
    ).bind(classSectionId).first();
    if (!section) return json({ error: "Selected class/section is not available." }, 400);

    const statements = [
      env.DB.prepare(
        "UPDATE students SET full_name = ?, class_section_id = ?, admission_date = ?, is_active = ?, updated_at = ? WHERE id = ?",
      ).bind(fullName, classSectionId, admissionDate, isActive, new Date().toISOString(), studentId),
      env.DB.prepare(
        "INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, details_json) VALUES (?, ?, 'student.update', 'student', ?, ?)",
      ).bind(crypto.randomUUID(), auth.session.user_id, studentId, JSON.stringify({ fullName, classSectionId, isActive })),
    ];
    if (isActive === 0 && existing.user_id) {
      // Archiving a student disables the linked login and permanently revokes existing sessions.
      statements.push(env.DB.prepare(
        "UPDATE users SET is_active = 0, updated_at = ? WHERE id = ? AND role = 'student'",
      ).bind(new Date().toISOString(), existing.user_id));
      statements.push(env.DB.prepare(
        "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
      ).bind(new Date().toISOString(), existing.user_id));
    }
    await env.DB.batch(statements);
    return json({ success: true, student: { id: studentId, fullName, classSectionId, admissionDate, isActive: Boolean(isActive) } });
  }

  return json({ error: "Method not allowed." }, 405, { allow: "GET, POST, PATCH" });
}

async function handleAdminClassSections(request, env) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  if (request.method === "GET") {
    const rows = await env.DB.prepare(
      "SELECT id, class_name AS className, section_name AS sectionName, academic_year AS academicYear FROM class_sections WHERE is_active = 1 ORDER BY class_name, section_name",
    ).all();
    return json({ classSections: rows.results || [] });
  }

  if (request.method === "POST") {
    let body;
    try { body = await readJson(request); } catch { return json({ error: "Invalid request." }, 400); }
    const className = typeof body.className === "string" ? body.className.trim() : "";
    const sectionName = typeof body.sectionName === "string" ? body.sectionName.trim() : "";
    const academicYear = typeof body.academicYear === "string" ? body.academicYear.trim() : "";
    if (!className || className.length > 40 || !sectionName || sectionName.length > 20 ||
        !/^\d{4}-\d{4}$/.test(academicYear)) {
      return json({ error: "Class, section and academic year (YYYY-YYYY) are required." }, 400);
    }
    const id = crypto.randomUUID();
    try {
      await env.DB.batch([
        env.DB.prepare(
          "INSERT INTO class_sections (id, class_name, section_name, academic_year) VALUES (?, ?, ?, ?)",
        ).bind(id, className, sectionName, academicYear),
        env.DB.prepare(
          "INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, details_json) VALUES (?, ?, 'class_section.create', 'class_section', ?, ?)",
        ).bind(crypto.randomUUID(), auth.session.user_id, id, JSON.stringify({ className, sectionName, academicYear })),
      ]);
    } catch {
      return json({ error: "This class/section already exists for the academic year." }, 409);
    }
    return json({ success: true, classSection: { id, className, sectionName, academicYear } }, 201);
  }

  if (request.method === "PATCH") {
    const match = new URL(request.url).pathname.match(/^\/api\/admin\/class-sections\/([A-Za-z0-9-]{36})$/);
    if (!match) return json({ error: "Class/section not found." }, 404);
    const id = match[1];
    const existing = await env.DB.prepare(
      "SELECT id, class_name, section_name, academic_year, is_active FROM class_sections WHERE id = ?",
    ).bind(id).first();
    if (!existing) return json({ error: "Class/section not found." }, 404);

    let body;
    try { body = await readJson(request); } catch { return json({ error: "Invalid request." }, 400); }
    const isActive = body.isActive === undefined ? existing.is_active :
      (body.isActive === true ? 1 : body.isActive === false ? 0 : -1);
    const className = body.className === undefined ? existing.class_name :
      (typeof body.className === "string" ? body.className.trim() : "");
    const sectionName = body.sectionName === undefined ? existing.section_name :
      (typeof body.sectionName === "string" ? body.sectionName.trim() : "");
    const academicYear = body.academicYear === undefined ? existing.academic_year :
      (typeof body.academicYear === "string" ? body.academicYear.trim() : "");
    if (!className || className.length > 40 || !sectionName || sectionName.length > 20 ||
        !/^\d{4}-\d{4}$/.test(academicYear) || isActive < 0) {
      return json({ error: "Enter a valid class, section and academic year." }, 400);
    }
    if (isActive === 0 && Number(existing.is_active) === 1) {
      const linked = await env.DB.prepare(
        "SELECT COUNT(*) AS total FROM students WHERE class_section_id = ? AND is_active = 1",
      ).bind(id).first();
      if (Number(linked?.total || 0) > 0) {
        return json({ error: "Move active students to another class/section before archiving this one." }, 409);
      }
    }
    try {
      await env.DB.batch([
        env.DB.prepare(
          "UPDATE class_sections SET class_name = ?, section_name = ?, academic_year = ?, is_active = ? WHERE id = ?",
        ).bind(className, sectionName, academicYear, isActive, id),
        env.DB.prepare(
          "INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, details_json) VALUES (?, ?, 'class_section.update', 'class_section', ?, ?)",
        ).bind(crypto.randomUUID(), auth.session.user_id, id, JSON.stringify({ className, sectionName, academicYear, isActive })),
      ]);
    } catch {
      return json({ error: "This class/section already exists for the academic year." }, 409);
    }
    return json({ success: true, classSection: { id, className, sectionName, academicYear, isActive: Boolean(isActive) } });
  }

  return json({ error: "Method not allowed." }, 405, { allow: "GET, POST, PATCH" });
}


async function handleAdminStudentImportPreview(request, env) {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, { allow: "POST" });
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const contentType = request.headers.get("Content-Type") || "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    return json({ error: "Upload an .xlsx file using the file form." }, 400);
  }

  let form;
  try { form = await request.formData(); } catch { return json({ error: "The upload form could not be read." }, 400); }
  const file = form.get("file");
  if (!file || typeof file.arrayBuffer !== "function" || typeof file.name !== "string") {
    return json({ error: "Choose an Excel .xlsx file first." }, 400);
  }
  const fileName = file.name.trim().slice(0, 120);
  if (!/\.xlsx$/i.test(fileName)) return json({ error: "Only .xlsx Excel files are supported." }, 415);
  if (!Number.isFinite(file.size) || file.size < 22 || file.size > 2 * 1024 * 1024) {
    return json({ error: "The Excel file must be smaller than 2 MB." }, 413);
  }

  let bytes;
  let parsed;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
    parsed = parseStudentXlsx(bytes);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "The Excel file could not be read." }, 400);
  }
  if (parsed.length < 2) return json({ error: "The worksheet needs a header row and at least one student row." }, 400);

  const normalizeHeader = (value) => String(value || "").trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  const headers = parsed[0].cells.map(normalizeHeader);
  const findColumn = (...names) => headers.findIndex((header) => names.includes(header));
  const columns = {
    admissionNumber: findColumn("admission no", "admission number", "admission"),
    fullName: findColumn("full name", "student name", "name"),
    className: findColumn("class", "class name"),
    sectionName: findColumn("section", "section name"),
    admissionDate: findColumn("admission date", "date of admission"),
  };
  if (Object.entries(columns).some(([key, index]) => key !== "admissionDate" && index < 0)) {
    return json({ error: "Required columns: Admission No, Full Name, Class and Section. Admission Date is optional." }, 400);
  }

  const sectionResult = await env.DB.prepare(
    "SELECT id, class_name, section_name FROM class_sections WHERE is_active = 1",
  ).all();
  const sectionMap = new Map((sectionResult.results || []).map((section) => [
    `${String(section.class_name).trim().toLowerCase()}| ${String(section.section_name).trim().toLowerCase()}`.replace("| ", "|"),
    section,
  ]));
  const seen = new Set();
  const previewRows = [];

  for (const row of parsed.slice(1)) {
    const cell = (index) => index < 0 ? "" : String(row.cells[index] ?? "").trim();
    const admissionNumber = cell(columns.admissionNumber);
    const fullName = cell(columns.fullName);
    const className = cell(columns.className);
    const sectionName = cell(columns.sectionName);
    const admissionDateRaw = cell(columns.admissionDate);
    const errors = [];
    if (!admissionNumber || admissionNumber.length > 40) errors.push("Admission number is required (maximum 40 characters).");
    if (!fullName || fullName.length > 120) errors.push("Student name is required (maximum 120 characters).");
    if (!className || !sectionName) errors.push("Class and section are required.");
    const sectionKey = `${className.toLowerCase()}|${sectionName.toLowerCase()}`;
    const classSection = sectionMap.get(sectionKey);
    if (className && sectionName && !classSection) errors.push("Class/section does not exist or is inactive.");
    const duplicateKey = admissionNumber.toLowerCase();
    if (admissionNumber && seen.has(duplicateKey)) errors.push("Admission number is duplicated within this file.");
    if (admissionNumber) seen.add(duplicateKey);
    if (admissionNumber) {
      const existing = await env.DB.prepare(
        "SELECT id FROM students WHERE admission_number = ? COLLATE NOCASE",
      ).bind(admissionNumber).first();
      if (existing) errors.push("Admission number already exists in the student register.");
    }
    let admissionDate = null;
    if (admissionDateRaw) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(admissionDateRaw) ||
          Number.isNaN(Date.parse(admissionDateRaw)) ||
          new Date(admissionDateRaw).toISOString().slice(0, 10) !== admissionDateRaw) {
        errors.push("Admission date must use a valid YYYY-MM-DD date.");
      } else {
        admissionDate = admissionDateRaw;
      }
    }
    const data = { admissionNumber, fullName, className, sectionName, classSectionId: classSection?.id || null, admissionDate };
    const status = errors.length ? "invalid" : "valid";
    previewRows.push({ rowNumber: row.rowNumber, ...data, errors, status });
  }

  if (!previewRows.length) return json({ error: "No student data rows were found below the header." }, 400);
  const validCount = previewRows.filter((row) => row.status === "valid").length;
  const invalidCount = previewRows.length - validCount;
  const batchId = crypto.randomUUID();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const fileHash = toBase64Url(new Uint8Array(digest));
  const batchStatus = invalidCount === 0 ? "validated" : "uploaded";
  const summary = { totalRows: previewRows.length, validRows: validCount, invalidRows: invalidCount };
  try {
    const batchStatement = env.DB.prepare(
      "INSERT INTO import_batches (id, original_file_name, file_sha256, status, summary_json, created_by) VALUES (?, ?, ?, ?, ?, ?)",
    ).bind(batchId, fileName, fileHash, batchStatus, JSON.stringify(summary), auth.session.user_id);
    const rowStatements = previewRows.map((row) => env.DB.prepare(
      "INSERT INTO import_rows (id, batch_id, row_number, row_data_json, validation_errors_json, status) VALUES (?, ?, ?, ?, ?, ?)",
    ).bind(crypto.randomUUID(), batchId, row.rowNumber,
      JSON.stringify({ admissionNumber: row.admissionNumber, fullName: row.fullName, className: row.className,
        sectionName: row.sectionName, classSectionId: row.classSectionId, admissionDate: row.admissionDate }),
      JSON.stringify(row.errors), row.status));
    await env.DB.batch([batchStatement, ...rowStatements,
      env.DB.prepare(
        "INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, details_json) VALUES (?, ?, 'student_import.preview', 'import_batch', ?, ?)",
      ).bind(crypto.randomUUID(), auth.session.user_id, batchId, JSON.stringify(summary)),
    ]);
  } catch {
    return json({ error: "The import preview could not be saved. Please try the file again." }, 500);
  }
  return json({ success: true, batchId, fileName, summary, rows: previewRows });
}



async function handleAdminStudentImportHistory(request, env) {
  if (request.method !== "GET") return json({ error: "Method not allowed." }, 405, { allow: "GET" });
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;
  const url = new URL(request.url);
  const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit")) || 20));
  const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);
  const result = await env.DB.prepare(
    "SELECT b.id, b.original_file_name AS fileName, b.status, b.summary_json AS summaryJson, " +
    "b.created_at AS createdAt, b.completed_at AS completedAt, " +
    "(SELECT COUNT(*) FROM import_rows r WHERE r.batch_id = b.id) AS totalRows, " +
    "(SELECT COUNT(*) FROM import_rows r WHERE r.batch_id = b.id AND r.status = 'valid') AS validRows, " +
    "(SELECT COUNT(*) FROM import_rows r WHERE r.batch_id = b.id AND r.status = 'invalid') AS invalidRows, " +
    "(SELECT COUNT(*) FROM import_rows r WHERE r.batch_id = b.id AND r.status = 'imported') AS importedRows " +
    "FROM import_batches b WHERE b.created_by = ? ORDER BY b.created_at DESC LIMIT ? OFFSET ?",
  ).bind(auth.session.user_id, limit + 1, offset).all();
  const rows = result.results || [];
  const hasMore = rows.length > limit;
  const batches = rows.slice(0, limit).map((batch) => {
    let summary = {};
    try { summary = JSON.parse(batch.summaryJson || "{}"); } catch {}
    return {
      id: batch.id, fileName: batch.fileName, status: batch.status,
      createdAt: batch.createdAt, completedAt: batch.completedAt,
      totalRows: Number(batch.totalRows || 0),
      validRows: Number(batch.validRows || 0),
      invalidRows: Number(batch.invalidRows || 0),
      importedRows: Number(batch.importedRows || 0),
      summary,
    };
  });
  return json({ batches, limit, offset, hasMore });
}

function csvCell(value) {
  const safe = String(value == null ? "" : value).replace(/^([=+@-])/, "'$1");
  return '"' + safe.replace(/"/g, '""') + '"';
}

async function handleAdminStudentImportErrorReport(request, env, batchId) {
  if (request.method !== "GET") return json({ error: "Method not allowed." }, 405, { allow: "GET" });
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;
  const batch = await env.DB.prepare(
    "SELECT original_file_name FROM import_batches WHERE id = ? AND created_by = ?",
  ).bind(batchId, auth.session.user_id).first();
  if (!batch) return json({ error: "Import record not found." }, 404);
  const result = await env.DB.prepare(
    "SELECT row_number, row_data_json, validation_errors_json FROM import_rows " +
    "WHERE batch_id = ? AND status = 'invalid' ORDER BY row_number",
  ).bind(batchId).all();
  const lines = [["Excel row", "Admission number", "Full name", "Class", "Section", "Admission date", "Errors"]];
  for (const row of result.results || []) {
    let data = {}, errors = [];
    try { data = JSON.parse(row.row_data_json || "{}"); } catch {}
    try { errors = JSON.parse(row.validation_errors_json || "[]"); } catch {}
    lines.push([row.row_number, data.admissionNumber, data.fullName, data.className,
      data.sectionName, data.admissionDate, Array.isArray(errors) ? errors.join("; ") : ""]);
  }
  const csv = "\uFEFF" + lines.map((line) => line.map(csvCell).join(",")).join("\r\n");
  const safeName = String(batch.original_file_name || "import").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80);
  return new Response(csv, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="' + safeName.replace(/\.xlsx$/i, "") + '-errors.csv"',
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
      "referrer-policy": "same-origin",
    },
  });
}

async function handleAdminStudentImportCommit(request, env) {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, { allow: "POST" });
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  let body;
  try { body = await readJson(request); } catch { return json({ error: "Invalid request." }, 400); }
  const batchId = typeof body.batchId === "string" ? body.batchId.trim() : "";
  if (!/^[A-Za-z0-9-]{36}$/.test(batchId)) return json({ error: "A valid import batch ID is required." }, 400);

  const batch = await env.DB.prepare(
    "SELECT id, status, summary_json, created_at AS createdAt FROM import_batches WHERE id = ? AND created_by = ?",
  ).bind(batchId, auth.session.user_id).first();
  if (!batch) return json({ error: "Import preview not found." }, 404);
  const createdAt = Date.parse(batch.createdAt || "");
  const maxPreviewAgeMs = 24 * 60 * 60 * 1000;
  const now = Date.now();
  const futureClockSkewMs = 5 * 60 * 1000;
  if (!Number.isFinite(createdAt) || createdAt > now + futureClockSkewMs || now - createdAt > maxPreviewAgeMs) {
    return json({ error: "This import preview has expired. Upload the Excel file again to create a fresh preview." }, 409);
  }
  if (batch.status !== "validated") {
    return json({ error: "This preview is not ready to import. Fix invalid rows and upload a fresh file." }, 409);
  }

  let summary;
  try { summary = JSON.parse(batch.summary_json || "{}"); } catch { return json({ error: "Import preview data is invalid." }, 409); }
  const rowsResult = await env.DB.prepare(
    "SELECT id, row_number, row_data_json, status FROM import_rows WHERE batch_id = ? ORDER BY row_number",
  ).bind(batchId).all();
  const rows = rowsResult.results || [];
  if (!rows.length || rows.length > 500 || rows.length !== Number(summary.totalRows) ||
      rows.some((row) => row.status !== "valid")) {
    return json({ error: "The preview is incomplete or contains invalid rows. Upload the file again." }, 409);
  }

  const seen = new Set();
  const prepared = [];
  for (const row of rows) {
    let data;
    try { data = JSON.parse(row.row_data_json); } catch { return json({ error: "A preview row is corrupted. Upload the file again." }, 409); }
    const admissionNumber = typeof data.admissionNumber === "string" ? data.admissionNumber.trim() : "";
    const fullName = typeof data.fullName === "string" ? data.fullName.trim() : "";
    const classSectionId = typeof data.classSectionId === "string" ? data.classSectionId : "";
    const admissionDate = data.admissionDate || null;
    if (!admissionNumber || admissionNumber.length > 40 || !fullName || fullName.length > 120 ||
        !classSectionId || (admissionDate && (!/^\d{4}-\d{2}-\d{2}$/.test(admissionDate) ||
          Number.isNaN(Date.parse(admissionDate)) ||
          new Date(admissionDate).toISOString().slice(0, 10) !== admissionDate))) {
      return json({ error: `Preview row ${row.row_number} is no longer valid. Upload the file again.` }, 409);
    }
    const key = admissionNumber.toLowerCase();
    if (seen.has(key)) return json({ error: "The preview contains duplicate admission numbers. Upload the file again." }, 409);
    seen.add(key);

    const section = await env.DB.prepare(
      "SELECT id, class_name, section_name FROM class_sections WHERE id = ? AND is_active = 1",
    ).bind(classSectionId).first();
    if (!section || String(section.class_name).trim().toLowerCase() !== String(data.className || "").trim().toLowerCase() ||
        String(section.section_name).trim().toLowerCase() !== String(data.sectionName || "").trim().toLowerCase()) {
      return json({ error: `Class/section for preview row ${row.row_number} changed or is inactive. Upload the file again.` }, 409);
    }
    const duplicate = await env.DB.prepare(
      "SELECT id FROM students WHERE admission_number = ? COLLATE NOCASE",
    ).bind(admissionNumber).first();
    if (duplicate) return json({ error: `Admission number in row ${row.row_number} now exists. Upload a fresh preview.` }, 409);

    prepared.push({
      id: crypto.randomUUID(),
      admissionNumber,
      fullName,
      classSectionId,
      admissionDate,
    });
  }

  const createStudentAccounts = body.createStudentAccounts === true;
  if (createStudentAccounts && prepared.length > 20) {
    return json({ error: "For security and reliable password hashing, create Student login accounts in batches of up to 20 students. Import the student records first, then create accounts in smaller groups." }, 400);
  }
  const createdAccounts = [];
  if (createStudentAccounts) {
    const reservedUsernames = new Set();
    for (const student of prepared) {
      const slug = student.admissionNumber.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20) || "student";
      let username = "";
      for (let attempt = 0; attempt < 12; attempt++) {
        const candidate = "stu-" + slug + "-" + randomToken(5).slice(0, 6);
        if (reservedUsernames.has(candidate)) continue;
        const existing = await env.DB.prepare("SELECT id FROM users WHERE username = ? COLLATE NOCASE").bind(candidate).first();
        if (!existing) { username = candidate; reservedUsernames.add(candidate); break; }
      }
      if (!username) return json({ error: "A unique Student User ID could not be generated. Please retry this import." }, 409);
      const temporaryPassword = randomToken(18);
      createdAccounts.push({
        studentId: student.id,
        admissionNumber: student.admissionNumber,
        fullName: student.fullName,
        userId: crypto.randomUUID(),
        username,
        temporaryPassword,
        passwordHash: await hashPassword(temporaryPassword),
      });
    }
  }
  const accountsByStudent = new Map(createdAccounts.map((account) => [account.studentId, account]));
  const statements = [
    env.DB.prepare(
      "UPDATE import_batches SET status = 'importing' WHERE id = ? AND created_by = ? AND status = 'validated'",
    ).bind(batchId, auth.session.user_id),
    ...createdAccounts.map((account) => env.DB.prepare(
      "INSERT INTO users (id, username, password_hash, role, is_active, must_change_password) " +
      "SELECT ?, ?, ?, 'student', 1, 1 WHERE EXISTS (SELECT 1 FROM import_batches WHERE id = ? AND status = 'importing')",
    ).bind(account.userId, account.username, account.passwordHash, batchId)),
    ...prepared.map((student) => {
      const account = accountsByStudent.get(student.id);
      return env.DB.prepare(
        "INSERT INTO students (id, admission_number, full_name, class_section_id, admission_date, user_id) " +
        "SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM import_batches WHERE id = ? AND status = 'importing')",
      ).bind(student.id, student.admissionNumber, student.fullName, student.classSectionId, student.admissionDate,
        account?.userId || null, batchId);
    }),
    env.DB.prepare(
      "UPDATE import_rows SET status = 'imported', student_id = (" +
      "SELECT s.id FROM students s WHERE s.admission_number = json_extract(import_rows.row_data_json, '$.admissionNumber') COLLATE NOCASE" +
      ") WHERE batch_id = ? AND status = 'valid' AND EXISTS (" +
      "SELECT 1 FROM import_batches WHERE id = ? AND status = 'importing')",
    ).bind(batchId, batchId),
    env.DB.prepare(
      "INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, details_json) " +
      "SELECT ?, ?, 'student_import.commit', 'import_batch', ?, ? " +
      "WHERE EXISTS (SELECT 1 FROM import_batches WHERE id = ? AND status = 'importing')",
    ).bind(crypto.randomUUID(), auth.session.user_id, batchId,
      JSON.stringify({ importedCount: prepared.length, studentAccountsCreated: createdAccounts.length }), batchId),
    env.DB.prepare(
      "UPDATE import_batches SET status = 'completed', completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') " +
      "WHERE id = ? AND status = 'importing'",
    ).bind(batchId),
  ];

  try {
    const results = await env.DB.batch(statements);
    if (Number(results?.[0]?.meta?.changes || 0) !== 1) {
      return json({ error: "This import was already completed or is no longer available." }, 409);
    }
  } catch {
    return json({ error: "Import could not be completed. No partial student import was saved; create a fresh preview and try again." }, 409);
  }

  return json({ success: true, batchId, importedCount: prepared.length, studentAccountsCreated: createdAccounts.length, createdAccounts: createdAccounts.map(({ admissionNumber, fullName, username, temporaryPassword }) => ({ admissionNumber, fullName, username, temporaryPassword })), message: "Student records imported successfully." });
}


async function handleAdminAccounts(request, env) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  if (request.method === "GET") {
    const rows = await env.DB.prepare(
      `SELECT u.id, u.username, u.role, u.is_active AS isActive,
              u.must_change_password AS mustChangePassword, u.created_at AS createdAt,
              COALESCE(tp.full_name, gp.full_name, s.full_name) AS fullName,
              tp.id AS teacherProfileId, tp.staff_code AS staffCode,
              gp.phone AS phone, gp.email AS email, s.admission_number AS admissionNumber,
              cs.class_name AS className, cs.section_name AS sectionName
       FROM users u
       LEFT JOIN teacher_profiles tp ON tp.user_id = u.id
       LEFT JOIN guardian_profiles gp ON gp.user_id = u.id
       LEFT JOIN students s ON s.user_id = u.id
       LEFT JOIN class_sections cs ON cs.id = s.class_section_id
       WHERE u.role <> 'admin'
       ORDER BY u.role, fullName COLLATE NOCASE`,
    ).all();
    const accounts = rows.results || [];
    const links = await env.DB.prepare(
      `SELECT sg.guardian_id AS guardianId, sg.student_id AS studentId,
              s.full_name AS studentName, s.admission_number AS admissionNumber,
              cs.class_name AS className, cs.section_name AS sectionName
       FROM student_guardians sg
       JOIN students s ON s.id = sg.student_id AND s.is_active = 1
       LEFT JOIN class_sections cs ON cs.id = s.class_section_id
       ORDER BY s.full_name COLLATE NOCASE`,
    ).all();
    const byGuardian = new Map();
    for (const link of links.results || []) {
      if (!byGuardian.has(link.guardianId)) byGuardian.set(link.guardianId, []);
      byGuardian.get(link.guardianId).push({
        id: link.studentId, fullName: link.studentName,
        admissionNumber: link.admissionNumber, className: link.className,
        sectionName: link.sectionName,
      });
    }
    const guardians = await env.DB.prepare(
      "SELECT id, user_id AS userId FROM guardian_profiles",
    ).all();
    const guardianByUser = new Map((guardians.results || []).map((g) => [g.userId, g.id]));
    for (const account of accounts) {
      account.linkedStudents = account.role === "parent"
        ? (byGuardian.get(guardianByUser.get(account.id)) || []) : [];
    }
    return json({ accounts });
  }

  if (request.method === "PATCH") {
    const match = new URL(request.url).pathname.match(/^\/api\/admin\/accounts\/([A-Za-z0-9-]{36})$/);
    if (!match) return json({ error: "Account not found." }, 404);
    let body;
    try { body = await readJson(request); } catch { return json({ error: "Invalid request." }, 400); }
    const userId = match[1];
    const existing = await env.DB.prepare(
      "SELECT id, role, is_active AS isActive FROM users WHERE id = ? AND role <> 'admin'",
    ).bind(userId).first();
    if (!existing) return json({ error: "Account not found." }, 404);

    const isActive = body.isActive === undefined ? Number(existing.isActive) :
      (body.isActive === true ? 1 : body.isActive === false ? 0 : -1);
    if (isActive < 0) return json({ error: "Account status must be active or inactive." }, 400);
    const fullName = body.fullName === undefined ? null :
      (typeof body.fullName === "string" ? body.fullName.trim() : "");
    if (fullName !== null && (!fullName || fullName.length > 120)) {
      return json({ error: "Enter a valid full name (maximum 120 characters)." }, 400);
    }
    const phone = body.phone === undefined ? null : (typeof body.phone === "string" ? body.phone.trim() : "");
    const email = body.email === undefined ? null : (typeof body.email === "string" ? body.email.trim().toLowerCase() : "");
    if ((phone !== null && phone.length > 20) ||
        (email !== null && email.length > 254) ||
        (email && !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email))) {
      return json({ error: "Enter a valid phone number or email address." }, 400);
    }

    let studentIds = null;
    if (existing.role === "parent" && body.studentIds !== undefined) {
      if (!Array.isArray(body.studentIds) || body.studentIds.some((id) => typeof id !== "string")) {
        return json({ error: "Student links must be a list of student IDs." }, 400);
      }
      studentIds = [...new Set(body.studentIds.map((id) => id.trim()))];
      if (studentIds.length > 20 ||
          studentIds.some((id) => !/^[A-Za-z0-9-]{36}$/.test(id))) {
        return json({ error: "Select up to 20 valid students for this parent." }, 400);
      }
      if (studentIds.length) {
        const placeholders = studentIds.map(() => "?").join(",");
        const linked = await env.DB.prepare(
          `SELECT id FROM students WHERE is_active = 1 AND id IN (${placeholders})`,
        ).bind(...studentIds).all();
        if ((linked.results || []).length !== studentIds.length) {
          return json({ error: "One or more selected students are unavailable." }, 404);
        }
      }
    }

    const requestedUsername = body.username === undefined ? null :
      (typeof body.username === "string" ? body.username.trim() : "");
    if (requestedUsername !== null && !/^[a-zA-Z0-9._-]{3,40}$/.test(requestedUsername)) {
      return json({ error: "User ID must be 3-40 characters using letters, numbers, dot, underscore or hyphen." }, 400);
    }
    const resetPassword = body.resetPassword === true;
    const temporaryPassword = resetPassword ? randomToken(18) : null;
    const statements = [
      env.DB.prepare("UPDATE users SET username = COALESCE(?, username), is_active = ?, updated_at = ? WHERE id = ?")
        .bind(requestedUsername, isActive, new Date().toISOString(), userId),
    ];
    if (existing.role === "teacher") {
      statements.push(env.DB.prepare(
        "UPDATE teacher_profiles SET is_active = ?, full_name = COALESCE(?, full_name) WHERE user_id = ?",
      ).bind(isActive, fullName, userId));
    } else if (existing.role === "student" && fullName !== null) {
      statements.push(env.DB.prepare(
        "UPDATE students SET full_name = ?, updated_at = ? WHERE user_id = ?",
      ).bind(fullName, new Date().toISOString(), userId));
    } else if (existing.role === "parent") {
      statements.push(env.DB.prepare(
        "UPDATE guardian_profiles SET full_name = COALESCE(?, full_name), phone = COALESCE(?, phone), email = COALESCE(?, email), updated_at = ? WHERE user_id = ?",
      ).bind(fullName, phone, email, new Date().toISOString(), userId));
      if (studentIds !== null) {
        const guardian = await env.DB.prepare(
          "SELECT id FROM guardian_profiles WHERE user_id = ?",
        ).bind(userId).first();
        if (!guardian) return json({ error: "Parent profile not found." }, 409);
        statements.push(env.DB.prepare("DELETE FROM student_guardians WHERE guardian_id = ?").bind(guardian.id));
        for (const id of studentIds) {
          statements.push(env.DB.prepare(
            "INSERT INTO student_guardians (student_id, guardian_id, relationship, is_primary) VALUES (?, ?, ?, ?)",
          ).bind(id, guardian.id, typeof body.relationship === "string" ? body.relationship.trim().slice(0, 40) || null : null,
            id === studentIds[0] ? 1 : 0));
        }
      }
    }
    if (resetPassword) {
      statements.push(env.DB.prepare(
        "UPDATE users SET password_hash = ?, must_change_password = 1, updated_at = ? WHERE id = ?",
      ).bind(await hashPassword(temporaryPassword), new Date().toISOString(), userId));
      statements.push(env.DB.prepare(
        "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
      ).bind(new Date().toISOString(), userId));
    }
    if (isActive === 0) {
      // Deactivation must permanently revoke existing sessions so reactivation cannot revive old access.
      statements.push(env.DB.prepare(
        "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
      ).bind(new Date().toISOString(), userId));
    }
    statements.push(env.DB.prepare(
      "INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, details_json) VALUES (?, ?, 'account.update', 'user', ?, ?)",
    ).bind(crypto.randomUUID(), auth.session.user_id, userId,
      JSON.stringify({ role: existing.role, isActive, nameChanged: fullName !== null, usernameChanged: requestedUsername !== null, passwordReset: resetPassword, parentLinksUpdated: studentIds !== null })));
    try {
      await env.DB.batch(statements);
    } catch {
      return json({ error: "Account changes could not be saved. Check the selected student links." }, 409);
    }
    return json({
      success: true,
      account: { id: userId, role: existing.role, username: requestedUsername || undefined, isActive: Boolean(isActive), mustChangePassword: resetPassword || undefined },
      ...(temporaryPassword ? { temporaryPassword } : {}),
      message: temporaryPassword
        ? "Password reset. Share the temporary password securely; the user must change it at next login."
        : "Account updated.",
    });
  }

  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, { allow: "GET, POST, PATCH" });
  let body;
  try { body = await readJson(request); } catch { return json({ error: "Invalid request." }, 400); }

  const role = typeof body.role === "string" ? body.role : "";
  const username = typeof body.username === "string" ? body.username.trim() : "";
  const fullName = typeof body.fullName === "string" ? body.fullName.trim() : "";
  if (!["teacher", "student", "parent"].includes(role)) return json({ error: "Choose Teacher, Student or Parent." }, 400);
  if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username) || !fullName || fullName.length > 120) {
    return json({ error: "Enter a valid username (3-40 characters) and full name." }, 400);
  }

  const studentId = typeof body.studentId === "string" ? body.studentId.trim() : "";
  if (role === "parent" && (!Array.isArray(body.studentIds) ||
      body.studentIds.some((id) => typeof id !== "string"))) {
    return json({ error: "Student links must be a list of student IDs." }, 400);
  }
  const studentIds = Array.isArray(body.studentIds)
    ? [...new Set(body.studentIds.map((id) => id.trim()))]
    : [];
  const staffCode = typeof body.staffCode === "string" ? body.staffCode.trim() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (phone.length > 20 || email.length > 254 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return json({ error: "Enter a valid phone number or email address." }, 400);
  }
  if (role === "teacher" && staffCode.length > 40) return json({ error: "Staff code is too long." }, 400);
  if (role === "student" && !/^[A-Za-z0-9-]{36}$/.test(studentId)) {
    return json({ error: "Select an existing student record to link this account." }, 400);
  }
  if (role === "parent" && (!studentIds.length || studentIds.length > 20 ||
      studentIds.some((id) => !/^[A-Za-z0-9-]{36}$/.test(id)))) {
    return json({ error: "Select at least one valid student for this parent account." }, 400);
  }

  const linkedIds = role === "student" ? [studentId] : role === "parent" ? studentIds : [];
  if (linkedIds.length) {
    const placeholders = linkedIds.map(() => "?").join(",");
    const linked = await env.DB.prepare(
      `SELECT id, user_id FROM students WHERE is_active = 1 AND id IN (${placeholders})`,
    ).bind(...linkedIds).all();
    const records = linked.results || [];
    if (records.length !== linkedIds.length) return json({ error: "One or more selected students are unavailable." }, 404);
    if (role === "student" && records[0].user_id) return json({ error: "This student already has a login account." }, 409);
  }

  const userId = crypto.randomUUID();
  const profileId = crypto.randomUUID();
  const temporaryPassword = randomToken(18);
  const passwordHash = await hashPassword(temporaryPassword);
  const userInsert = role === "student"
    ? env.DB.prepare(
        "INSERT INTO users (id, username, password_hash, role, must_change_password) " +
        "SELECT ?, ?, ?, ?, 1 WHERE EXISTS (SELECT 1 FROM students WHERE id = ? AND is_active = 1 AND user_id IS NULL)",
      ).bind(userId, username, passwordHash, role, studentId)
    : role === "parent"
      ? env.DB.prepare(
          `INSERT INTO users (id, username, password_hash, role, must_change_password) ` +
          `SELECT ?, ?, ?, ?, 1 WHERE (SELECT COUNT(*) FROM students WHERE is_active = 1 AND id IN (${studentIds.map(() => "?").join(",")})) = ?`,
        ).bind(userId, username, passwordHash, role, ...studentIds, studentIds.length)
      : env.DB.prepare(
          "INSERT INTO users (id, username, password_hash, role, must_change_password) VALUES (?, ?, ?, ?, 1)",
        ).bind(userId, username, passwordHash, role);

  const statements = [userInsert];
  if (role === "teacher") {
    statements.push(env.DB.prepare(
      "INSERT INTO teacher_profiles (id, user_id, staff_code, full_name) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM users WHERE id = ?)",
    ).bind(profileId, userId, staffCode || null, fullName, userId));
  } else if (role === "student") {
    statements.push(env.DB.prepare(
      "UPDATE students SET user_id = ?, updated_at = ? WHERE id = ? AND user_id IS NULL AND EXISTS (SELECT 1 FROM users WHERE id = ?)",
    ).bind(userId, new Date().toISOString(), studentId, userId));
  } else {
    statements.push(env.DB.prepare(
      "INSERT INTO guardian_profiles (id, user_id, full_name, phone, email) SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM users WHERE id = ?)",
    ).bind(profileId, userId, fullName, phone || null, email || null, userId));
    for (const id of studentIds) {
      statements.push(env.DB.prepare(
        "INSERT INTO student_guardians (student_id, guardian_id, relationship, is_primary) " +
        "SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM guardian_profiles WHERE id = ?) " +
        "AND EXISTS (SELECT 1 FROM students WHERE id = ? AND is_active = 1)",
      ).bind(id, profileId, typeof body.relationship === "string" ? body.relationship.trim().slice(0, 40) || null : null,
        id === studentIds[0] ? 1 : 0, profileId, id));
    }
  }
  statements.push(env.DB.prepare(
    "INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, details_json) " +
    "SELECT ?, ?, 'account.create', 'user', ?, ? WHERE EXISTS (SELECT 1 FROM users WHERE id = ?)",
  ).bind(crypto.randomUUID(), auth.session.user_id, userId, JSON.stringify({ role, username }), userId));

  try {
    const results = await env.DB.batch(statements);
    if (Number(results?.[0]?.meta?.changes || 0) !== 1) {
      return json({ error: "The selected student link is no longer available, or the account could not be created." }, 409);
    }
  } catch {
    return json({ error: "Account could not be created. Check username, staff code and student links for duplicates." }, 409);
  }

  return json({
    success: true,
    account: { id: userId, username, role, fullName, mustChangePassword: true },
    temporaryPassword,
    message: "Account created. Share this temporary password securely; the user must change it at first login.",
  }, 201);
}


async function handleAdminTeacherAssignments(request, env) {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;
  const url = new URL(request.url);

  if (request.method === "GET") {
    const teacherId = (url.searchParams.get("teacherId") || "").trim();
    if (teacherId && !/^[A-Za-z0-9-]{36}$/.test(teacherId)) {
      return json({ error: "Invalid teacher ID." }, 400);
    }
    const result = await env.DB.prepare(
      `SELECT tcs.id, tcs.teacher_id AS teacherId, tp.full_name AS teacherName,
              tp.staff_code AS staffCode, tcs.class_section_id AS classSectionId,
              cs.class_name AS className, cs.section_name AS sectionName,
              cs.academic_year AS academicYear, tcs.is_active AS isActive,
              tcs.created_at AS createdAt
       FROM teacher_class_sections tcs
       JOIN teacher_profiles tp ON tp.id = tcs.teacher_id
       JOIN users u ON u.id = tp.user_id
       JOIN class_sections cs ON cs.id = tcs.class_section_id
       WHERE (? = '' OR tcs.teacher_id = ?)
       ORDER BY tp.full_name COLLATE NOCASE, cs.class_name, cs.section_name`,
    ).bind(teacherId, teacherId).all();
    return json({ assignments: result.results || [] });
  }

  if (request.method === "POST") {
    let body;
    try { body = await readJson(request); } catch { return json({ error: "Invalid request." }, 400); }
    const teacherId = typeof body.teacherId === "string" ? body.teacherId.trim() : "";
    const classSectionId = typeof body.classSectionId === "string" ? body.classSectionId.trim() : "";
    if (!/^[A-Za-z0-9-]{36}$/.test(teacherId) || !/^[A-Za-z0-9-]{36}$/.test(classSectionId)) {
      return json({ error: "Select a valid teacher and class/section." }, 400);
    }
    const teacher = await env.DB.prepare(
      "SELECT tp.id FROM teacher_profiles tp JOIN users u ON u.id = tp.user_id " +
      "WHERE tp.id = ? AND tp.is_active = 1 AND u.is_active = 1 AND u.role = 'teacher'",
    ).bind(teacherId).first();
    if (!teacher) return json({ error: "The selected teacher account is inactive or unavailable." }, 404);
    const section = await env.DB.prepare(
      "SELECT id FROM class_sections WHERE id = ? AND is_active = 1",
    ).bind(classSectionId).first();
    if (!section) return json({ error: "The selected class/section is inactive or unavailable." }, 404);

    const id = crypto.randomUUID();
    try {
      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO teacher_class_sections (id, teacher_id, class_section_id, assigned_by, is_active)
           SELECT ?, ?, ?, ?, 1
           WHERE EXISTS (
             SELECT 1 FROM teacher_profiles tp JOIN users u ON u.id = tp.user_id
             WHERE tp.id = ? AND tp.is_active = 1 AND u.is_active = 1
           ) AND EXISTS (SELECT 1 FROM class_sections WHERE id = ? AND is_active = 1)
           ON CONFLICT(teacher_id, class_section_id) DO UPDATE SET
             is_active = 1, assigned_by = excluded.assigned_by
           WHERE EXISTS (
             SELECT 1 FROM teacher_profiles tp JOIN users u ON u.id = tp.user_id
             WHERE tp.id = excluded.teacher_id AND tp.is_active = 1 AND u.is_active = 1
           ) AND EXISTS (
             SELECT 1 FROM class_sections WHERE id = excluded.class_section_id AND is_active = 1
           )`,
        ).bind(id, teacherId, classSectionId, auth.session.user_id, teacherId, classSectionId),
        env.DB.prepare(
          `INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, details_json)
           SELECT ?, ?, 'teacher.assignment.create', 'teacher_class_section', tcs.id, ?
           FROM teacher_class_sections tcs
           JOIN teacher_profiles tp ON tp.id = tcs.teacher_id AND tp.is_active = 1
           JOIN users u ON u.id = tp.user_id AND u.is_active = 1 AND u.role = 'teacher'
           JOIN class_sections cs ON cs.id = tcs.class_section_id AND cs.is_active = 1
           WHERE tcs.teacher_id = ? AND tcs.class_section_id = ? AND tcs.is_active = 1`,
        ).bind(crypto.randomUUID(), auth.session.user_id,
          JSON.stringify({ teacherId, classSectionId }), teacherId, classSectionId),
      ]);
    } catch {
      return json({ error: "The teacher assignment could not be saved." }, 409);
    }
    const saved = await env.DB.prepare(
      "SELECT tcs.id FROM teacher_class_sections tcs " +
      "JOIN teacher_profiles tp ON tp.id = tcs.teacher_id AND tp.is_active = 1 " +
      "JOIN users u ON u.id = tp.user_id AND u.is_active = 1 AND u.role = 'teacher' " +
      "JOIN class_sections cs ON cs.id = tcs.class_section_id AND cs.is_active = 1 " +
      "WHERE tcs.teacher_id = ? AND tcs.class_section_id = ? AND tcs.is_active = 1",
    ).bind(teacherId, classSectionId).first();
    if (!saved) return json({ error: "Teacher or class/section became unavailable. Refresh and try again." }, 409);
    return json({ success: true, assignment: { id: saved.id, teacherId, classSectionId, isActive: true } }, 201);
  }

  if (request.method === "DELETE") {
    const match = url.pathname.match(/^\/api\/admin\/teacher-assignments\/([A-Za-z0-9-]{36})$/);
    if (!match) return json({ error: "Assignment not found." }, 404);
    const assignmentId = match[1];
    const existing = await env.DB.prepare(
      "SELECT id, teacher_id AS teacherId, class_section_id AS classSectionId, is_active AS isActive " +
      "FROM teacher_class_sections WHERE id = ?",
    ).bind(assignmentId).first();
    if (!existing) return json({ error: "Assignment not found." }, 404);
    if (!Number(existing.isActive)) return json({ success: true, alreadyInactive: true });
    await env.DB.batch([
      env.DB.prepare("UPDATE teacher_class_sections SET is_active = 0 WHERE id = ? AND is_active = 1")
        .bind(assignmentId),
      env.DB.prepare(
        "INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, details_json) " +
        "VALUES (?, ?, 'teacher.assignment.deactivate', 'teacher_class_section', ?, ?)",
      ).bind(crypto.randomUUID(), auth.session.user_id, assignmentId,
        JSON.stringify({ teacherId: existing.teacherId, classSectionId: existing.classSectionId })),
    ]);
    return json({ success: true, assignment: { id: assignmentId, isActive: false } });
  }

  return json({ error: "Method not allowed." }, 405, { allow: "GET, POST, DELETE" });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) {
      return json({ error: "Not found." }, 404);
    }
    if (!env.DB) return json({ error: "Database is not configured." }, 503);

    const exactMethodRules = {
      "/api/health": "GET",
      "/api/auth/login": "POST",
      "/api/auth/me": "GET",
      "/api/auth/logout": "POST",
      "/api/auth/change-password": "POST",
      "/api/teacher/assignments": "GET",
      "/api/student/profile": "GET",
      "/api/parent/children": "GET",
      "/api/parent/fees": "GET",
      "/api/parent/fees/verify": "POST",
      "/api/webhooks/cashfree": "POST",
    };
    let allowedMethod = exactMethodRules[url.pathname] || "";
    if (/^\/api\/parent\/fees\/[A-Za-z0-9-]{36}\/checkout$/.test(url.pathname)) allowedMethod = "POST";
    if (/^\/api\/parent\/fees\/payments\/[A-Za-z0-9-]{36}\/receipt$/.test(url.pathname)) allowedMethod = "GET";
    if (allowedMethod && request.method !== allowedMethod) {
      return json({ error: "Method not allowed." }, 405, { allow: allowedMethod });
    }

    try {
      if (request.method === "GET" && url.pathname === "/api/health") {
        await env.DB.prepare("SELECT 1").first();
        return json({ status: "ok", service: "kprv-school-portal-api" });
      }
      if (url.pathname === "/api/setup/bootstrap-admin") return await handleBootstrapAdmin(request, env);
      if (request.method === "POST" && url.pathname === "/api/auth/login") return await handleLogin(request, env);
      if (request.method === "GET" && url.pathname === "/api/teacher/assignments") return await handleTeacherAssignments(request, env);
      if (request.method === "GET" && url.pathname === "/api/student/profile") return await handleStudentProfile(request, env);
      if (request.method === "GET" && url.pathname === "/api/parent/children") return await handleParentChildren(request, env);
      if (url.pathname === "/api/webhooks/cashfree") return await handleCashfreeWebhook(request, env);
      const parentCheckoutPath = url.pathname.match(/^\/api\/parent\/fees\/([A-Za-z0-9-]{36})\/checkout$/);
      if (parentCheckoutPath) return await handleParentFeeCheckout(request, env, parentCheckoutPath[1]);
      if (url.pathname === "/api/parent/fees/verify") return await handleParentFeeVerify(request, env);
      const parentReceiptPath = url.pathname.match(/^\/api\/parent\/fees\/payments\/([A-Za-z0-9-]{36})\/receipt$/);
      if (parentReceiptPath) return await handleParentFeeReceipt(request, env, parentReceiptPath[1]);
      if (request.method === "GET" && url.pathname === "/api/parent/fees") return await handleParentFees(request, env);
      if (request.method === "GET" && url.pathname === "/api/auth/me") return await handleMe(request, env);
      if (request.method === "POST" && url.pathname === "/api/auth/logout") return await handleLogout(request, env);
      if (request.method === "POST" && url.pathname === "/api/auth/change-password") return await handleChangePassword(request, env);
      if (url.pathname === "/api/admin/profile") return await handleAdminProfile(request, env);
      if (url.pathname === "/api/admin/audit-logs") return await handleAdminAuditLogs(request, env);
      if (url.pathname === "/api/admin/fees/charges" || url.pathname.startsWith("/api/admin/fees/charges/")) return await handleAdminFees(request, env);
      const feeReceiptPath = url.pathname.match(/^\/api\/admin\/fees\/payments\/([A-Za-z0-9-]{36})\/receipt$/);
      if (feeReceiptPath) return await handleAdminFeeReceipt(request, env, feeReceiptPath[1]);
      if (url.pathname === "/api/admin/teacher-assignments" || url.pathname.startsWith("/api/admin/teacher-assignments/")) return await handleAdminTeacherAssignments(request, env);
      if (url.pathname === "/api/admin/accounts" || url.pathname.startsWith("/api/admin/accounts/")) return await handleAdminAccounts(request, env);
      if (url.pathname === "/api/admin/students/import/preview") return await handleAdminStudentImportPreview(request, env);
      if (url.pathname === "/api/admin/students/import/history") return await handleAdminStudentImportHistory(request, env);
      const reportPath = url.pathname.split("/");
      if (reportPath.length === 7 && reportPath[1] === "api" && reportPath[2] === "admin" && reportPath[3] === "students" && reportPath[4] === "import" && reportPath[6] === "errors.csv") return await handleAdminStudentImportErrorReport(request, env, reportPath[5]);
      if (url.pathname === "/api/admin/students/import/commit") return await handleAdminStudentImportCommit(request, env);
      if (url.pathname === "/api/admin/students") return await handleAdminStudents(request, env);
      if (url.pathname.startsWith("/api/admin/students/")) return await handleAdminStudents(request, env);
      if (url.pathname === "/api/admin/class-sections" || url.pathname.startsWith("/api/admin/class-sections/")) return await handleAdminClassSections(request, env);
      return json({ error: "Not found." }, 404);
    } catch {
      return json({ error: "A server error occurred. Please try again." }, 500);
    }
  },
};
