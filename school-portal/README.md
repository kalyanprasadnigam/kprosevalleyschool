# K.P. Rose Valley School Portal API

This folder contains the in-progress school portal: a Cloudflare Worker API using Cloudflare D1 (SQLite), an Admin dashboard, and separate Teacher, Student, Parent and shared Login pages.

## Current scope

- Password verification using PBKDF2-SHA-256.
- Shared role-aware Login entry for Admin, Teacher, Student and Parent.
- Separate Admin, Teacher, Student and Parent dashboard entry pages.
- Teacher-scoped assigned class/section overview.
- Student-scoped, view-only admission profile.
- Parent-scoped view of active children linked to the authenticated guardian.
- Cashfree Standard Checkout integration scaffold for parent fee payments: server-created INR orders, server-side signature and captured-status verification, signed webhook processing, duplicate-event protection, and Pay now controls. Requires school-owned Cashfree Test Mode credentials before it can be exercised.
- Secure, HttpOnly session cookie and a separate CSRF token cookie.
- Same-origin checks on state-changing requests.
- Session expiry and logout/revocation.
- Login-attempt throttling stored as hashed identifiers.
- Forced password-change flag support.
- Initial D1 schema for students, guardians, teachers, class/sections, fees, payment records, Excel import batches/rows, sessions and audit logs.

Attendance is intentionally not part of this schema.

## Not ready for production

This remains a development build, not a production-ready school portal. Source regression tests, Worker + local D1 integration tests, mocked Admin browser checks, and shared Login/Teacher/Student/Parent browser checks passed in GitHub Actions run `51388613130`, including responsive overflow checks at desktop, tablet, mobile and narrow-mobile widths. Remaining work includes bulk student login creation after Excel import, results/document reports, the Admin audit-log dashboard and retention policy, operational backup/restore drills, live Cashfree Test Mode credentials and end-to-end checkout/webhook test, refund workflow, mandatory password-change/logout browser coverage, final Admin Fees mobile/print checks, physical-device review, a verified shareable preview URL, and deployment configuration. See [BACKUP_AND_RECOVERY.md](./BACKUP_AND_RECOVERY.md) for the approval-gated backup runbook. Do not enter real student or parent data.

Do not upload real student records or use real parent credentials during development. No default admin account or password is created by the migration. The first administrator must be created once through `/api/setup/bootstrap-admin` after setting a high-entropy `ADMIN_BOOTSTRAP_TOKEN` as a Cloudflare Worker secret. The endpoint refuses to create another admin once one exists. Remove the secret after successful setup.

## Local setup

1. Install Node.js LTS.
2. Copy wrangler.toml.example to wrangler.toml.
3. Create a Cloudflare D1 database named kprv-school-portal-db and replace the example database ID in wrangler.toml.
4. Install dependencies with npm install.
5. Set a temporary local `ADMIN_BOOTSTRAP_TOKEN` in the local Wrangler environment before testing the one-time setup route; never commit the token.
6. Apply the migration locally with npm run db:migrate:local.
7. Start the API locally with npm run dev.

The remote migration and deploy scripts are included for later use only. Do not run them until the database, secrets, backup plan and full security tests are ready and the school owner explicitly approves deployment.

## API routes currently present

