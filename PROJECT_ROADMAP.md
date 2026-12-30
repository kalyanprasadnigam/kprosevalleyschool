# K.P. Rose Valley School — Master Project Roadmap

Working branch: `website-premium-upgrade`

## Working rules
- Work phase-by-phase and keep this file updated.
- New requests are added to the relevant phase before implementation.
- Mark work as Completed, Pending, or Blocked; do not imply visual verification without an actual browser preview.
- No production deployment, Main-branch changes, merge, or live database migration without explicit approval.
- Attendance is intentionally excluded.
- Preserve the approved school logo and adapt public/portal UI for mobile, tablet, and desktop.

## Phase 1 — Public Website Design & UI
**Status: Browser verification complete; hosted preview URL blocked**
- [x] Add a clearly visible, consistently styled **Login** button to the public header/navigation on all five upgrade-preview pages; it is available in the mobile menu and links to the shared role-aware sign-in page. Added browser regression assertions for the label, target and mobile-menu visibility. The first CI attempt exposed a test-only issue: `innerText` is empty while the responsive nav is collapsed; switched the label assertion to `textContent`.
- [x] Re-verify all five public pages and shared Login destination across desktop, tablet, 390px and 360px mobile in Chromium; 20/20 page-viewport checks passed in run `51381765005`.
- [x] Verify the site-wide accessible Search overlay, cross-page Admissions results, keyboard focus trap, Escape close, and mobile menu integration across all five pages and responsive viewports; GitHub Actions run `51381765005` passed.
- [x] Static-structure audit of all five public pages; repaired malformed Home-page doctype/script fragment and rechecked page boundaries, duplicate IDs, loader/Back-to-Top counts, and referenced local assets (real-browser visual review completed on Chromium).
- [x] Complete code-level audit and premium design pass for Home, About, Admission, Gallery, and Contact pages (Chromium viewport review completed; physical-device review remains pending).
- [x] Standardize premium Back-to-Top control and smooth-scroll behavior across all five public pages (code updated; Chromium browser verification completed).
- [x] Standardize school-logo loading experience with polished animation and accessible/reduced-motion behavior across all five public pages; normalize quick hide timing and add a safety fallback (code updated; Chromium browser verification completed).
- [x] Add a shared premium typography, readable text wrapping, design-token, and keyboard-focus consistency layer across all five public pages (static and Chromium visual verification completed).
- [x] Implement the planned Aurora / Glassmorphism / 3D-depth visual language and micro-interactions across the five public pages (Chromium viewport verification completed; physical-device review remains pending).
- [x] Repair About-page scroll/Back-to-Top and Escape-key listener structure; add glass-card, icon-tile, and image-depth styling (static verification passed; browser verification pending).
- [x] Add Admission-page glass-card styling, polished fee-table surface, and pointer-aware button/card feedback (code updated; Chromium browser verification completed).
- [x] Add Gallery-page editorial image frames, refined captions, aurora highlight panel, and pointer-aware interactions (code updated; Chromium browser verification completed).
- [x] Add Contact-page glass contact cards, calm static card presentation, aurora CTA panel, and pointer-aware action feedback (code updated; Chromium browser verification completed).
- [x] Add restrained glass surfaces, tactile card depth, gradient accents, and pointer-aware hover/touch feedback to the Home page (code updated; browser visual verification pending).
- [x] Standardize the public-page navigation toggle as an accessible button with expanded state and Escape-to-close behavior across all five pages (Chromium viewport verification completed).
- [x] Fix the mobile Contact action-link spacing regression found during screenshot inspection by scoping image-card spacing to `.page-gallery`; add a browser assertion that Contact links keep normal margins. Chromium run `51120415509` passed 20/20 page-viewport checks.
- [x] Complete a source-level interaction and consistency audit across all five upgrade-preview pages: one accessible primary navigation/footer, matching shared assets, valid admission PDF action, working phone/email/WhatsApp contact links, and safe gallery image links; no nonfunctional online form was added because the public pages have no form-submission endpoint.
- [x] Confirm the current Gallery is a linked photo grid rather than a carousel; keep direct image opening instead of adding unnecessary drag/kinetic behavior or fabricated counters.
- [x] Complete a source-level performance/accessibility pass: deferred shared JavaScript, shared CSS, high-priority Home hero image preload, lazy/async supporting images, image alt text, reduced-motion rules, no external animation runtime, and no simulated hardware haptics.
- [x] Add regression tests for consistent public-page navigation/identity, real enquiry actions, safe gallery image links, lightweight progressive loading, and Gallery-vs-Contact spacing isolation. Final source regression and Worker + local D1 integration CI passed in run `51120623502`.
- [x] Review responsive and reduced-motion source rules across desktop, tablet, mobile, and narrow screens; Chromium viewport checks passed at 1440, 768, 390, and 360px.
- [x] Verify navigation, links, buttons, page consistency, image loading, and mobile-menu interactions in Chromium; all five public pages passed.
- [x] Verify responsive layouts in Chromium at desktop (1440px), tablet (768px), mobile (390px), and narrow mobile (360px); no horizontal overflow.
- [x] Add mobile-specific layout refinements and keyboard-focus styling to all five public pages (Chromium viewport verification completed; physical-device review remains pending).
- [x] Check browser performance timings/resource activity, accessible navigation and image alternatives, plus page errors and console errors; all five pages passed the browser checks.
- [x] Run a temporary local static preview inside GitHub Actions and inspect full-page Chromium screenshots for all five pages (desktop and mobile); screenshot/report artifact uploaded.
- [ ] Confirm a shareable hosted preview URL (Blocked: no verified active Codespaces forwarded URL; Vercel check reports build-rate-limit; no deployment made because the project is being kept off live/main).
- [x] Evaluate Magic UI, Aceternity UI, Motion Primitives, Animista, Uiverse, Hover.css, GSAP, and Framer Motion as references; select lightweight, dependency-appropriate vanilla CSS/JS patterns rather than importing unnecessary animation runtimes (Chromium viewport review completed; physical-device review remains pending).
- [x] Implement the first curated motion pass in the upgrade-preview assets: existing desktop-only magnetic CTA pull and 3D tilt retained; added a restrained spotlight border on cards, springy CTA press, and pointer tap ripple without an external animation runtime (static code review and automated Chromium verification completed).
- [x] Review whether additional interactions are justified: the Gallery is a linked photo grid, not a carousel, so keep direct image opening; do not add decorative counters or text-flip effects without genuine supporting content.
- [x] Review particle-dissolve/sand-crumble, liquid/gooey morph, shockwave, and haptic-style feedback: defer these decorative/heavy or device-dependent effects because they add little to a school information site; do not simulate hardware haptics.
- [x] Keep motion progressive-enhancement in source: respect `prefers-reduced-motion`, limit pointer effects to fine-pointer devices, provide an IntersectionObserver fallback, and keep core content/navigation available without animation (physical-device behavior review remains pending).
- [x] Add source-level regression checks for reduced-motion handling, pointer-only interactions, no fake haptics, shared assets across all five public pages, accessible page shell, and JavaScript syntax. GitHub Actions workflow run 51099393363 completed successfully, including source regression and Worker + local D1 integration tests.
- [x] Add a regression check that each of the five public pages exposes exactly one `aria-current="page"` navigation link pointing to that page; correct the test's regex escaping after the first run exposed a test-pattern issue. GitHub Actions workflow run 51106908488 completed successfully (source regression and Worker + local D1 integration tests passed).
- [x] Chromium real-browser visual, interaction, responsive, link, image, console, and performance smoke checks completed: 20/20 page-viewport combinations passed in run `51119733177`; follow-up Gallery/Contact style-isolation browser run `51120415509` also passed. Screenshots inspected for all five pages.
- [ ] Physical-device spot checks and exact hosted preview URL remain pending; no live deployment was performed.
- [x] Add a regression guard ensuring favicon, Apple touch icon, loader logo, and header logo all use the same approved school logo on every public page (GitHub Actions workflow run 51108518753 completed successfully; source regression and Worker + local D1 integration tests passed).
- [x] Add public-page accessibility regression checks for one primary heading and one main landmark per page, alternative text on every image, and `noopener` on links opening new tabs (static audit found all five pages compliant; initial test regex corrected; workflow run 51110358050 passed).
- [x] Add regression checks that every public-page local navigation target, same-page section anchor, image, stylesheet, and script reference resolves (static audit found all current links/anchors resolve; first run 51110697802 exposed an over-escaped slash regex in the test (not in page markup), corrected in commit `79314e913557a22708e565e0d3492610211d72ae`; follow-up GitHub Actions run 51110943732 passed both source regression and Worker + local D1 integration tests).
- [x] Add source regression coverage for desktop/tablet/mobile/narrow-screen breakpoints, the no-IntersectionObserver reveal fallback, and reduced-motion button behavior; final source regression CI passed in run `51120623502`.
- [x] Add source regression coverage for public navigation keyboard/focus behavior, link-selection close, Escape dismissal, outside-pointer dismissal, tablet-breakpoint reset, and synchronized ARIA/visual state; CI passed in run `51120623502`.

