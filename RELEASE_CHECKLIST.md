# K.P. Rose Valley School — Release Readiness Checklist

**Current release state: NOT APPROVED FOR PRODUCTION**

This checklist is a release gate, not authorization to deploy. Work on the `website-premium-upgrade` branch only. Do not merge to `main`, change production data, enable live payments, or deploy the live school domain without explicit school/user approval.

## 1. Branch and build integrity

- [ ] Confirm the intended release commit and branch protection/review requirements.
- [ ] Confirm the working tree and branch contain only reviewed changes.
- [x] Run the complete Portal CI workflow on the latest verified code commit: run [52487587699](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52487587699) passed all main steps, including source regression, Worker + local D1 integration, Admin browser, shared Login/role browser, accessibility/reduced-motion checks and visual-artifact upload (5.22 MB). Repeat on the final release commit after any further code changes.
- [ ] Run the Public Website Browser workflow on the exact release commit.
- [ ] Confirm every required job passes and retain the run URLs/artifacts.
- [ ] Review dependency changes and remove unintended generated files or secrets.
- [ ] Verify no credentials, tokens, private student data, or production exports are committed.

## 2. Public website

- [x] Automated Chromium checks cover Home, About, Admissions, Gallery and Contact at 1440, 768, 390 and 360 CSS-pixel widths.
- [x] Browser suite checks primary heading/main landmark, image alternative text, local links, image loading, horizontal overflow, navigation/search interactions, JavaScript errors and console errors.
- [x] Responsive public preview hub covers all configured destinations.
- [ ] Confirm the exact hosted preview URL and verify the current branch build there.
- [ ] Perform physical-device checks on at least one Android phone and one tablet; include touch navigation, text scaling, orientation changes and slow-network behavior.
- [ ] Review current school logo, favicon and Apple touch icon against the approved original assets. Do not substitute a different brand mark.
- [ ] Confirm school contact details, address, admission dates, fee information and downloadable documents with the school before release.

## 3. Authentication and account lifecycle

- [x] Role-based authorization, password hashing, secure session cookies, CSRF checks, session expiry/revocation and login lockout have automated regression coverage.
- [x] Account deactivation revokes active sessions; reactivation does not revive old sessions (Portal CI run 52483427103 passed).
- [x] Confirm shared Login accessibility CI passes: accessible labels, status announcement, autofocus/keyboard focus, failed-login recovery, reduced-motion behavior and 320–1440px layout (Portal CI run [52486335711](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52486335711)).
- [x] Confirm live Worker auth tests pass for missing/foreign Origin, non-JSON and oversized login payloads, hardened session-cookie attributes, and token-hash-only persistence (full Portal CI run [52487171000](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52487171000) passed all 11 main steps).
- [x] Confirm Teacher, Student and Parent portal browser checks pass at 320/360/390/768/1440px, including login-panel overflow, dashboard overflow and keyboard focus order (full Portal CI run [52486335711](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52486335711) passed).
- [x] Inspect the latest Admin visual regression artifact: Student, Class, Profile, Audit Log and Fees captures all show loaded data; no transient loading placeholders remain (full Portal CI run [52488098199](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52488098199) passed; refreshed 5.25 MB artifact uploaded).
- [ ] Verify mobile Admin progressive disclosure: Students, Classes, Accounts and Fees remain prominent; Excel Import, Profile Settings and Audit Log are reachable through “More tools”. Playwright coverage has been added; final CI and physical-device QA remain pending.
- [x] Verify login rejects missing/foreign Origin, non-JSON and oversized requests; session and CSRF cookies use the expected `__Host-`, Secure, SameSite and HttpOnly attributes; database stores only password/session/CSRF hashes (full Portal CI run [52487171000](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52487171000) passed).
- [x] Verify strict `application/json` media-type handling: deceptive JSON-like types and malformed JSON are rejected, valid charset parameters are accepted, and oversized bodies fail closed (full Portal CI run [52487587699](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52487587699) passed).
- [x] Verify password change preserves the current session, revokes other active sessions, rejects the old password and accepts the new password (full Portal CI run [52487530558](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52487530558) passed).
- [x] Student archive deactivates the linked Student login and revokes its active sessions; restoring the student record does not silently reactivate the login (Portal CI run 52483427103 passed).
- [ ] Review Admin, Teacher, Student and Parent access using school-approved test accounts in a controlled staging environment.
- [ ] Confirm initial Admin bootstrap is disabled/closed after the first authorized setup.
- [ ] Confirm password reset and forced-password-change procedures with the school.
- [ ] Confirm no staff workflow depends on sharing or storing users' plaintext passwords. Admin tools must never reveal existing passwords.