- GET /api/health
- POST /api/setup/bootstrap-admin (one-time; requires ADMIN_BOOTSTRAP_TOKEN Worker secret)
- POST /api/auth/login
- GET /api/auth/me
- POST /api/auth/logout
- POST /api/auth/change-password
- GET /api/teacher/assignments (teacher session required; returns only the signed-in teacher’s active assigned class/sections and active student counts)
- GET /api/parent/children and GET /api/parent/fees (parent session required; both are scoped to active children linked to the authenticated guardian)
- POST /api/parent/fees/:chargeId/checkout and POST /api/parent/fees/verify (parent session + same-origin CSRF; Cashfree order creation and server-side payment verification)
- GET /api/parent/fees/payments/:id/receipt (parent session required; receipt restricted to an active child linked to that guardian)
- POST /api/webhooks/Cashfree (Cashfree HMAC-verified webhook; configure this exact path in the provider dashboard)
- GET /api/admin/fees/charges (Admin session required; searchable fee register and calculated paid/outstanding balances)
- POST /api/admin/fees/charges (Admin session + CSRF; create a fee charge for one or more active students or an entire class/section, up to 500 students)
- POST /api/admin/fees/charges/:id/payments (Admin session + CSRF; record a manual payment against the outstanding balance and issue a unique receipt number)
- GET /api/admin/fees/charges/:id/payments (Admin session required; returns the latest payment history for that charge)
- GET /api/admin/fees/payments/:id/receipt (Admin session required; returns receipt details for the printable `receipt.html` page)
- GET /api/admin/profile and PATCH /api/admin/profile (Admin session required; username changes require current-password confirmation, same-origin CSRF protection and an audit record)
- GET /api/admin/audit-logs (Admin session required; paginated, optional action/entity filters; excludes credential and session hashes)
- GET /api/admin/class-sections (admin session required)
- POST /api/admin/class-sections (admin session + CSRF token required)
- POST /api/admin/students/import/preview, GET /api/admin/students/import/history, GET /api/admin/students/import/:id/errors.csv and POST /api/admin/students/import/commit (Admin session required; validated preview, row-level errors and one-time safe commit)
- GET /api/admin/students (admin session required; supports q, classSectionId, limit and offset)
- POST /api/admin/students (admin session + CSRF token required)
- PATCH /api/admin/students/:id (admin session + CSRF token required; edit details or archive/reactivate)

Login requires a same-origin JSON request. Authenticated state-changing requests require the CSRF token in the X-CSRF-Token header. Passwords are never stored in plaintext.

## Security and operations status

- Login failures are tracked in D1 with an atomic upsert to avoid lost increments during concurrent attempts. Five failures in a rolling 15-minute window trigger a 15-minute lockout.
- The Admin-only `GET /api/admin/audit-logs` endpoint returns a bounded, paginated event list. It does not expose password hashes, session tokens or CSRF tokens.
- See [BACKUP_AND_RECOVERY.md](./BACKUP_AND_RECOVERY.md) for the approval-gated D1 backup and isolated restore-drill runbook. No production backup or restore has been performed.
- The Admin audit endpoint, concurrent lockout path, source regression checks, Worker + local D1 integration tests, responsive/reduced-motion browser checks, and the Admin Audit Log viewer/pagination mocked browser checks passed in runs `51484739062` and `51487898571`.

## Important next steps

- Verify mandatory password-change and logout flows in browser tests for all four roles; complete Teacher, Student and Parent tablet/mobile, accessibility, keyboard and reduced-motion review.
- Complete Admin Fees and Parent fee overview tablet/mobile checks, payment-history dialog checks, and the actual print-dialog review.
- Review audit event coverage and agree a school-approved retention policy. The Admin dashboard now includes a read-only, paginated Audit Log viewer; automatic deletion is intentionally disabled until a retention policy is approved.
- Verify the atomic D1 login lockout counter change in CI and complete the broader security/performance review.
- Run an approved D1 backup export and restore drill only after a production database exists and the school owner approves it; follow [BACKUP_AND_RECOVERY.md](./BACKUP_AND_RECOVERY.md).
- Add optional student login creation after a successful Admin-only .xlsx import, with one-time credential handoff and per-row reporting.
- Define academic results/report and student document-generation requirements before implementation.
- Research payment provider fees, settlement timing and refund workflow before any online payment integration; no gateway is currently connected.
- Verify the site-wide Search overlay and cross-page results; confirm a shareable preview URL without deploying to production.
- Complete the final release checklist and obtain explicit approval before any production setup or deployment.

## Admin dashboard frontend