## Phase 2 — Admin Dashboard & Account Management
**Visual upgrade track: In progress — premium UI and current Admin browser suite verified; real-device review remains pending.**
- [x] Create a cohesive KPRV blue/indigo + aqua premium design system for the Admin portal while preserving the approved school logo and identity (shared tokens, glass surfaces, responsive workspace styling).
- [x] **Student Register visual pass — all 10 items complete:** page-level summary metrics; student initial avatars; styled admission-number tokens; class/section chips; clear Active/Archived status pills; dedicated Edit action; redesigned search/filter toolbar; live active-filter summary; shimmer loading rows; empty/error states plus polished Add/Edit dialog.
- [x] Verify Student Register on desktop and mobile, including active/archived metrics, filter changes, dialog open/close, no horizontal page overflow, and existing API/security behavior. GitHub Actions run `51229745453` passed source regression, Worker + local D1 integration, and mocked Chromium browser checks.
- [x] Add Classes & Sections overview metrics for active class/sections and distinct academic years; refresh/error states update the metrics safely.
- [x] Redesign the class creation form and section table actions with responsive, accessible form styling.
- [x] Add a guided three-step Excel import experience (Choose file → Review → Confirm), clearer .xlsx dropzone and constraints; update progress state on preview, clear, and successful import.
- [x] Polish Login Accounts creation, account search/filter list, and Teacher Class Assignments surfaces with consistent premium panel styling.
- [x] Redesign Admin sign-in and forced-password-change screens with school-logo treatment, animated ambient lighting, polished form controls, accessible Show/Hide password controls, and reduced-motion behavior.
- [x] Apply the premium Admin workspace shell and consistent responsive visual system to navigation, cards, data tables, filters, dialogs, and existing empty/loading/error states across all seven Admin tabs.
- [x] Curate lightweight usability motion: aurora ambience, glass/spotlight surfaces, subtle 3D card tilt, fine-pointer magnetic actions, spring press, tap ripple, shimmer/loading states, and dialog/tab transitions.
- [x] Respect prefers-reduced-motion, keyboard/focus behavior, touch layouts, and progressive enhancement; no simulated hardware haptics or heavy animation runtime added.
- [x] Add Chromium browser regression coverage and CI screenshot artifacts for Admin Login, forced password change, all seven tabs, class/student/fee dialogs, logout, desktop/tablet/mobile layouts, and reduced-motion mode. Latest full Admin browser suite passed in run `51498853849`; visual artifact `admin-portal-visual-regression` uploaded.
- [x] Improve visual regression artifact reliability by waiting for Student, Class, Profile, Audit Log, and Fees data before screenshot capture; reviewed run [52488098199](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52488098199) artifact and confirmed all five captures show loaded records/username rather than loading placeholders. Full Portal CI passed all 11 main steps and uploaded the refreshed 5.25 MB artifact.
- [x] Carry the shared design system into Teacher, Student, and Parent portals in Phase 3; their current browser suite passed in run `51498853849`.
- [x] Review particle dissolve/sand crumble, liquid/gooey morph, shockwave and text-flip effects; defer them because they add decorative weight without improving school administration workflows.
- [x] Implement and verify the first Admin motion layer in `school-portal/admin.html`: animated school-logo sign-in, aurora ambience, spotlight/3D cards, magnetic pointer response, tap ripple, animated tabs/dialogs, and reduced-motion rules. Source regression, Worker + local D1 integration, and mocked Chromium browser checks passed in GitHub Actions run `51228207757` (commit `85d38b0`). Authentication/API flows were left intact; this is the first visual layer, not the complete Admin redesign.
- [x] Redesign the Admin workspace shell with a premium two-column desktop layout, icon-led vertical sidebar, highlighted active navigation, elevated welcome header, refined content panels and responsive two-column mobile tab navigation. Source regression, Worker + local D1 integration and mocked Chromium responsive-layout checks passed in GitHub Actions run `51228922066` (commit `27a9cbaf`).
- [x] Add a shared role-aware sign-in page for Admin, Teacher, Student, and Parent; restore existing sessions and route each role only to its matching dashboard. Update all five public Login links to this shared entry; add source-level script and navigation regression checks. Parent and Student dashboards are included in the route map.
- [x] Add a retryable Class & Sections refresh control, live loading/success/error announcements, stale-response protection, and preserve valid class selections in student filters/forms (source regression and Worker + local D1 integration CI passed in run `51120623502`).
- [x] Preserve the selected teacher and class/section in the assignment form when refreshing login accounts; retain selections only while the teacher/class remains available (source regression and Worker + local D1 integration CI passed in run `51120623502`).
**Status: In progress**
- [x] Add regression-source tests for parent-linked account details, account creation/update validation, student search, and Parent child-link editor UI (GitHub Actions source regression suite passed).
- [x] Add regression-source tests for teacher assignment admin protection, filtered listing, active teacher/class validation, duplicate reactivation, deactivation/audit logging, route dispatch, and Admin UI controls (GitHub Actions source regression suite passed).
- [x] Add Parent child-link editor: load existing linked children, search active students, select up to 20, and save through the existing validated account PATCH endpoint (static code checks and Worker API integration passed; real authenticated browser UI test pending).
- [x] Verify the student search endpoint supports `q`, `limit` (capped at 100), and the account UI's required student fields (`id`, `fullName`, `admissionNumber`, `className`, `sectionName`, `isActive`) (static contract review and authenticated Worker integration test passed).
- [x] Move responsive dashboard styles into the document head and add a regression guard against content after `</html>` (GitHub Actions passed on commit `5f8ce81`).
- [x] Prevent stale/out-of-order student-search responses from overwriting newer results in Student and Parent account editors; add regression coverage (GitHub Actions source and Worker suites passed on commit `3616ed4`).
- [x] Add semantic Admin tab/tab-panel relationships and Arrow/Home/End keyboard navigation (GitHub Actions passed on commit `06596f7`).
- [x] Add a Node syntax-parse regression check for the Admin inline JavaScript (GitHub Actions passed on commit `43336c7`).
- [x] Verify through Worker + D1 integration that archiving a linked student removes that child from the Parent account's linked-student response (GitHub Actions passed on commit `9554632`).
- [x] Allow Admins to remove every child link from a Parent account; Worker + D1 tests verify empty-link saves and that malformed non-string IDs cannot clear valid links (GitHub Actions passed on commits `4421eb2` and `991e390`).
- [x] Add Admin Dashboard regression checks for unique IDs, accessible labels on all visible form controls, and accessible names on buttons (GitHub Actions passed on commit `36db72a`).
- [x] Extend Admin accessibility verification across all seven dashboard tabs: visible control names, unique IDs, and heading structure; GitHub Actions run [51609477601](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/51609477601) passed.
- [x] Expand Admin keyboard browser coverage for ArrowRight/ArrowLeft, Home/End, Space activation, roving tabindex state, and tab/tabpanel ARIA relationships; full source, Worker/D1, Admin browser, role browser, and screenshot CI run [51615918015](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/51615918015) passed.
- [x] Verify that Parent child-link changes create an `account.update` audit entry with `parentLinksUpdated: true` (Worker + D1 integration CI passed on commit `bd4ff62`).
- [x] Add Student login creation integration coverage: temporary password, forced first-login change, and duplicate-login prevention (Worker + D1 CI passed on commit `7adbacc`).
- [x] Reject malformed non-string student ID arrays during Parent account creation and verify through Worker integration (source + Worker CI passed on commits `a54815d` and `7adbacc`).
- [x] Exclude archived students from Parent linked-child account data and assert the active-student filter (GitHub Actions passed on commit `5d438aa`).
- [x] Prevent duplicate submissions when creating Teacher/Student/Parent accounts and saving Parent child links; add regression coverage (GitHub Actions source and Worker suites passed on commit `05b8548`).
- [x] Exercise password reset end-to-end: old sessions are revoked, temporary credentials force a password change, and the new password authenticates (Worker integration CI passed on commit `d8ef0ab`).
- [x] Verify deactivating an account blocks its existing authenticated session (Worker integration CI passed on commit `105b076`).
- [x] Assert password-reset events are written to the Admin audit log (Worker integration CI passed on commit `f83848c`).
- [ ] Complete real-device responsive and security review of Admin Dashboard.
- [x] Add and pass a mocked Playwright Admin browser smoke suite for session restore, dashboard data, keyboard tabs, mobile overflow, and non-admin UI gating (GitHub Actions run 51225491232 passed).
- [x] Extend Admin browser coverage for student add/edit dialogs, class edit dialog, logout, password visibility controls, and visual screenshot capture; latest CI verification passed in run `51498853849`.
- [x] Run strengthened Worker tests for anonymous access rejection, CSRF enforcement, inactive-teacher assignment rejection, and deactivation audit logging (GitHub Actions passed on commit `686ab22`).
- [x] Prevent duplicate teacher assignment create/remove requests in the Admin UI; regression check added (GitHub Actions passed).
- [x] Add static regression checks for Admin responsive breakpoints, reduced-motion/focus styles, dynamic output escaping, same-origin credentials, and CSRF write headers (GitHub Actions passed).
- [x] Run Worker + local D1 integration tests for teacher assignment creation/filtering/deactivation/reactivation, Parent account creation/child-link updates/listing, and authenticated student search (GitHub Actions passed on commits `66b6ac1` and `b07e722`).
- [x] Verify the atomic teacher-assignment + audit-log write through Worker integration CI (GitHub Actions passed on commits `f33ad20` and `d880026`).
- [x] Verify the additional active-teacher/class rechecks in the upsert and response query (Worker + source regression CI passed on commit `085dcf3`).
- [x] Extend Worker + D1 integration coverage so Admin account and teacher-assignment listing routes reject anonymous sessions, and Admin account create/update routes reject writes without CSRF (GitHub Actions passed on commit `f8232c9`).
- [x] Add a source regression guard confirming the Admin account-list query returns only approved profile/account fields and never selects credential/session/CSRF secrets (GitHub Actions passed on commit `bb8494e`).
- [x] Give the Parent child-link dialog an accessible title and description, with a source regression guard (GitHub Actions passed on commit `a889fdc`).
- [x] Add live announcements for Parent student-search progress and result counts; source regression assertion corrected and follow-up CI passed (commit `f3863b3`).
- [x] Add Login Accounts search across role, username, full name, staff code, parent contact details, and linked student name/admission/class details; add a one-tap Clear filters control that restores defaults and returns keyboard focus to search (code and source regression checks added; stale test assertion corrected in commit `1b00f00`; source regression and Worker + local D1 integration CI passed in run `51120623502`).
- [x] Make Admin Login Accounts refresh race-safe: announce loading state, ignore stale concurrent responses, and show a clear retry message if loading fails (source regression coverage added; GitHub Actions source regression and Worker + local D1 integration CI passed in run `51120623502`).
- [x] Make Teacher Class Assignments refresh race-safe, announce loading/results/failures through the existing live status region, and provide a clear retry instruction (source regression coverage added; GitHub Actions source regression and Worker + local D1 integration CI passed in run `51120623502`).