## 4. Student, class and academic records

- [ ] Validate class/section mapping, student identity fields and duplicate detection with a school-approved sample import.
- [ ] Confirm archive/reactivation rules, linked parent/guardian behavior and student account activation procedures.
- [ ] Confirm student profile visibility and editing permissions with school staff.
- [ ] Confirm academic year transition, promotion and record-retention expectations.
- [ ] Student results/reports and document generation remain out of scope until the school defines requirements.

## 5. Fees and payment gateway

- [x] Add Worker/D1 Cashfree webhook regression coverage for invalid signature, invalid version date, processed-event deduplication, successful signed INR payment amount/order matching, and exactly one receipt/audit event (full Portal CI run [52560899323](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52560899323) passed all 12 steps).
- [x] Add Worker/D1 regression proving database amount mismatches, pending events, and failed events never mark a Cashfree payment successful or issue a receipt; CI #515 passed (run `52662078014`). Real Cashfree Sandbox end-to-end scenarios remain separately pending.
- [x] Add D1 regression proving a Cashfree provider payment reference cannot be reused across fee records; duplicate assignment is rejected and the second payment remains unverified. Portal CI run [#517](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52662712293) passed all 12 workflow steps on commit `97ffa341971a04b257caf4293903d4c0d1de31a1`.
- [x] Verify Cashfree webhook returns 503 and does not process payloads when its secret is unconfigured (full Portal CI run [52561107323](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52561107323) passed all 12 steps).
- [x] Verify Admin bootstrap fails closed with HTTP 503 when its setup secret is missing or shorter than 32 characters, and creates no Admin account in either case (full Portal CI run [52658940480](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52658940480) passed all 12 workflow steps on commit `cc74798721e3d054d89f4389af44be9e8c64539f`).

- [x] Fee register, bulk charge creation, manual payment receipts, payment history and parent fee visibility have automated tests.
- [x] Cashfree Hosted Checkout sandbox integration scaffold, server-side amount/ownership checks, signature verification and webhook idempotency are implemented.
- [ ] Obtain school-authorized Cashfree Sandbox credentials and approved webhook URL.
- [ ] Test successful, failed, dismissed, interrupted and retried sandbox payments, duplicate webhook delivery and receipt verification.
- [ ] Confirm fee types, amounts, due dates, refunds and receipt wording with the school.
- [ ] Obtain written approval for gateway charges, taxes, settlement schedule and parent-facing treatment of fees.
- [ ] Complete Cashfree KYC and settlement-account verification.
- [ ] Keep Live Mode disabled until explicit authorization. Never place live keys in source control.

## 6. Security, privacy and operations

- [x] Verify cross-role denial in Worker/D1 integration tests: Student, Teacher, Parent and Admin sessions cannot access another role's protected API group; latest added Admin-denial matrix passed full Portal CI run [52559874286](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52559874286).

- [x] Security regression coverage includes authentication, CSRF, cookie attributes, request validation, method guards and audit logging.
- [x] Role API response regression checks reject credential-bearing fields in Student profile, Teacher assignments and Parent children responses (full Portal CI run [52487171000](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52487171000) passed).
- [x] Source/integration-test authorization and data-isolation audit recorded in `PROJECT_ROADMAP.md`: role gates, Teacher assignment scoping, Student self-profile binding, Parent-child/fee/receipt ownership, Admin gating, CSRF, and credential-field exclusion were reviewed against Worker/D1 tests. No authorization bypass was confirmed in the reviewed paths.
- [x] Add explicit 405/Allow handling for static health/auth/role/payment/webhook routes and Admin import/receipt handlers, with Worker/D1 regression cases for unsupported methods. Full Portal CI run [52559108100](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52559108100) passed all 12 steps on commit `2b4652d`; the expanded Admin + Parent method matrix passed all 12 steps in run [52559561232](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52559561232) on commit `5f0fd54`.
- [x] Complete the method/Allow regression matrix across Admin top-level and nested resources, Parent payment endpoints, static auth/role routes and webhook route; full Portal CI run [52560055767](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52560055767) passed all 12 steps on commit `87e52f3`.
- [x] Backup and recovery runbook exists; no production export or restore drill is claimed.
- [ ] Agree a school-approved audit-log retention policy; automatic deletion must remain disabled until approved.
- [ ] Review data minimization, staff access, parent-child linkage and student-data handling with the school.
- [ ] Perform an approved production D1 backup and checksum verification before any migration.
- [ ] Conduct an isolated restore drill and record recovery results before launch.
- [ ] Review migration order, compatibility, rollback steps and who is authorized to execute them.
- [ ] Confirm monitoring, incident contacts, support ownership and a procedure for disabling payment checkout if needed.

## 7. Final approval and launch gate

All items below require explicit approval before production:

- [ ] School owner/authorized administrator signs off on content, fees, roles and operational workflows.
- [ ] Authorized technical reviewer approves the exact release commit and CI evidence.
- [ ] Production backup and rollback plan are verified.
- [ ] Database migrations are reviewed and approved.
- [ ] Payment provider Live Mode is separately approved and configured by authorized staff.
- [ ] User explicitly authorizes deployment to the production domain.
- [ ] After approval only: deploy, verify public pages and portal sign-in, verify monitoring, and record the deployed commit/version.

## Known outstanding blockers

1. Exact hosted preview URL for the current branch is not verified.
2. Physical Android/tablet review has not been completed.
3. Cashfree Sandbox credentials and authorized end-to-end payment testing are pending.
4. School approval is pending for gateway fees/taxes/settlement, audit retention and operational policies.
5. Production backup/restore drill and migration approval are pending.
6. Production launch is blocked until explicit authorization.

**No production deployment, live payment activation, or production database operation is authorized by this document.**

## 8. Manual staging verification record

Use only a non-production preview and school-approved test accounts. Record the exact preview URL, commit SHA, device/browser, date and tester. Do not enter real student data or live payment credentials.

### Android phone and tablet pass

- [ ] Open the preview in current Android Chrome; verify Home, About, Admissions, Gallery, Contact and shared Login.
- [ ] Test navigation using touch only; confirm menus open, close, and do not trap scrolling.
- [ ] Test portrait and landscape orientation; no clipped dialogs, hidden actions or page-level horizontal scrolling.
- [ ] Increase Android display/font scaling; confirm labels, buttons, tables and validation messages remain readable and usable.
- [ ] Sign in with one approved test account per role (Admin, Teacher, Student, Parent); confirm each role lands only on its own dashboard.
- [ ] For Admin, visit all seven tabs; test one search/filter, one dialog open/close, and Fees history on phone and tablet.
- [ ] For Parent, inspect linked-child and fee views; confirm only the test guardian's linked child is visible.
- [ ] Repeat key pages with reduced-motion enabled; confirm content remains available and no essential state depends on animation.
- [ ] Throttle the network; verify loading, retry and error states are understandable and do not expose stale sensitive data.
- [ ] Record screenshots only in the private QA record; redact usernames, contact details and student information before sharing.

### Cashfree Sandbox test record

Only proceed after the school authorizes Sandbox credentials and the endpoint has been configured in the staging Worker. Never use Live Mode for these checks.

| Scenario | Expected result | Result / evidence |
|---|---|---|
| Successful payment | Server verifies captured status, order ID and exact amount; one success payment and receipt | Pending |
| Failed payment | No successful payment or receipt is created; balance remains due | Pending |
| Checkout dismissed | Balance remains due; parent can retry the same valid outstanding order | Pending |
| Interrupted payment / retry | Retry does not create duplicate successful payment records | Pending |
| Duplicate webhook | Event is idempotent; no duplicate receipt or balance reduction | Pending |
| Invalid webhook signature | Request rejected; no payment state mutation | Pending |
| Amount/order mismatch | Verification rejected; no payment state mutation | Pending |
| Receipt ownership | Linked parent can view receipt; unlinked parent receives not-found/denial | Pending |

Record provider order/payment references with secrets and personal data redacted. Do not mark a scenario passed from a mocked browser test; only the authorized Sandbox result counts.

### Sign-off record

- Preview URL:
- Exact branch and commit SHA:
- Android phone / Chrome version / tester / date:
- Tablet / browser version / tester / date:
- Cashfree Sandbox test account owner / test date:
- Open defects and follow-up commits:
- School reviewer approval:



### Branded fee receipt — staging verification
- [x] Receipt template includes the school logo, unique receipt number, verified-payment label, student/fee/payment details and school contact line.
- [x] Parent and Admin receive role-appropriate return links after viewing a successful-payment receipt.
- [x] A4 print stylesheet is present; users can choose Save as PDF from the browser print dialog.
- [ ] Verify logo rendering, page breaks and PDF output on Android Chrome and desktop Chrome using a school-approved synthetic payment in staging.
- [ ] Confirm the printed contact line and school identity details with the school before public production release.