The Admin interface is available at `admin.html` and includes student/class/account management, Excel import, and the Fees workspace for class-wide charges and audited manual payments. The Teacher interface is available at `teacher.html` and uses the teacher-scoped `/api/teacher/assignments` endpoint. The Student interface is available at `student.html` and exposes only the signed-in student's own profile. The Parent interface is available at `parent.html`, exposes only active children linked to the signed-in guardian account, and provides a read-only fee overview for those linked children. It includes administrator sign-in, forced password change, student search/filter, student creation/editing/archive-reactivation, class/section creation, and a read-only paginated Audit Log viewer.

The page calls the API at the same origin under `/api`. Before publishing the frontend, configure the hosting layer to route `/api/*` to this Worker on the **same HTTPS origin**. The session cookie uses the `__Host-` prefix and the browser dashboard reads only the non-HttpOnly CSRF cookie to send the required CSRF header. Do not place the Worker on a separate origin without designing and reviewing a secure same-site cookie and CORS arrangement.

The dashboard has not yet been connected to a deployed Worker or a live D1 database. Use only a temporary local database and test accounts until the automated tests and security review are complete.


## Online fee payments — Cashfree integration

The Parent Fee Overview now contains a **Pay now** action for a non-waived outstanding balance. The Worker creates one Cashfree order per attempt using the server-calculated outstanding amount in INR paise. The browser receives only the public Key ID and order details; the Key Secret is never sent to the browser. The server verifies the Checkout HMAC signature, fetches the payment from Cashfree, and records it only when the provider reports the exact amount/order as `captured`. The signed webhook endpoint handles `payment.captured` and `payment.failed` events and deduplicates deliveries by event ID.

Configure these Worker secrets/variables only after the school has created and authorized its own Cashfree account:
- `CASHFREE_MODE=test` — required guard; the current integration deliberately refuses Live Mode.
- `CASHFREE_KEY_ID` — Test Mode Key ID for initial testing.
- `CASHFREE_KEY_SECRET` — Test Mode Key Secret; secret only, never commit.
- `CASHFREE_SECRET_KEY` (same Cashfree PG secret key is used to verify webhook signatures) — webhook signing secret configured for the Worker webhook URL.

Webhook URL: `https://<approved-worker-host>/api/webhooks/Cashfree`. Subscribe to `payment.captured` and `payment.failed`. The Worker deliberately accepts only `CASHFREE_MODE=test`; it will not call Cashfree unless that value is set. Keep Test Mode credentials until the school approves go-live. This code does not create a Cashfree account, complete KYC, enable Live Mode, perform a live transaction, or configure refunds. Apply migration `0003_Cashfree_payment_indexes.sql` to the development D1 before testing. Do not apply remote migrations or deploy without explicit school-owner approval.


Parent receipts are available through a separate parent-authorized endpoint. Receipt page selects the Admin or Parent endpoint based on the authenticated session; the Worker rechecks linked-child ownership before returning any receipt data. Webhook event IDs are considered duplicates only after `processed_at` is set, allowing Cashfree retries to recover from transient processing failures.

A single failed Cashfree payment attempt does not close its order; parents may retry another attempt against the same order. If the outstanding fee balance changes while an order remains open (for example, an office-recorded payment), checkout refuses to reuse that stale amount and asks the parent to contact the school office.

## Cashfree online fee payments

The Parent Portal uses Cashfree Hosted Checkout in **Sandbox mode only**. Worker secrets required for development are `CASHFREE_MODE=sandbox`, `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, and `CASHFREE_WEBHOOK_SECRET`. Whitelist the hosted website domain in Cashfree, then configure the webhook endpoint as `/api/webhooks/cashfree` and subscribe to payment-success events. Cashfree signs webhook messages with the PG secret key; the Worker verifies the timestamp plus exact raw body. The Worker creates orders server-side, verifies the order and successful payment server-side, verifies webhook signatures over the exact raw request body, and records a receipt only after provider confirmation. Parent mobile number must be present in the guardian profile. Production mode is intentionally not enabled.