- [x] Add an Admin Student Register status filter for All / Active / Archived, validated and applied server-side alongside search, class filtering, and pagination; add source regression checks for the API contract and accessible UI (code committed on `9d602f7`; source regression and Worker + local D1 integration CI passed in run `51120623502`).

- [x] Add persistent Admin username settings: current-password confirmation, case-insensitive uniqueness validation, atomic audit logging, and updated username reflected by existing sessions; verify with Worker + local D1 tests.
- [x] Add the responsive Profile Settings tab and mocked Chromium coverage for loading and saving the Admin username (GitHub Actions run `51381160872`).

## Phase 3 — Teacher, Student & Parent Dashboards
- [x] Correct malformed extra `>` after the document title in Teacher, Student and Parent portal HTML; add a source regression guard for clean title markup (GitHub Actions run `51499884671` passed all source, Worker/D1 integration and mocked browser steps).
**Status: In progress — all four role entry points and dashboards implemented; mocked browser and responsive checks passed; deeper accessibility/security review remains**
- [x] Add a teacher-only API for the authenticated teacher profile, active assigned class/sections, academic year, and active student counts; enforce role, active profile, and forced-password-change restrictions.
- [x] Add Worker + local D1 integration coverage for first-login password-change gating, assigned-class data isolation, and Admin denial.
- [x] Build the responsive Teacher sign-in and assigned-classes dashboard with session restore, forced password change, refresh, and logout.
- [x] Add a student-only profile API returning only the authenticated student's own active admission, class, section, and academic-year details; enforce role, active account, and forced-password-change restrictions.
- [x] Add Worker + local D1 integration coverage for first-login password-change gating, own-profile access, and Admin denial.
- [x] Build the responsive Student sign-in and view-only profile dashboard with session restore, forced password change, refresh, and logout.
- [x] Add parent-only `GET /api/parent/children` endpoint with active parent-profile checks, forced-password-change gate, and child data scoped strictly through that parent's guardian links.
- [x] Build responsive Parent sign-in/workspace with session restore, mandatory password change, linked-child cards, empty state, refresh, and logout.
- [x] Add Worker + local D1 integration coverage for parent first-login password-change gate, linked-child scope, expected child details, and cross-role denial.
- [x] Add a shared role-aware Login page for Admin, Teacher, Student, and Parent; restore valid sessions and route each role to its matching dashboard.
- [x] Point all five public website Login links to the shared role-aware sign-in.
- [x] Verify shared Login routing and all four role dashboards in mocked Chromium, including Teacher assignments, Student profile, Parent linked children/fees, and wrong-role isolation (run `51381160872`; expanded final run `51498853849` passed).
- [x] Verify mandatory password-change and logout flows in browser tests for Teacher, Student and Parent; latest expanded CI run `51498853849` passed. Admin flow is covered by the Admin-specific login/password-change checks.
- [x] Check Teacher, Student and Parent dashboards for horizontal overflow at desktop, tablet (768px), mobile (390px) and narrow mobile (360px), and confirm reduced-motion preference propagation in Chromium; run `51388613130` passed.
- [x] Verify visible role-dashboard control names, unique IDs, image alt attributes, exactly one visible H1, and keyboard Tab focus in Teacher/Student/Parent mocked Chromium checks; CI run [51503059522](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/51503059522) passed.
- [x] Strengthen Teacher, Student and Parent browser accessibility checks: verify visible links have accessible names, reject positive `tabindex`, and confirm keyboard focus has a visible outline or shadow; full CI run [51616508059](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/51616508059) passed.
- [x] Add Worker + local D1 cross-role authorization tests: Teacher cannot read Student/Parent data, Student cannot read Teacher/Parent data, and Parent cannot read Teacher/Student data; full CI run [51616604484](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/51616604484) passed.
- [x] Add Student profile isolation coverage (a Student can read only their own profile) and immediate session revocation when a Teacher or Student account is deactivated; full source regression, Worker + local D1 integration, Admin browser, role portal browser, and screenshot CI run [51625625047](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/51625625047) passed.
- [x] Give the Parent Fee Overview table an accessible name and explicit column-scoped headers; mocked Chromium asserted all eight headers; full CI run `51757653035` passed.
- [x] Fix the existing Parent fee-table source regression assertion to accept `scope="col"` attributes while still requiring the Action header; corrected in commits `870bdd55aa81b0e29ec7b7e738b5937823c3dcd1` and `0d005d45ffeb57b12aeabd9e1a463a327fbe3b82`; full CI run `51757653035` passed.
- [ ] Complete detailed accessibility, reduced-motion behavior, keyboard navigation and touch-device review across Teacher, Student and Parent portals.
- [x] Add dedicated Shared Login accessibility regression coverage: explicit input labels, one main landmark/primary heading, live status announcements, keyboard focus order/visibility, failed-login focus recovery, 320–1440px overflow checks and reduced-motion behavior. Final full Portal CI run [52486335711](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52486335711) passed all jobs, including this test.
- [x] Verify actual keyboard Tab-sequence traversal and computed reduced-motion behavior (logo animation, button transitions, and smooth scrolling) in Teacher/Student/Parent Chromium checks; test commits `39d02b163d2e2e48f626e4384e2f40d7d1f927c8` and `bede3a45063d60e393786ba8297171b7cc2fc000`; full CI run `51757653035` passed.
- [x] Re-run role browser suite after the dashboard Refresh-button timing race; added an explicit enabled-state wait in commit `29204e3d68cc49d1ab3a22f22d53e807d862691e`; full CI run `51757653035` passed.
- [x] Tighten the Tab traversal assertion to count the already-focused first control as the first visited stop; test commit `54d764e572cbe483967ee781c91fcca988f2f36d`; full CI run `51757653035` passed.
- [x] Fix reduced-motion browser check for the Parent receipt page by safely selecting an available portal logo; test commit `91305517fed39cdf1c5d5e9534bd7f134f843b04`; full CI run `51757653035` passed.
- [x] Complete source/integration-test cross-role review for Teacher, Student, Parent and Admin API groups; each role is denied access to the other roles' protected routes. Admin-to-Teacher/Student/Parent denial regression added in `7f23f87`; full Portal CI run [52559874286](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52559874286) passed all 12 steps. Hosted staging verification with school-approved synthetic accounts remains pending.
- [x] Verify immediate `GET /api/auth/me` session revocation when a Parent account is deactivated; regression test commit `660fa71f89945fcfb6607fc4196141e25032a8df`, full CI run [51742111072](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/51742111072) passed.
- [x] Strengthen Teacher/Student/Parent browser accessibility checks with exactly one visible main landmark and a non-empty document title; test commit `825e21b5688a7c888ea2a8c24b2cf6c681d94d1b`, full CI run [51743662818](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/51743662818) passed.
- [x] Expand authenticated Student/Parent cross-role denial coverage across all Admin, Teacher, and opposite-role API groups; full CI run [51718323995](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/51718323995) passed.
- [x] Expand authenticated Teacher cross-role denial coverage across all Admin, Student, and Parent API groups; full CI run [51721402660](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/51721402660) passed.
- [x] Extend Student/Teacher/Parent cross-role denial tests to Admin and Parent receipt endpoints; test commit `336e171337ce47b15e31d2d32c2542d1b453bc9b`; full source regression, Worker + local D1 integration, mocked Admin browser, shared Login/role browser, and screenshot-artifact CI run [51741862846](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/51741862846) passed.


