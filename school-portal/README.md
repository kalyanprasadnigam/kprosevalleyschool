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

This remains a development build, not a production-ready school portal. The public website has passed Chromium checks for all five pages at desktop, tablet, mobile and narrow-mobile widths, including navigation, search, links, image loading, console errors and responsive overflow. The Admin dashboard now has a unified premium responsive design pass; its expanded browser suite is being re-run in CI with screenshots for Login, forced password change, all seven tabs, and key dialogs. Remaining work is limited to items that require external authorization or separate product decisions: physical-device review, a verified shareable hosted preview URL, authorized Cashfree Sandbox credentials and end-to-end provider tests, refund workflow, approved audit-retention policy, backup/restore drill after a real database exists, optional student login handoff after Excel import, results/document report requirements, and final Admin Fees print review. See [BACKUP_AND_RECOVERY.md](./BACKUP_AND_RECOVERY.md) for the approval-gated backup runbook. Do not enter real student or parent data.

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
- POST /api/webhooks/cashfree (Cashfree HMAC-verified webhook; configure this exact path in the provider dashboard)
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

## Cashfree Sandbox operations

See [CASHFREE_SANDBOX_RUNBOOK.md](./CASHFREE_SANDBOX_RUNBOOK.md) for the approved Test Mode setup checklist, secret-handling rules, webhook path, test matrix, and exit criteria. This is documentation only: no Cashfree credentials have been configured, no provider end-to-end test has been performed, and Live Mode remains disabled.

## Security and operations status

- Login failures are tracked in D1 with an atomic upsert to avoid lost increments during concurrent attempts. Five failures in a rolling 15-minute window trigger a 15-minute lockout.
- The Admin-only `GET /api/admin/audit-logs` endpoint returns a bounded, paginated event list. It does not expose password hashes, session tokens or CSRF tokens.
- See [BACKUP_AND_RECOVERY.md](./BACKUP_AND_RECOVERY.md) for the approval-gated D1 backup and isolated restore-drill runbook. No production backup or restore has been performed.
- The Admin audit endpoint, concurrent lockout path, source regression checks, Worker + local D1 integration tests, responsive/reduced-motion browser checks, and the Admin Audit Log viewer/pagination mocked browser checks passed in runs `51484739062` and `51487898571`.

## Important next steps

- CI browser coverage now verifies mandatory password-change and logout for Teacher, Student and Parent; Admin session restore and non-admin UI gating are also covered. Remaining: actual Android/tablet device review and role-specific physical-device checks.
- Complete Admin Fees and Parent fee overview tablet/mobile checks, payment-history dialog checks, and the actual print-dialog review.
- Review audit event coverage and agree a school-approved retention policy. The Admin dashboard now includes a read-only, paginated Audit Log viewer; automatic deletion is intentionally disabled until a retention policy is approved.
- The atomic D1 login lockout counter, including concurrent failed-login attempts, passes Worker integration tests. Broader security/performance review remains.
- Run an approved D1 backup export and restore drill only after a production database exists and the school owner approves it; follow [BACKUP_AND_RECOVERY.md](./BACKUP_AND_RECOVERY.md).
- Optional Student login creation is implemented in the Admin-only .xlsx import flow, with one-time temporary-password handoff (up to 20 accounts per batch), duplicate checks, class/section revalidation at commit, import history and invalid-row CSV reporting. Real school workbook mapping still needs validation with a redacted, school-approved sample.
- Define academic results/report and student document-generation requirements before implementation.
- Run Cashfree Sandbox end-to-end tests with school-authorized test credentials; verify success, failure, dismissal, retry, duplicate webhook and receipt flows. Review provider fees, settlement timing and refund workflow before school approval.
- Confirm a shareable hosted preview URL and complete physical-device spot checks; no preview hosting or production deployment is authorized yet.
- Complete the final release checklist and obtain explicit approval before any production setup or deployment.

## Admin dashboard frontend

The Admin interface is available at `admin.html` and includes student/class/account management, Excel import, and the Fees workspace for class-wide charges and audited manual payments. The Teacher interface is available at `teacher.html` and uses the teacher-scoped `/api/teacher/assignments` endpoint. The Student interface is available at `student.html` and exposes only the signed-in student's own profile. The Parent interface is available at `parent.html`, exposes only active children linked to the signed-in guardian account, and provides a read-only fee overview for those linked children. It includes administrator sign-in, forced password change, student search/filter, student creation/editing/archive-reactivation, class/section creation, and a read-only paginated Audit Log viewer.

The page calls the API at the same origin under `/api`. Before publishing the frontend, configure the hosting layer to route `/api/*` to this Worker on the **same HTTPS origin**. The session cookie uses the `__Host-` prefix and the browser dashboard reads only the non-HttpOnly CSRF cookie to send the required CSRF header. Do not place the Worker on a separate origin without designing and reviewing a secure same-site cookie and CORS arrangement.

The dashboard has not yet been connected to a deployed Worker or a live D1 database. Use only a temporary local database and test accounts until the automated tests and security review are complete.


## Online fee payments — Cashfree Sandbox

The Parent Fee Overview includes a **Pay now** action for a non-waived outstanding balance. The Worker calculates the remaining balance from D1, creates the Cashfree order server-side, and sends only the payment session ID to the browser. The Parent page opens Cashfree Hosted Checkout in a modal. Payment is not marked successful from a browser callback alone: the Worker checks the order and payment status with Cashfree, and the webhook verifies the HMAC signature over the exact timestamp plus raw request body before recording a successful payment and receipt.

The integration is deliberately restricted to Cashfree Sandbox. Configure these Worker secrets/variables only after the school has created and authorized its own Cashfree account:

- `CASHFREE_MODE=sandbox`
- `CASHFREE_APP_ID` — Sandbox App ID.
- `CASHFREE_SECRET_KEY` — Sandbox PG Secret Key. This same PG secret key is used for webhook signature verification; never put it in browser code, Git, or chat.

Configure the webhook URL as `https://<approved-worker-host>/api/webhooks/cashfree` and subscribe to the Cashfree payment-success event. The Parent profile must have a valid mobile number. The code does not create a Cashfree account, complete KYC, configure the merchant dashboard, enable Live Mode, perform live transactions, or process refunds. No credentials are stored in this repository.

Parent receipts are available through a separate parent-authorized endpoint. The Worker checks that the receipt belongs to an active child linked to the authenticated guardian. The Admin receipt endpoint remains Admin-only. Webhook deliveries can be retried safely: an event is considered a duplicate only after successful processing.

A pending Cashfree order may be reused for the same outstanding amount. If the balance changes while an order is open, checkout refuses to reuse the stale amount. Do not apply remote migrations, add credentials, configure a live webhook, or deploy without explicit school-owner approval. Run the local migration chain with `npm run db:migrate:local` before local testing.