## Phase 4 — Academic & Student Administration
**Status: In progress — secure Excel preview/import workflow implemented; bulk account creation and reporting enhancements remain**
- [x] Add Admin-only .xlsx upload with file-type and size validation.
- [x] Parse student worksheets with shared/inline strings and reject unsafe XML declarations and malformed workbooks.
- [x] Preview rows with required-field validation, active class/section mapping, admission-number duplicate detection, and row-level error details.
- [x] Persist import batches and row validation results; provide paginated import history and downloadable CSV error reports.
- [x] Commit only fresh, fully validated previews; re-check class/section state and duplicates before atomic import, and prevent repeat commits.
- [x] Add Worker + local D1 coverage for preview, duplicate detection, stale/expired preview rejection, error reports, and one-time commit.
- [x] Add Admin Excel Import stepper, dropzone, preview table, validation summary, commit confirmation, and import history UI.
- [x] Add optional Admin-controlled Student login creation during import, one-time credential handoff, mandatory first-login password change, and Admin account-directory visibility; Worker + local D1 integration test passed in run `51712928484`.
- [x] Verify the complete Admin Excel import browser journey (file selection, valid preview, optional login creation, one-time credential display, successful completion step, and import-history credential secrecy); full source, Worker + local D1, Admin browser, shared Login/role portal browser, and screenshot-artifact CI run `51717427468` passed.
- [x] Extend Excel Import browser regression coverage for invalid-row commit blocking and the 20-account-per-import guard; full source, Worker + local D1, Admin browser, shared Login/role portal browser, and screenshot-artifact CI run `51717593107` passed.
- [ ] Add student academic results/reports and document generation after school requirements are defined.


## Phase 5 — Fees Management
**Status: In progress — Admin fee register and Cashfree checkout scaffold implemented; authorized Test Mode verification and school approvals remain**
- [x] Use the existing fee type schema for regular/monthly, registration, trip and manual extra charges.
- [x] Add Admin fee register API with class/year/status/search filters and paid/outstanding balance calculation.
- [x] Add class/section-wide bulk charge creation for up to 500 active students, with amount/date validation and audit logging.
- [x] Prevent duplicate fee charges for the same student, fee type, title, academic year and period.
- [x] Add audited manual payment recording, outstanding-balance enforcement and unique receipt numbers.
- [x] Add Admin Fees workspace for bulk charge creation, fee register, filters and manual receipt entry.
- [x] Add Parent read-only fee overview restricted to active children linked to the authenticated guardian.
- [x] Verify fee creation, duplicate prevention, partial/full payments, receipt IDs and parent privacy in Worker + local D1 CI: 92 source tests and 24 Worker + local D1 integration tests passed in run `51381160872`.
- [x] Verify Admin Fees workspace in mocked Chromium, including bulk charge creation and manual receipt entry in the browser suite (run `51376563584`).
- [x] Verify Parent fee overview in mocked Chromium at desktop width as part of the role portal browser suite (run `51381160872`).
- [x] Verify Parent dashboard and fee overview layouts without page-level horizontal overflow at tablet/mobile/narrow-mobile widths as part of role browser checks in run `51388613130`.
- [x] Verify Admin payment-history dialog at mobile width as part of Admin browser checks in run `51388613130`.
- [ ] Verify the full Admin Fees register at tablet/mobile widths and exercise the actual print dialog. Responsive table and mocked print-trigger assertions are now in CI; real operating-system print dialog still requires a manual browser check.
- [x] Add an Admin-only receipt lookup API, payment-to-receipt link and printable school-branded fee receipt page.
- [x] Add Admin-only per-charge payment history with receipt links and scoped history lookup.
- [x] Add responsive Admin Fees register checks at 768/390/360px and verify the printable receipt button invokes the browser print action; CI run [51503059522](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/51503059522) passed.
- [x] Select Cashfree Standard Checkout as the initial provider integration target and verify the official order → checkout → server signature → captured-status/webhook flow; school account/fee approval remains required.
- [x] Add Parent Pay now UI, server-calculated outstanding-balance order creation, parent/guardian ownership checks, same-origin CSRF, server-side HMAC verification plus provider-side captured/amount/order validation, payment audit record, signed webhook handling and event-ID deduplication.
- [x] Add development migration indexes and document required Worker secrets/webhook setup; no credentials are stored in the repository.
- [x] Make unprocessed webhook event IDs retryable; only mark a webhook duplicate after its processed timestamp is set.
- [x] Keep a Cashfree order reusable after an individual failed payment attempt, and refuse checkout reuse when its saved amount no longer matches the current outstanding balance.
- [ ] Run Cashfree Test Mode end-to-end with school-authorized Test Mode keys; verify successful, failed, dismissed, duplicate webhook and interrupted-payment paths. (Blocked until authorized Test Mode credentials are supplied.)
- [x] Extend the Admin printable receipt to include verified Cashfree payments and show the provider reference; automated print-button and responsive-layout assertions passed in CI run [51503059522](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/51503059522).
- [x] Add a Parent-authorized receipt endpoint scoped to the guardian's active linked children; receipt page selects the correct Admin/Parent route after session validation.
- [x] Verify Parent receipt ownership in Worker + local D1: linked parent can read a successful child receipt; after unlinking the child, receipt access returns 404 and the fee list is empty. Also verify Parent Cashfree checkout and payment verification reject requests without CSRF (full CI run [51618635436](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/51618635436) passed).
- [x] Add Parent Chromium flow coverage for Pay now (mocked Cashfree checkout + verify) and linked-child online receipt viewing; GitHub Actions run `51490947834` passed.
- [ ] Add Admin refund initiation/status workflow and verify provider refund webhooks.
- [ ] Research and approve actual gateway fees, taxes, settlement schedule and final parent-facing fee treatment with the school before Live Mode.


## Phase 6 — Security, Reliability & Quality
**Status: In progress**
- [x] Role-based access controls, PBKDF2 password hashing, Secure/HttpOnly session cookies, session expiry/revocation, and persistent D1 login lockout (5 failed attempts per username/IP within 15 minutes; 15-minute lock). Baseline tests passed in run `51383749472`.
- [x] Same-origin CSRF validation for protected writes and baseline security headers (CSP, frame/content-type protections, referrer policy, and no-store API responses).
- [x] Add unauthenticated-access regression coverage for 25 protected authentication, Teacher, Student, Parent, and Admin API requests (including the intentionally idempotent unauthenticated logout response); full Source Regression, Worker + local D1, Admin browser, and role portal CI passed in run [51620536386](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/51620536386).
- [x] Extend Parent payment security regression coverage: checkout and verification endpoints reject missing CSRF tokens; full source, Worker/D1, Admin browser and role portal CI passed in run [51618635436](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/51618635436).
- [x] Record and verify audit events for bootstrap, account create/update, student create/update, class-section create/update, teacher assignment create/deactivate, import preview/commit, fee charge creation, and manual fee payment.
- [x] Add a paginated Admin-only read API for audit events with optional action/entity filters; it returns safe event metadata and excludes credential/session hashes (CI run `51484739062` passed).
- [x] Add `school-portal/BACKUP_AND_RECOVERY.md` with approval-gated D1 export, checksum, isolated restore-drill and recovery steps. No production export or restore drill has been run.
- [x] Make D1 login-failure counting atomic under concurrent requests; sequential and concurrent lockout tests passed in run `51389071987`.
- [x] Existing source regression, Worker + local D1 integration tests, mocked Admin browser checks, shared Login/role portal browser checks, new audit API tests, and added 768/390/360px plus reduced-motion role-browser assertions passed in run `51484739062`.
- [x] Build a read-only Admin dashboard Audit Log viewer with action/entity filters for recorded event types, safe escaped metadata rendering, pagination, loading/error states and refresh.
- [x] Verify the Audit Log viewer, safe details rendering and Previous/Next pagination in the mocked Admin browser suite; run `51487898571` passed. The expanded action/entity filter choices also passed source regression in run `51487971658`.
- [x] Harden malformed cookie parsing: ignore invalid percent-encoded cookie values rather than allowing `decodeURIComponent` to throw; Worker + local D1 regression verifies malformed session/CSRF cookies return 401 rather than 500 (implementation `d4a15285d701fdfe2cca96b6881a548e484e345a`, test `96f048661411720e1a955fc2718c795b8c058212`; CI run `51758854949` passed).
- [ ] Agree a school-approved audit-log retention policy; no automatic deletion is enabled.
- [x] Add source regression coverage for explicit allowed-method guards on Parent payment, Cashfree webhook, Parent receipt, Admin teacher-assignment and GET-only role API routes; test commit `1e461d244d9e7f43379205f24a8c3f652095da55`; full source regression, Worker + local D1 integration, mocked Admin browser, shared Login/role browser and visual-artifact CI run [51759193257](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/51759193257) passed.
- [x] Add source regression coverage for `__Host-` session/CSRF cookie security attributes, login cookie issuance, and logout origin/CSRF validation, session revocation, and cookie clearing; test commit `3c2d196671c4f3eea5fc89c0ad176fa8f251183f`; full source regression, Worker + local D1 integration, mocked Admin browser, shared Login/role browser and visual-artifact CI run [51759665504](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/51759665504) passed.
- [x] Add source regression coverage for password-change same-origin/CSRF checks, current-password reauthentication, 12–256 character length policy, password hashing, and revocation of other sessions while preserving the current session; test commit `7ceebd5f5c2aa00766b684810ab1d628ec31b36b`; full CI run [51759879063](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/51759879063) passed.
- [x] Add source regression coverage for JSON-only request parsing and the 16 KiB request-body limit, including fail-closed handling in Login/Bootstrap/Password Change; corrected the regression-test syntax in commit `6c19d378124e15972fb2b202319ba1149b075b11`; full Portal CI run [51771445089](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/51771445089) passed source regression, Worker + local D1 integration, mocked Admin browser, shared Login/role browser, and visual-artifact upload.
- [x] Admin Profile security regression tests: verify GET exposes only the active administrator username and no credential/session/CSRF hashes; verify username PATCH requires same-origin CSRF and current-password reauthentication, checks uniqueness, updates the username, and records an audit event. The first CI run `51773901713` exposed a test-scope false positive; corrected the GET-only assertion in commit `ead95747defe19ca6577c29beac5c5672d51db23`. Full source regression, Worker + local D1 integration, mocked Admin browser, shared Login/role browser, and visual-artifact CI run [51774225507](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/51774225507) passed all 11 steps.
- [x] Expand Admin bootstrap negative-path Worker + local D1 tests: GET method rejection (405/Allow), invalid setup secret (403), and invalid username/short password (400), each verified not to create an Admin account. Full CI run [52482846401](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52482846401) passed all 11 steps: source regression, Worker + D1, mocked Admin browser, shared Login/role browser, and visual-artifact upload.
- [ ] Add Admin bootstrap success-response secrecy assertions: response must contain only success/message, stored password must be a non-plaintext hash, and audit details must exclude both password and setup secret; regression commit `57f5037cb8ee845899b3f62bf2d5c5e7dc0f7124` is awaiting CI.
- [x] Add D1 migration integration assertions for required payment-provider indexes, removal of the legacy Razorpay open-order index, and a clean `PRAGMA foreign_key_check`; CI #514 passed (run `52661853857`).
- [x] Add Cashfree webhook regressions proving amount-mismatched, pending, and failed events never mark a payment successful or issue a receipt; CI #515 passed (run `52662078014`).
- [x] Student archive account-lifecycle hardening: when an archived student has a linked Student login, deactivate that user and revoke all active sessions in the same D1 batch. Reactivating the student record must not silently reactivate the login; an Admin must explicitly reactivate the account. Integration coverage checks stored session revocation, fresh-login rejection, old-session rejection, and continued login block after student reactivation. Implementation `92eb862` / regression `f87b81b`; full Portal CI run [52483427103](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52483427103) passed.
- [x] Shared Login accessibility regression: labels, landmark/title, status announcements, autofocus/keyboard focus order, failed-login focus recovery, 320–1440px overflow and reduced-motion behavior. Test-only expectation fixes were made for programmatic autofocus and the actual box-shadow focus ring; full Portal CI run [52486335711](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52486335711) passed all jobs.
- [x] Add recursive response-schema guards proving Student profile, Teacher assignments, and Parent children APIs never expose password hashes, temporary passwords, session tokens/IDs, CSRF tokens/hashes, or setup secrets; test commit `968cd9c`; full Portal CI run [52487171000](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52487171000) passed.
- [x] Harden JSON request media-type parsing to accept only exact `application/json` (with optional parameters), rejecting deceptive types such as `application/jsonp` and `text/application/json`; tests also confirm valid charset parameters, malformed JSON rejection, and oversized-body rejection. Full Portal CI run [52487587699](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52487587699) passed all 11 main steps, including Worker + local D1 and all Chromium browser suites.
- [x] Add live Worker + D1 authentication security regression coverage for login same-origin enforcement, JSON/content-size validation, hardened `__Host-` session/CSRF cookie attributes, and proof that only token hashes are persisted. Initial CI exposed test-order and cookie-assertion issues; corrected by reusing the established login session and exact cookie attribute checks. Full Portal CI run [52487171000](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52487171000) passed.
- [x] Add Worker + D1 integration coverage for password-change session scope: current session remains valid, all other active sessions are revoked, old credentials stop working, and the new credential works. Full Portal CI run [52487501155](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52487501155) passed all 11 main steps.
- [x] Extend Teacher/Student/Parent browser responsive checks to 320px narrow mobile and 1440px desktop (in addition to 768/390/360px), including dashboard and login-panel overflow; verified in successful full Portal CI run [52486335711](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52486335711).
- [x] Verify keyboard focus order and visible focus indicators on Teacher, Student, and Parent login forms (username → password → submit) as well as their authenticated dashboards; verified in successful full Portal CI run [52486335711](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52486335711).
- [ ] Cross-device, accessibility, and performance review on actual devices.

## Phase 7 — Preview & Final Verification
**Status: Public and Portal browser CI passed; hosted preview URL and physical-device review remain pending**
- [ ] Confirm exact working preview URL (no active Codespaces port-forward URL verified; Vercel build-rate-limit status prevents its preview; Cloudflare deployment access is not available in this workflow. No deployment made).
- [x] Latest public website browser suite passed after compact-tablet search test correction: run `51712719750` on commit `d815920f1f4d88adde71da017b078cec24d4cb37`.
- [x] Add authenticated Admin deep-link browser coverage for Students, Fees, and Accounts; verify tab restoration after sign-in and URL hash retention (test commit `dba79d47e48c87a250dde6fb629a309130f6efac`; full Portal CI run `51712928484` passed).
- [x] Full Portal CI passed on commit `dba79d47e48c87a250dde6fb629a309130f6efac`, run `51712928484`: source regression, Worker + local D1 integration, mocked Admin browser smoke, Admin Students/Fees/Accounts deep links, shared Login, Teacher/Student/Parent flows, wrong-role isolation, forced password change, logout, and Admin visual artifact upload. Uploaded non-expired artifact `admin-portal-visual-regression` (5.26 MB) from the successful run.
- [x] Strengthen the unified preview-hub browser test to verify all 13 destinations actually render non-empty iframe documents and the preview hub/frame fit 1440, 768, 390, and 360px widths without horizontal overflow; public browser CI run `51713233937` passed.
- [x] Earlier baseline: all five public pages passed 20/20 Chromium page-viewport checks in run `51120415509`; mocked Admin/Login and Teacher/Student/Parent portal flows passed in run `51498853849`. These are historical baselines, not proof that the latest browser suite passes.
- [x] Automated responsive checks passed for public pages and role portals at 1440/768/390/360px; role-browser checks include wrong-role isolation. [ ] Physical-device review and deeper accessibility/security review remain pending.
- [x] Prepare release checklist and report unresolved issues in `RELEASE_CHECKLIST.md`; production readiness remains blocked by the explicit school approvals, sandbox credentials, physical-device review, and final release sign-off listed there.


- [x] Add a structured manual staging verification record to `RELEASE_CHECKLIST.md`: Android phone/tablet touch, orientation, text scaling, role access, reduced-motion and slow-network checks; Cashfree Sandbox success/failure/dismissal/retry/duplicate/invalid-signature/mismatch/receipt-ownership matrix; and reviewer sign-off fields. Documentation only; no device or provider test is claimed complete.

## Phase 8 — Production Launch
**Status: Blocked pending explicit approval**
- [ ] Production backup and rollback plan.
- [ ] Review and approve database migrations.
- [ ] Deploy only after explicit approval.
- [ ] Verify live domain and production workflows.


### Payment gateway provider correction — Cashfree
- [x] Replace the Parent Portal checkout, server-side order creation, order verification, webhook signature validation, receipt provider metadata, and duplicate-order constraint with Cashfree Hosted Checkout.
- [x] Add `school-portal/CASHFREE_SANDBOX_RUNBOOK.md` with Sandbox-only configuration rules, secure secret handling, webhook endpoint, parent-ownership and payment-state test matrix, and explicit Live Mode exit restrictions (documentation committed; no credentials configured and no provider E2E test claimed).
- [x] Add Worker/D1 webhook regression tests for invalid signatures, invalid calendar-version headers, processed-event deduplication, and a successful signed INR payment with exact order/amount matching; verify one receipt/audit entry and no duplicate audit on redelivery. Full Portal CI run [52560899323](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52560899323) passed all 12 steps on commit `aba215d`.
- [x] Verify the webhook endpoint fails closed with HTTP 503 when the Cashfree secret is not configured; full Portal CI run [52561107323](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52561107323) passed all 12 steps on commit `e4db6a2`.
- [x] Verify runbook/README branch state with CI run [51500536515](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/51500536515): source regression, Worker + local D1 integration, Admin browser, role portal browser, and screenshot artifact steps all passed.
- [x] Expand Cashfree source regression coverage for sandbox-only endpoint selection, missing credentials, parent ownership, INR/exact-amount verification, webhook signature metadata, and pending-state-only updates; full CI run [51500955670](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/51500955670) passed all source, Worker/D1, Admin browser, and role browser checks.
- [ ] Configure Cashfree Sandbox credentials and webhook URL; run sandbox successful/failed/dismissed/retry scenarios and receipt verification.
- [ ] School approval, Cashfree KYC, settlement account confirmation, and explicit authorization required before any production-mode activation. No live payments enabled.

## Full Website Preview Hub — In Progress
- [x] Add a single responsive preview hub at `upgrade-preview/preview.html` linking Home, About, Admissions, Gallery, Contact, shared Login, Admin, Teacher, Student, and Parent pages.
- [x] Add Desktop, Tablet, and Mobile preview-frame controls plus direct-open links for each selected page.
- [x] Explain that secure role dashboards still require valid school authentication and a configured Worker/API; the hub does not bypass access controls.
- [x] Add a Playwright regression test for all thirteen destinations and three responsive modes; wire it into the public website browser workflow. Include direct Admin Student, Fees, and Accounts deep links.
- [x] Add URL-hash navigation to Admin Students, Fees, and Accounts tabs; restore the requested tab after successful Admin sign-in while preserving role authentication.
- [x] Extend mocked Admin Chromium coverage to open direct Students, Fees, and Accounts deep links and verify the authenticated dashboard restores the requested tab and retains the URL hash; CI result pending.
- [x] Latest portal CI run `51711110094` passed, including Admin tab deep-link restoration after login.
- [x] Diagnose latest public-browser failure: tablet-width search control is intentionally hidden, but the test attempted to click it. Updated `upgrade-preview/tests/browser-check.cjs` to exercise search only when visible and validate compact-tablet behavior otherwise (commit `d815920f1f4d88adde71da017b078cec24d4cb37`).
- [x] Re-run and pass the public-browser workflow with the compact-tablet search correction; inspect the successful run summary and confirm the browser report/screenshots artifact uploaded (run `51713233937`, commit `2b43c6bdf06c6268f7dcb27af75ee1be7f62c70e`). Hosted preview URL, authenticated hosted E2E, and physical-device review remain pending.
- [x] Account deactivation hardening: revoke every active session in the same account-update batch, verify stored `revoked_at` values, and prove reactivation cannot revive a prior session. Implementation commit `4ed0f3a`; integration regression commit `ff50561`; full Portal CI run [52483427103](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52483427103) passed.


## Portal API authorization and data-isolation audit — 2026-12-29
**Status: Source and existing integration-test audit complete; no code defect confirmed in the reviewed routes.**
- [x] Map the API dispatch table and identify public/setup, authenticated role, Admin, Parent payment, and Cashfree webhook route groups.
- [x] Confirm role gates are applied in Teacher, Student, Parent and Admin handlers; role APIs reject unauthenticated sessions and wrong-role callers in the Worker/D1 integration suite.
- [x] Confirm Teacher assignments are queried through the authenticated teacher profile and active assignments only; integration tests verify the teacher cannot see another teacher's assignments.
- [x] Confirm Student profile lookup is bound to the authenticated user ID, not a caller-supplied student ID.
- [x] Confirm Parent children/fees/receipts are bound to the authenticated guardian's student links; integration tests verify a second family cannot read another family's child or receipt and that unlinking removes receipt access.
- [x] Confirm Admin endpoints share the Admin role gate; state-changing routes use CSRF checks, and account deactivation/session revocation has separate regression coverage.
- [x] Confirm Cashfree webhook is a separate provider-signature-verified path, not a browser role route; parent checkout/verification/receipt handlers require Parent authentication and ownership checks.
- [x] Confirm Student, Teacher and Parent response regression checks reject credential-bearing fields.
- [x] Add explicit 405/Allow handling for static health/auth/role/payment/webhook routes and Admin import/receipt handlers; add Worker/D1 regression cases for unsupported methods. Full Portal CI run [52559108100](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52559108100) passed all 12 steps on commit `2b4652d`; the expanded Admin + Parent method matrix then passed all 12 steps in run [52559561232](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52559561232) on commit `5f0fd54` (including the Parent checkout/verify/receipt cases from `35d593b`). Added an Admin-to-Teacher/Student/Parent denial regression in `7f23f87`; CI pending.
- [x] Complete the Admin method/path matrix across profile, audit, fees/charge/payment history, fee receipts, teacher assignments, accounts, students, class sections and nested resource paths; include Parent checkout/verify/receipt and static auth/role/webhook routes. Worker/D1 + browser CI run [52560055767](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52560055767) passed all 12 steps on commit `87e52f3`; wrong methods return 405 with the expected `Allow` header. Hosted staging role-isolation remains pending.
- [ ] Repeat the matrix against an authenticated hosted staging Worker with school-approved synthetic accounts; no hosted staging or real school records were accessed in this audit.
- [ ] Keep physical-device and provider Sandbox tests in the manual staging checklist; this source audit does not complete them.


## Admin bootstrap fail-closed regression — 2026-12-30
**Status: Completed in source + Worker/D1 CI.**
- [x] Add an integration regression proving Admin bootstrap returns 503 when `ADMIN_BOOTSTRAP_TOKEN` is absent or shorter than the required 32 characters.
- [x] Verify neither invalid configuration path creates an Admin account.
- [x] Full Portal CI run [52658940480](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52658940480) passed all 12 workflow steps on commit `cc74798721e3d054d89f4389af44be9e8c64539f`.
- [ ] Verify the authorized initial Admin setup and removal/rotation of the bootstrap secret in a controlled staging environment; do not use production credentials for this check.


## Branded fee receipt polish — 2026-12-30
- [x] Confirm Parent and Admin can access the same role-scoped successful-payment receipt endpoint; Parent receipt access remains linked-child scoped.
- [x] Polish the shared receipt with the school logo, verified-payment indicator, school address/contact line, receipt number, student and fee details, Cashfree/manual payment reference, responsive layout and A4 print styling.
- [x] Correct the receipt return link by role: Parent returns to Parent Portal; Admin returns to Admin dashboard.
- [x] Add source regression assertions for the logo, verified indicator, role-aware return link, contact line and A4 print rule.
- [x] Full Portal CI passed for the branded receipt and print-layout changes: [run #510](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52659878239) and [run #511](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52659888928). Physical-device print/PDF review remains part of staging QA.


## Security operations runbook — 2026-12-30
- [x] Add `school-portal/OPERATIONS_SECURITY_RUNBOOK.md` covering one-time Admin bootstrap, account/access reviews, audit-log handling, backup/restore rehearsal, Cashfree Sandbox operations, incident response, and release gates.
- [x] Explicitly prohibit automatic audit-log deletion until the school owner approves a retention period and archive/deletion procedure.
- [ ] School owner to approve the audit-log retention period, backup schedule/recovery objectives, operational owner, and production release gates.
- [ ] Complete staging bootstrap/secret rotation, isolated backup-restore rehearsal, role-account review, and Cashfree Sandbox scenarios before any production approval.

- [x] Add D1 regression proving Cashfree provider payment references cannot be reused across fee records; corrected the test fixture to use a unique generated provider reference. Portal CI run [#517](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52662712293) passed all 12 workflow steps on commit `97ffa341971a04b257caf4293903d4c0d1de31a1`.


## Cashfree provider-reference uniqueness regression — 2026-12-30
**Status: Completed in source + Worker/D1 + browser CI.**
- [x] Verify a Cashfree provider payment reference cannot be assigned to two fee-payment records; the second update is rejected and its payment remains unverified with no receipt.
- [x] Correct the initial test-fixture collision by generating a unique provider reference; no product-code defect was found in the failed fixture run.
- [x] Full Portal CI run [#517](https://github.com/kalyanprasadnigam/kprosevalleyschool/actions/runs/52662712293) passed all 12 workflow steps on commit `97ffa341971a04b257caf4293903d4c0d1de31a1`, including source regression, Worker + local D1 integration, mocked Admin browser, shared Login/role browser, accessibility/reduced-motion checks, and visual artifact upload.
- [ ] Complete school-authorized Cashfree Sandbox end-to-end scenarios; automated local tests do not replace provider Sandbox verification.

## Adaptive Admin workspace — mobile progressive disclosure — 2026-12-30
**Status: Implemented on `website-premium-upgrade`; browser CI verification pending.**
- [x] Keep the four frequent Admin workflows (Students, Classes & Sections, Accounts & Teachers, Fees) prominent on narrow phone screens.
- [x] Move less-frequent Excel Import, Profile Settings and Audit Log tabs behind a mobile-only “More tools” disclosure; all tools remain available without changing role permissions or data access.
- [x] Automatically open the advanced-tools disclosure when an advanced tab is activated (including a tab selected from a saved URL hash); selecting a primary tab collapses the disclosure.
- [x] Keep desktop and tablet navigation unchanged; the disclosure control is hidden outside the phone breakpoint.
- [x] Preserve keyboard navigation by cycling only through currently visible Admin tabs.
- [x] Add Playwright regression checks for the mobile primary/advanced split, opening advanced tools, activating Audit Log, and returning to the primary workspace when the disclosure is closed.
- [ ] Run the updated Admin browser, Worker/D1, role portal, accessibility and visual artifact workflow on the final branch commit; fix any failures.
- [ ] Verify the same workflows on a physical Android phone and tablet during staging QA.
