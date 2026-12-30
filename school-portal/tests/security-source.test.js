import test from "node:test";
import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { Script } from "node:vm";

const source = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const adminPage = await readFile(new URL("../admin.html", import.meta.url), "utf8");
const teacherPage = await readFile(new URL("../teacher.html", import.meta.url), "utf8");
const studentPage = await readFile(new URL("../student.html", import.meta.url), "utf8");
const parentPage = await readFile(new URL("../parent.html", import.meta.url), "utf8");
const receiptPage = await readFile(new URL("../receipt.html", import.meta.url), "utf8");
const teacherScript = teacherPage.slice(teacherPage.indexOf("<script>") + 8, teacherPage.indexOf("</script>"));

test("Admin dashboard rejects non-Admin credentials before showing its workspace", () => {
  assert.ok(adminPage.includes('d.user?.role!=="admin"'));
  assert.ok(adminPage.includes("Administrator accounts"));
});

test("admin writes require same-origin CSRF validation", () => {
  assert.match(source, /async function requireAdmin\(request, env\)[\s\S]*?request\.method !== "GET"[\s\S]*?requireCsrf\(request, session\)/);
});

test("admin APIs reject non-admin sessions", () => {
  assert.match(source, /session\.role !== "admin"[\s\S]*?Administrator access required/);
});

test("admin APIs block sessions that must change password", () => {
  assert.match(source, /session\.must_change_password[\s\S]*?Change your password before using administrator features/);
});

test("bootstrap endpoint checks origin and a sufficiently long secret", () => {
  assert.match(source, /async function handleBootstrapAdmin[\s\S]*?isSameOrigin\(request\)[\s\S]*?ADMIN_BOOTSTRAP_TOKEN\.length < 32/);
});

test("bootstrap admin insert is conditional and checks affected rows", () => {
  assert.ok(source.includes("INSERT INTO users (id, username, password_hash, role, must_change_password) SELECT ?, ?, ?, 'admin', 0 WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin')"));
  assert.match(source, /created\.meta\?\.changes[\s\S]*?!== 1/);
});

test("class and student API routes dispatch to their handlers", () => {
  assert.match(source, /url\.pathname === "\/api\/admin\/class-sections" \|\| url\.pathname\.startsWith\("\/api\/admin\/class-sections\/"\)\) return await handleAdminClassSections\(request, env\)/);
  assert.match(source, /url\.pathname === "\/api\/admin\/students"\) return await handleAdminStudents\(request, env\)/);
  assert.match(source, /url\.pathname\.startsWith\("\/api\/admin\/students\/"\)\) return await handleAdminStudents\(request, env\)/);
});

test("student updates validate ISO admission dates", () => {
  assert.ok(source.includes("Admission date must use YYYY-MM-DD."));
});

test("login failure counter uses one atomic D1 upsert to avoid lost concurrent increments", () => {
  const limiter = source.slice(source.indexOf("async function recordLoginFailure"), source.indexOf("async function handleLogin"));
  assert.ok(limiter.includes("INSERT INTO login_attempts"));
  assert.ok(limiter.includes("ON CONFLICT(identifier_hash) DO UPDATE SET"));
  assert.ok(limiter.includes("login_attempts.failed_count + 1"));
  assert.doesNotMatch(limiter, /SELECT failed_count/);
});

test("audit log read API is Admin-only, paginated and excludes credential/session fields", () => {
  assert.match(source, /async function handleAdminAuditLogs\(request, env\)[\s\S]*?requireAdmin\(request, env\)[\s\S]*?LIMIT \? OFFSET \?/);
  assert.match(source, /url\.pathname === "\/api\/admin\/audit-logs"[\s\S]*?handleAdminAuditLogs/);
  const handler = source.slice(source.indexOf("async function handleAdminAuditLogs"), source.indexOf("async function handleAdminFees"));
  assert.doesNotMatch(handler, /password_hash|token_hash|csrf_token|CF-Connecting-IP/i);
});

test("API responses include baseline security headers", () => {
  for (const header of ["x-content-type-options", "x-frame-options", "content-security-policy", "referrer-policy", "cache-control"]) {
    assert.ok(source.includes(`"${header}"`), `Missing security header: ${header}`);
  }
});

test("student pagination reports whether another page exists", () => {
  assert.match(source, /limit \+ 1, offset/);
  assert.match(source, /const hasMore = results\.length > limit/);
  assert.match(source, /students: results\.slice\(0, limit\), limit, offset, hasMore/);
});

test("student register API validates and applies active/archive status filtering", () => {
  assert.match(source, /\["all", "active", "archived"\]\.includes\(status\)/);
  assert.match(source, /const activeOnly = status === "active" \? 1 : status === "archived" \? 0 : null/);
  assert.match(source, /s\.is_active = \?/);
  assert.match(source, /activeOnly, activeOnly, limit \+ 1, offset/);
});

test("Teacher assignment refresh announces status and ignores stale responses", () => {
  assert.ok(adminPage.includes("let teacherAssignmentLoadRequest=0"));
  assert.ok(adminPage.includes("const request=++teacherAssignmentLoadRequest"));
  assert.ok(adminPage.includes('$("assignmentMsg").textContent="Loading teacher assignments…"'));
  assert.ok(adminPage.includes("if(request!==teacherAssignmentLoadRequest)return"));
  assert.ok(adminPage.includes("Teacher assignments could not be loaded. Select Refresh to retry."));
  assert.ok(adminPage.includes("Could not load teacher assignments. Select Refresh to try again."));
});

test("Admin account refresh announces loading and ignores stale responses", () => {
  assert.ok(adminPage.includes("let accountLoadRequest=0"));
  assert.ok(adminPage.includes("const request=++accountLoadRequest"));
  assert.ok(adminPage.includes('$("accountListSummary").textContent="Loading login accounts…"'));
  assert.ok(adminPage.includes("if(request!==accountLoadRequest)return"));
  assert.ok(adminPage.includes("Account loading failed. Select Refresh to retry."));
  assert.ok(adminPage.includes("Could not load accounts. Select Refresh to try again."));
});

test("Student Register announces loading and invalidates stale search responses", () => {
  assert.match(adminPage, /id="pageInfo" role="status" aria-live="polite" aria-atomic="true"/);
  assert.ok(adminPage.includes('$("pageInfo").textContent="Loading student records…"'));
  assert.ok(adminPage.includes('$("search").addEventListener("input",()=>{++studentRequestId;$("pageInfo").textContent="Updating student results…"'));
  assert.ok(adminPage.includes("No student records match these filters. Try changing filters or Clear filters."));
});

test("Student Register clear filters resets search, class, status and pagination", () => {
  assert.match(adminPage, /id="clearStudentFilters"[^>]*>Clear filters<\/button>/);
  assert.ok(adminPage.includes('$("clearStudentFilters").addEventListener("click",()=>{clearTimeout(timer);$("search").value="";$("filterClass").value="";$("filterStatus").value="all";$("search").focus();loadStudents(true)})'));
});

test("Student Management exposes an accessible status filter and resets pagination on change", () => {
  assert.match(adminPage, /id="filterStatus" aria-label="Filter student status"/);
  assert.ok(adminPage.includes('q.set("status",$("filterStatus").value)'));
  assert.ok(adminPage.includes('$("filterStatus").addEventListener("change",()=>loadStudents(true))'));
});

test("class section updates are admin-only and validate fields", () => {
  assert.match(source, /if \(request\.method === "PATCH"\)[\s\S]*?className\.length > 40[\s\S]*?sectionName\.length > 20[\s\S]*?academicYear/);
});

test("class section archive is blocked while active students remain", () => {
  assert.match(source, /SELECT COUNT\(\*\) AS total FROM students WHERE class_section_id = \? AND is_active = 1/);
  assert.match(source, /Move active students to another class\/section before archiving/);
});

test("class section changes are recorded in audit log", () => {
  assert.match(source, /'class_section\.update', 'class_section'/);
});


test("Admin dashboard exposes an Excel import tab and preview table", () => {
  assert.ok(adminPage.includes('data-tab="import"'));
  assert.ok(adminPage.includes('id="importFile"'));
  assert.ok(adminPage.includes('id="importRows"'));
  assert.ok(adminPage.includes('Upload & preview'));
  assert.ok(adminPage.includes('id="importHistoryRows"'));
  assert.ok(adminPage.includes('loadImportHistory()'));
  assert.ok(adminPage.includes('errors.csv'));
});

test("Admin dashboard sends XLSX as FormData and only enables commit for valid rows", () => {
  assert.ok(adminPage.includes('form.append("file",file)'));
  assert.ok(adminPage.includes('importPreview.summary.invalidRows!==0'));
  assert.ok(adminPage.includes('/admin/students/import/commit'));
});

test("Import History UI paginates with the API offset and hasMore contract", () => {
  assert.ok(adminPage.includes('id="importHistoryPrev"'));
  assert.ok(adminPage.includes('id="importHistoryNext"'));
  assert.ok(adminPage.includes('id="importHistoryPage" aria-live="polite"'));
  assert.ok(adminPage.includes('PAGE_SIZE=50,IMPORT_HISTORY_LIMIT=20'));
  assert.ok(adminPage.includes('&offset="+importHistoryOffset'));
  assert.ok(adminPage.includes('importHistoryHasMore=Boolean(d.hasMore)'));
  assert.ok(adminPage.includes('importHistoryOffset+=IMPORT_HISTORY_LIMIT'));
  assert.ok(adminPage.includes('importHistoryOffset=Math.max(0,importHistoryOffset-IMPORT_HISTORY_LIMIT)'));
  assert.ok(adminPage.includes('click",()=>loadImportHistory(true)'));
});

test("Student list ignores stale search and pagination responses", () => {
  assert.ok(adminPage.includes("studentRequestId=0"));
  assert.ok(adminPage.includes("const requestId=++studentRequestId"));
  assert.ok(adminPage.includes("if(requestId!==studentRequestId)return"));
  assert.ok(adminPage.includes("q.set(\"offset\",String(requestedPage*PAGE_SIZE))"));
});

test("Adding a student returns the register to its first page", () => {
  assert.ok(adminPage.includes('await loadStudents(!id)'));
});

test("Clearing an in-flight Excel preview invalidates its response", () => {
  assert.ok(adminPage.includes("importPreviewRequestId=0"));
  assert.ok(adminPage.includes("const requestId=++importPreviewRequestId"));
  assert.ok(adminPage.includes("if(requestId!==importPreviewRequestId)return"));
  assert.ok(adminPage.includes("importPreviewRequestId++;importBatchId=\"\""));
  assert.ok(adminPage.includes("if(requestId===importPreviewRequestId)msg(\"importMsg\""));
});

test("Student and class forms prevent duplicate submissions while saving", () => {
  assert.ok(adminPage.includes("studentSaving=false,classSaving=false"));
  assert.ok(adminPage.includes("if(studentSaving)return"));
  assert.ok(adminPage.includes('submit.textContent="Saving…"'));
  assert.ok(adminPage.includes("if(classSaving)return"));
  assert.ok(adminPage.includes('submit.textContent="Adding…"'));
  assert.ok(adminPage.includes("finally{classSaving=false"));
});


test("admin account list includes parent-linked student details", () => {
  assert.match(source, /FROM student_guardians sg[\s\S]*?JOIN students s ON s\.id = sg\.student_id AND s\.is_active = 1[\s\S]*?account\.linkedStudents = account\.role === "parent"/);
});

test("Admin account listing exposes only approved account fields", () => {
  const handler = source.slice(source.indexOf("async function handleAdminAccounts"), source.indexOf("async function handleAdminTeacherAssignments"));
  const listing = handler.slice(handler.indexOf('if (request.method === "GET")'), handler.indexOf('if (request.method === "PATCH")'));
  assert.match(listing, /SELECT u\.id, u\.username, u\.role, u\.is_active AS isActive/);
  assert.doesNotMatch(listing, /password_hash|session_token|csrf_token/i);
  assert.match(listing, /return json\(\{ accounts \}\)/);
});

test("admin account creation validates student and parent links", () => {
  assert.match(source, /role === "student" && !\/\^\[A-Za-z0-9-\]\{36\}\$\//);
  assert.match(source, /role === "parent" && \(!studentIds\.length \|\| studentIds\.length > 20/);
  assert.match(source, /This student already has a login account/);
});

test("Parent child-link editor permits removing every linked child", () => {
  assert.ok(adminPage.includes('if(ids.length>20){msg("parentLinksMsg","Select no more than 20 active students.","error");return}'));
  assert.ok(source.includes("body.studentIds.some((id) => typeof id !== \"string\")"));
  assert.ok(source.includes("if (studentIds.length > 20 ||"));
  assert.ok(source.includes("if (studentIds.length) {"));
  assert.ok(source.includes("DELETE FROM student_guardians WHERE guardian_id = ?"));
});

test("Parent account creation rejects malformed student ID arrays", () => {
  assert.ok(source.includes('role === "parent" && (!Array.isArray(body.studentIds)'));
  assert.ok(source.includes('body.studentIds.some((id) => typeof id !== "string")'));
  assert.ok(source.includes('role === "parent" && (!studentIds.length || studentIds.length > 20'));
});

test("parent child-link updates deduplicate and validate active student records", () => {
  assert.match(source, /existing\.role === "parent" && body\.studentIds !== undefined/);
  assert.match(source, /\[\.\.\.new Set\(body\.studentIds\.map/);
  assert.match(source, /SELECT id FROM students WHERE is_active = 1 AND id IN/);
  assert.match(source, /DELETE FROM student_guardians WHERE guardian_id = \?/);
  assert.match(source, /parentLinksUpdated: studentIds !== null/);
});

test("student search endpoint exposes the account UI search contract", () => {
  assert.match(source, /url\.searchParams\.get\("q"\)/);
  assert.match(source, /url\.searchParams\.get\("limit"\)/);
  for (const field of ["admissionNumber", "fullName", "className", "sectionName", "isActive"]) {
    assert.ok(source.includes("AS " + field), "Missing student search field: " + field);
  }
});

test("Admin dashboard provides a parent child-link editor", () => {
  assert.ok(adminPage.includes('id="parentLinksDialog"'));
  assert.ok(adminPage.includes('data-account-links='));
  assert.ok(adminPage.includes('id="parentLinksResults"'));
  assert.ok(adminPage.includes('body:JSON.stringify({studentIds:ids})'));
});


test("teacher assignment API is admin-protected and supports filtered listing", () => {
  assert.match(source, /async function handleAdminTeacherAssignments\(request, env\)[\s\S]*?requireAdmin\(request, env\)/);
  assert.match(source, /url\.searchParams\.get\("teacherId"\)/);
  assert.match(source, /Invalid teacher ID\./);
  assert.match(source, /FROM teacher_class_sections tcs[\s\S]*?JOIN teacher_profiles tp[\s\S]*?JOIN class_sections cs/);
  assert.match(source, /WHERE \(\? = '' OR tcs\.teacher_id = \?\)/);
});

test("teacher assignment creation validates teacher and class-section IDs and active records", () => {
  assert.match(source, /if \(request\.method === "POST"\)[\s\S]*?Select a valid teacher and class\/section\./);
  assert.match(source, /tp\.is_active = 1 AND u\.is_active = 1 AND u\.role = 'teacher'/);
  assert.match(source, /class_sections WHERE id = \? AND is_active = 1/);
  assert.match(source, /The selected teacher account is inactive or unavailable\./);
  assert.match(source, /The selected class\/section is inactive or unavailable\./);
});

test("teacher assignment creation safely reactivates a unique existing assignment", () => {
  assert.match(source, /INSERT INTO teacher_class_sections[\s\S]*?ON CONFLICT\(teacher_id, class_section_id\) DO UPDATE SET[\s\S]*?is_active = 1/);
  assert.match(source, /SELECT tcs\.id FROM teacher_class_sections tcs[\s\S]*?JOIN teacher_profiles tp ON tp\.id = tcs\.teacher_id AND tp\.is_active = 1[\s\S]*?JOIN users u ON u\.id = tp\.user_id AND u\.is_active = 1 AND u\.role = 'teacher'[\s\S]*?JOIN class_sections cs ON cs\.id = tcs\.class_section_id AND cs\.is_active = 1[\s\S]*?WHERE tcs\.teacher_id = \? AND tcs\.class_section_id = \? AND tcs\.is_active = 1/);
  assert.match(source, /teacher\.assignment\.create/);
});

test("teacher assignment removal validates the ID and records deactivation", () => {
  assert.match(source, /request\.method === "DELETE"[\s\S]*?url\.pathname\.match\(\/\^\\\/api\\\/admin\\\/teacher-assignments/);
  assert.match(source, /if \(!existing\) return json\(\{ error: "Assignment not found\." \}, 404\)/);
  assert.match(source, /alreadyInactive: true/);
  assert.match(source, /UPDATE teacher_class_sections SET is_active = 0 WHERE id = \? AND is_active = 1/);
  assert.match(source, /teacher\.assignment\.deactivate/);
});

test("teacher assignment routes dispatch base and detail paths to the protected handler", () => {
  assert.match(source, /url\.pathname === "\/api\/admin\/teacher-assignments" \|\| url\.pathname\.startsWith\("\/api\/admin\/teacher-assignments\/"\)\) return await handleAdminTeacherAssignments\(request, env\)/);
});

test("Admin dashboard exposes teacher assignment controls and removal action", () => {
  assert.ok(adminPage.includes('id="teacherAssignmentForm"') || adminPage.includes('teacher-assignments'));
  assert.ok(adminPage.includes('/admin/teacher-assignments'));
  assert.ok(adminPage.includes('data-assignment-remove'));
  assert.ok(adminPage.includes('Teacher assigned to class/section.'));
});


test("Admin dashboard inline JavaScript parses without syntax errors", () => {
  const scripts = [...adminPage.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1, "Expected one inline Admin dashboard script.");
  assert.doesNotThrow(() => new Script(scripts[0][1]));
});

test("Admin dashboard escapes dynamic values before inserting markup", () => {
  assert.match(adminPage, /function esc\(v\)[\s\S]*?replace\(\/\[&<>"'\]\/g/);
  assert.ok(adminPage.includes('esc(a.fullName||a.username)'));
  assert.ok(adminPage.includes('esc(s.fullName)'));
  assert.ok(adminPage.includes('esc(a.teacherName)'));
});

test("Admin API client uses same-origin credentials and attaches CSRF to writes", () => {
  assert.match(adminPage, /async function api\(path,opt\)[\s\S]*?credentials:"same-origin"/);
  assert.match(adminPage, /if\(opt\.method!=="GET"\)[\s\S]*?X-CSRF-Token/);
});

test("Admin dashboard keeps responsive styles inside the document head", () => {
  const bodyStart = adminPage.indexOf("<body>");
  const styleEnd = adminPage.lastIndexOf("</style>");
  const htmlEnd = adminPage.lastIndexOf("</html>");
  assert.ok(bodyStart > 0 && styleEnd < bodyStart, "Styles must be inside head before body.");
  assert.ok(htmlEnd > 0 && adminPage.slice(htmlEnd + 7).trim() === "", "No content should follow the closing html element.");
});

test("Admin dashboard has dedicated mobile, tablet and desktop responsive rules", () => {
  assert.ok(adminPage.includes('name="viewport"'));
  assert.ok(adminPage.includes('@media(max-width:620px)'));
  assert.ok(adminPage.includes('@media(min-width:621px) and (max-width:900px)'));
  assert.ok(adminPage.includes('@media(min-width:901px)'));
  assert.ok(adminPage.includes('@media(max-width:360px)'));
  assert.ok(adminPage.includes('overflow-x:auto'));
  assert.ok(adminPage.includes('prefers-reduced-motion:reduce'));
  assert.ok(adminPage.includes(':focus-visible'));
});


test("Admin dashboard controls have unique IDs and accessible labels", () => {
  const ids = [...adminPage.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(ids).size, ids.length, "Admin dashboard IDs must be unique.");
  const controls = [...adminPage.matchAll(/<(input|select|textarea)\b([^>]*)>/gi)];
  for (const [, tag, attrs] of controls) {
    const type = (attrs.match(/\btype="([^"]+)"/i) || [])[1];
    if (type === "hidden") continue;
    const id = (attrs.match(/\bid="([^"]+)"/i) || [])[1];
    assert.ok(id, `Every visible ${tag} needs an ID.`);
    const hasLabel = adminPage.includes(`for="${id}"`) ||
      /\baria-label=|\baria-labelledby=/i.test(attrs);
    assert.ok(hasLabel, `Control ${id} needs an accessible label.`);
  }
  const buttons = [...adminPage.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)];
  for (const [, attrs, content] of buttons) {
    assert.ok(content.replace(/<[^>]*>/g, "").trim() || /\baria-label=/i.test(attrs),
      "Every Admin button needs an accessible name.");
  }
});

test("Admin dashboard tabs expose accessible panels and keyboard navigation", () => {
  assert.ok(adminPage.includes('role="tablist"'));
  assert.ok(adminPage.includes('role="tab"'));
  assert.ok(adminPage.includes('role="tabpanel"'));
  assert.ok(adminPage.includes('aria-controls="accountsTab"'));
  assert.ok(adminPage.includes('aria-labelledby="accountsTabButton"'));
  assert.ok(adminPage.includes('["ArrowRight","ArrowLeft","Home","End"]'));
  assert.ok(adminPage.includes('t.setAttribute("tabindex",t===b?"0":"-1")'));
});

test("Account and Parent student searches ignore stale responses", () => {
  assert.ok(adminPage.includes("accountStudentRequest=0"));
  assert.ok(adminPage.includes("if(request!==accountStudentRequest)return"));
  assert.ok(adminPage.includes("accountStudentRequest++;clearTimeout(accountSearchTimer)"));
  assert.ok(adminPage.includes("if(request!==parentSearchRequest)return"));
  assert.ok(adminPage.includes("parentSearchRequest++;clearTimeout(parentSearchTimer)"));
});

test("Account creation and Parent child-link saving prevent duplicate submissions", () => {
  assert.ok(adminPage.includes("let accountSaving=false"));
  assert.ok(adminPage.includes("if(accountSaving)return"));
  assert.ok(adminPage.includes('accountSaving=true;button.disabled=true;button.textContent="Creating…"'));
  assert.ok(adminPage.includes("let parentLinksSaving=false"));
  assert.ok(adminPage.includes("if(parentLinksSaving)return"));
  assert.ok(adminPage.includes('parentLinksSaving=true;save.disabled=true;save.textContent="Saving…"'));
});

test("Teacher assignment controls prevent duplicate create and remove requests", () => {
  assert.ok(adminPage.includes("let assignmentSaving=false"));
  assert.ok(adminPage.includes("if(assignmentSaving)return"));
  assert.ok(adminPage.includes('submit.textContent="Assigning…"'));
  assert.ok(adminPage.includes('submit.textContent="Assign class"'));
  assert.ok(adminPage.includes('b.disabled=true;b.textContent="Removing…"'));
  assert.ok(adminPage.includes('b.disabled=false;b.textContent="Remove"'));
});


test("Parent child-link dialog exposes an accessible name and description", () => {
  assert.match(adminPage, /<dialog id="parentLinksDialog"[^>]*aria-labelledby="parentLinksTitle"[^>]*aria-describedby="parentLinksDescription"/);
  assert.match(adminPage, /<h2 id="parentLinksTitle">Edit linked children<\/h2>/);
  assert.match(adminPage, /<p id="parentLinksDescription">Update the active students linked to this Parent login\.<\/p>/);
});


test("Parent child-link student search announces progress and result counts", () => {
  assert.match(adminPage, /id="parentLinksSearchStatus"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.ok(adminPage.includes('$("parentLinksSearchStatus").textContent="Searching active students…"'));
  assert.ok(adminPage.includes('$("parentLinksSearchStatus").textContent=matches.length?'));
  assert.ok(adminPage.includes('"No active students found."'));
});


test("Account student search announces progress and result counts", () => {
  assert.match(adminPage, /id="accountStudentSearchStatus"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.ok(adminPage.includes('$("accountStudentSearchStatus").textContent="Searching active students…"'));
  assert.ok(adminPage.includes('"No active students found."'));
  assert.ok(adminPage.includes('$("accountStudentSearchStatus").textContent="Student search failed."'));
});


test("Admin account list supports accessible search and role/status filters", () => {
  assert.match(adminPage, /id="accountListSearch"[^>]*type="search"/);
  assert.match(adminPage, /id="accountRoleFilter"/);
  assert.match(adminPage, /id="accountStatusFilter"/);
  assert.match(adminPage, /id="accountListSummary"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.ok(adminPage.includes("function renderAccountRows()"));
  assert.ok(adminPage.includes('haystack=[a.role,a.username,a.fullName,a.admissionNumber,a.className,a.sectionName,a.staffCode,a.phone,a.email,...linked]'));
  assert.ok(adminPage.includes('No matching accounts. Try changing the search or filters.'));
  assert.ok(adminPage.includes('$("accountRoleFilter").addEventListener("change",renderAccountRows)'));
  assert.ok(adminPage.includes('$("accountStatusFilter").addEventListener("change",renderAccountRows)'));
  assert.ok(adminPage.includes('id="clearAccountFilters"'));
  assert.ok(adminPage.includes('$("clearAccountFilters").addEventListener("click"'));
  assert.ok(adminPage.includes('a.staffCode,a.phone,a.email,...linked'));
  assert.ok(adminPage.includes('$("accountListSearch").focus()'));
});


test("Refreshing accounts preserves valid teacher assignment form selections", () => {
  assert.ok(adminPage.includes('const selectedTeacher=$("assignmentTeacher").value,selectedClass=$("assignmentClass").value;'));
  assert.ok(adminPage.includes('if(teachers.some(a=>String(a.teacherProfileId)===selectedTeacher))$("assignmentTeacher").value=selectedTeacher;'));
  assert.ok(adminPage.includes('if(classes.some(a=>String(a.id)===selectedClass))$("assignmentClass").value=selectedClass;'));
});


test("Class and section refresh is accessible, retryable and ignores stale responses", () => {
  assert.match(adminPage, /id="refreshClasses"[^>]*type="button"/);
  assert.match(adminPage, /id="classListStatus"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.ok(adminPage.includes("let classLoadRequest=0"));
  assert.ok(adminPage.includes("if(request!==classLoadRequest)return"));
  assert.ok(adminPage.includes('Select Refresh classes to retry.'));
  assert.ok(adminPage.includes('$("refreshClasses").addEventListener("click",()=>loadClasses())'));
  assert.ok(adminPage.includes('if(classes.some(c=>String(c.id)===previousFilter))$("filterClass").value=previousFilter'));
  assert.ok(adminPage.includes('if(classes.some(c=>String(c.id)===previousStudentClass))$("studentClass").value=previousStudentClass'));
});


const publicMotionCss = await readFile(new URL("../../upgrade-preview/premium.css", import.meta.url), "utf8");
const publicMotionJs = await readFile(new URL("../../upgrade-preview/school-site.js", import.meta.url), "utf8");

test("public motion effects remain lightweight and respect reduced-motion preferences", () => {
  assert.match(publicMotionCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(publicMotionJs, /prefers-reduced-motion:\s*reduce/);
  assert.doesNotMatch(publicMotionJs, /navigator\.vibrate/);
});

test("public magnetic tilt is restricted to fine pointers and tap ripple is opt-in", () => {
  assert.match(publicMotionJs, /\(hover:\s*hover\)\s*and\s*\(pointer:\s*fine\)/);
  assert.match(publicMotionJs, /event\.target\.closest\("\.button"\)/);
  assert.match(publicMotionCss, /kprvTapRipple/);
  assert.match(publicMotionCss, /kprvJellyPress/);
  assert.match(publicMotionCss, /learning-card:hover::before/);
});


const publicPageNames = ["index.html", "about.html", "admission.html", "gallery.html", "contact.html"];
const publicPages = await Promise.all(publicPageNames.map((name) => readFile(new URL(`../../upgrade-preview/${name}`, import.meta.url), "utf8")));

const sharedLoginPage = await readFile(new URL("../login.html", import.meta.url), "utf8");

test("all role dashboard documents have closed title tags", () => {
  for (const [name, page] of [["Teacher", teacherPage], ["Student", studentPage], ["Parent", parentPage]]) {
    assert.ok(page.includes("<title>") && page.includes("</title>"), name + " page title must be closed");
  }
});

test("shared login maps all four roles to their matching dashboard", () => {
  for (const route of ['admin: "admin.html"', 'teacher: "teacher.html"', 'student: "student.html"', 'parent: "parent.html"']) {
    assert.ok(sharedLoginPage.includes(route), "Missing role route: " + route);
  }
  assert.ok(sharedLoginPage.includes("window.location.replace(target)"));
  assert.ok(sharedLoginPage.includes("/api/auth/login"));
  assert.ok(sharedLoginPage.includes("/api/auth/me"));
  assert.ok(sharedLoginPage.includes("prefers-reduced-motion:reduce"));
});

test("all five public pages load the shared motion assets and accessible page shell", () => {
  for (const [index, page] of publicPages.entries()) {
    assert.match(page, /href="premium\.css"/, `${publicPageNames[index]} must load shared CSS`);
    assert.match(page, /src="school-site\.js" defer/, `${publicPageNames[index]} must load shared JS`);
    assert.match(page, /class="skip-link" href="#main-content"/);
    assert.match(page, /id="main-content"/);
    assert.match(page, /id="siteLoader"/);
    assert.match(page, /id="menuToggle"/);
  }
});

test("all five public pages use the approved school logo for favicon, loader and header", () => {
  for (const [index, page] of publicPages.entries()) {
    const icon = page.match(/<link rel="icon"[^>]*href="([^"]+)"/)?.[1];
    const touchIcon = page.match(/<link rel="apple-touch-icon"[^>]*href="([^"]+)"/)?.[1];
    const loaderLogo = page.match(/id="siteLoader"[\s\S]*?<img src="([^"]+)"/)?.[1];
    const headerLogo = page.match(/class="brand"[\s\S]*?<img src="([^"]+)"/)?.[1];
    assert.ok(icon, `${publicPageNames[index]} must declare a favicon`);
    assert.equal(touchIcon, icon, `${publicPageNames[index]} touch icon must match its favicon`);
    assert.equal(loaderLogo, icon, `${publicPageNames[index]} loader must use the approved logo`);
    assert.equal(headerLogo, icon, `${publicPageNames[index]} header must use the approved logo`);
  }
});

test("each public page identifies exactly one current navigation destination", () => {
  const currentTargets = ['#top', 'about.html', 'admission.html', 'gallery.html', 'contact.html'];
  for (const [index, page] of publicPages.entries()) {
    const currentLinks = [...page.matchAll(/<a\b[^>]*>/g)]
      .map(([tag]) => tag)
      .filter((tag) => /\bclass="[^"]*\bactive\b[^"]*"/.test(tag) && /\baria-current="page"/.test(tag));
    assert.equal(currentLinks.length, 1, `${publicPageNames[index]} must expose exactly one current page link`);
    const currentHref = currentLinks[0].match(/\bhref="([^"]+)"/)?.[1];
    assert.equal(currentHref, currentTargets[index], `${publicPageNames[index]} current link must point to its own page`);
  }
});

test("shared public motion JavaScript parses without syntax errors", () => {
  assert.doesNotThrow(() => new Script(publicMotionJs, { filename: "school-site.js" }));
});


test("public pages keep one clear primary heading and main landmark", () => {
  for (const [index, page] of publicPages.entries()) {
    assert.equal((page.match(/<h1\b/gi) || []).length, 1, `${publicPageNames[index]} must have exactly one primary heading`);
    assert.equal((page.match(/<main\b/gi) || []).length, 1, `${publicPageNames[index]} must have exactly one main landmark`);
  }
});

test("public page images have alternative text and new-tab links are protected", () => {
  for (const [index, page] of publicPages.entries()) {
    const images = [...page.matchAll(/<img\b([^>]*)>/gi)];
    for (const [, attributes] of images) {
      assert.match(attributes, /\balt\s*=/i, `${publicPageNames[index]} contains an image without alt text`);
    }
    const links = [...page.matchAll(/<a\b([^>]*)>/gi)];
    for (const [, attributes] of links) {
      if (/\btarget="_blank"/i.test(attributes)) {
        assert.match(attributes, /\brel="[^"]*noopener/i, `${publicPageNames[index]} has a new-tab link without noopener`);
      }
    }
  }
});


test("public page local navigation, image, stylesheet, and script references resolve", async () => {
  for (const [index, page] of publicPages.entries()) {
    const pageUrl = new URL(`../../upgrade-preview/${publicPageNames[index]}`, import.meta.url);
    const ids = new Set([...page.matchAll(/\bid=["']([^"']+)["']/gi)].map(([, id]) => id));
    const references = [
      ...[...page.matchAll(/<a\b([^>]*)>/gi)].map(([, attrs]) => attrs.match(/\bhref=["']([^"'#][^"']*)["']/i)?.[1]),
      ...[...page.matchAll(/<(?:img|script|link)\b([^>]*)>/gi)].map(([, attrs]) =>
        attrs.match(/\b(?:src|href)=["']([^"']+)["']/i)?.[1]),
    ].filter(Boolean);
    for (const reference of references) {
      if (/^(?:https?:|mailto:|tel:|data:|javascript:|\/\/)/i.test(reference)) continue;
      const resolved = new URL(reference, pageUrl);
      if (resolved.origin !== pageUrl.origin) continue;
      await assert.doesNotReject(
        access(resolved),
        `${publicPageNames[index]} references missing local resource: ${reference}`,
      );
    }
    for (const [, attrs] of page.matchAll(/<a\b([^>]*)>/gi)) {
      const href = attrs.match(/\bhref=["']#([^"']*)["']/i)?.[1];
      if (href) assert.ok(ids.has(href), `${publicPageNames[index]} links to missing section #${href}`);
    }
  }
});


test("public website has explicit desktop, tablet, mobile and narrow-screen responsive rules", () => {
  assert.match(publicMotionCss, /@media\s*\(min-width:\s*1024px\)/);
  assert.match(publicMotionCss, /@media\s*\(min-width:\s*681px\)\s*and\s*\(max-width:\s*1023px\)/);
  assert.match(publicMotionCss, /@media\s*\(max-width:\s*680px\)/);
  assert.match(publicMotionCss, /@media\s*\(max-width:\s*380px\)/);
  assert.match(publicMotionCss, /\.container\s*\{[^}]*width:min\(1160px,calc\(100%\s*-\s*48px\)\)/);
  assert.match(publicMotionCss, /,\.footer-contact\s*\{\s*min-width:0\s*\}/);
});

test("public website keeps core content visible without JavaScript or IntersectionObserver", () => {
  assert.match(publicMotionJs, /if\s*\("IntersectionObserver"\s+in\s+window\)/);
  assert.match(publicMotionJs, /revealItems\.forEach\(\(item\)\s*=>\s*item\.classList\.add\("is-visible"\)\)/);
  assert.match(publicMotionJs, /document\.documentElement\.classList\.add\("js-ready"\)\s*;?\s*\}\)\(\)\s*;?\s*$/);
  assert.match(publicMotionCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(publicMotionCss, /\.button:active\s*\{\s*animation:none!important\s*\}/);
});

test("public navigation opens accessibly and moves focus to the first link", () => {
  assert.match(publicMotionJs, /menuToggle\.addEventListener\("click",\s*\(\)\s*=>\s*\{/);
  assert.match(publicMotionJs, /setAttribute\("aria-expanded",\s*String\(!isOpen\)\)/);
  assert.match(publicMotionJs, /setAttribute\("aria-label",\s*isOpen\s*\?\s*"Open navigation"\s*:\s*"Close navigation"\)/);
  assert.match(publicMotionJs, /if\s*\(!isOpen\)\s*\{\s*const firstLink\s*=\s*mainNav\.querySelector\("a"\);\s*if\s*\(firstLink\)\s*firstLink\.focus\(\)/);
});

test("public navigation closes after link selection and restores focus when toggled closed", () => {
  assert.match(publicMotionJs, /mainNav\.querySelectorAll\("a"\)\.forEach\(\(link\)\s*=>\s*\{\s*link\.addEventListener\("click",\s*closeMenu\)/);
  assert.match(publicMotionJs, /if\s*\(returnFocus\s*&&\s*wasOpen\)\s*menuToggle\.focus\(\)/);
  assert.match(publicMotionJs, /else\s*\{\s*menuToggle\.focus\(\)\s*;?\s*\}/);
});

test("public navigation supports Escape, outside-pointer dismissal, and desktop resize reset", () => {
  assert.match(publicMotionJs, /document\.addEventListener\("keydown",\s*\(event\)\s*=>\s*\{\s*if\s*\(event\.key\s*===\s*"Escape"\)\s*closeMenu\(true\)/);
  assert.match(publicMotionJs, /document\.addEventListener\("pointerdown",[\s\S]*?!mainNav\.contains\(event\.target\)\s*&&\s*!menuToggle\.contains\(event\.target\)\)\s*closeMenu\(\)/);
  assert.match(publicMotionJs, /window\.addEventListener\("resize",[\s\S]*?window\.innerWidth\s*>\s*680\)\s*closeMenu\(\)/);
});

test("public navigation dismissal resets visual and accessibility state together", () => {
  assert.match(publicMotionJs, /menuToggle\.setAttribute\("aria-expanded",\s*"false"\)/);
  assert.match(publicMotionJs, /menuToggle\.setAttribute\("aria-label",\s*"Open navigation"\)/);
  assert.match(publicMotionJs, /mainNav\.classList\.remove\("is-open"\)/);
  assert.match(publicMotionJs, /document\.body\.classList\.remove\("menu-open"\)/);
});



test("all five public pages keep the same accessible navigation and school identity", () => {
  for (const [index, page] of publicPages.entries()) {
    assert.equal((page.match(/<nav\b/gi) || []).length, 1, `${publicPageNames[index]} must have one main navigation`);
    assert.match(page, /<button\b(?=[^>]*id="menuToggle")(?=[^>]*type="button")(?=[^>]*aria-controls="mainNav")(?=[^>]*aria-expanded="false")[^>]*>/i);
    assert.match(page, /<nav\b[^>]*id="mainNav"[^>]*aria-label="Main navigation"/i);
    assert.match(page, /<footer\b[^>]*class="site-footer"/i);
    assert.match(page, /href="premium\.css"/);
    assert.match(page, /src="school-site\.js" defer/);
    assert.match(page, /href="\.\.\/logo\.png"/);
  }
});

test("public enquiry actions are real links and the only public form is the working local search", () => {
  for (const [index, page] of publicPages.entries()) {
    const forms = [...page.matchAll(/<form\b([^>]*)>/gi)];
    assert.equal(forms.length, 1, `${publicPageNames[index]} should expose only the site-search form`);
    assert.match(forms[0][1], /id="siteSearchForm"/);
    assert.match(forms[0][1], /role="search"/);
  }
  assert.match(publicMotionJs, /searchForm\.addEventListener\("submit", \(event\) => \{/);
  assert.match(publicMotionJs, /event\.preventDefault\(\);\s*renderSearchResults\(searchInput\.value\)/);
  const admission = publicPages[2];
  const contact = publicPages[4];
  assert.match(admission, /href="\.\.\/admission-form\.pdf"/);
  assert.match(contact, /href="tel:\+919580890503"/);
  assert.match(contact, /href="mailto:admin@kprosevalleyschool\.edu\.in"/);
  assert.match(contact, /href="https:\/\/wa\.me\/919580890503"/);
});

test("gallery image links open safely in a new tab and retain descriptive image text", () => {
  const gallery = publicPages[3];
  const imageLinks = [...gallery.matchAll(/<a\b(?=[^>]*href="\.\.\/(?:memory\d+|about)\.jpg")([^>]*)>\s*<img\b([^>]*)>/gi)];
  assert.ok(imageLinks.length >= 5, "Gallery should expose its school photos as openable image links");
  for (const [, linkAttributes, imageAttributes] of imageLinks) {
    assert.match(linkAttributes, /target="_blank"/i);
    assert.match(linkAttributes, /rel="[^"]*noopener/i);
    assert.match(imageAttributes, /alt="[^"]+"/i);
  }
});

test("public pages use lightweight progressive loading and avoid animation dependencies", () => {
  for (const [index, page] of publicPages.entries()) {
    assert.match(page, /school-site\.js" defer/);
    assert.match(page, /premium\.css/);
    const images = [...page.matchAll(/<img\b([^>]*)>/gi)];
    assert.ok(images.length >= 3, `${publicPageNames[index]} should retain its visual school identity`);
    for (const [, attributes] of images) assert.match(attributes, /\balt=/i);
  }
  assert.match(publicPages[0], /rel="preload" as="image" href="\.\.\/banner\.jpeg" fetchpriority="high"/);
  assert.match(publicMotionCss, /prefers-reduced-motion:\s*reduce/);
  assert.doesNotMatch(publicMotionJs, /gsap|framer-motion|anime\.js|navigator\.vibrate/i);
});


test("gallery image spacing is scoped to gallery and cannot distort contact action links", () => {
  assert.ok(publicMotionCss.includes(".page-gallery .learning-card>a{display:block;margin:-30px -30px 24px"));
  assert.ok(!publicMotionCss.includes("}.learning-card>a{display:block;margin:-30px -30px 24px"));
  assert.ok(publicMotionCss.includes(".page-contact .learning-section .learning-card .text-link"));
});


test("Teacher API is restricted to the signed-in active teacher and their active assignments", () => {
  assert.match(source, /async function requireTeacher\(request, env\)[\s\S]*?session\.role !== "teacher"[\s\S]*?session\.must_change_password/);
  assert.match(source, /async function handleTeacherAssignments\(request, env\)[\s\S]*?tp\.user_id = \? AND tp\.is_active = 1 AND u\.is_active = 1 AND u\.role = 'teacher'/);
  assert.match(source, /WHERE tcs\.teacher_id = \? AND tcs\.is_active = 1/);
  assert.match(source, /cs\.is_active = 1/);
  assert.match(source, /url\.pathname === "\/api\/teacher\/assignments"[\s\S]*?handleTeacherAssignments/);
});

test("Teacher portal script parses and keeps role-specific session controls", () => {
  assert.ok(teacherScript.length > 0, "Teacher page must include its application script");
  assert.doesNotThrow(() => new Script(teacherScript, { filename: "teacher.html" }));
  assert.match(teacherPage, /id="loginForm"/);
  assert.match(teacherPage, /id="passwordForm"/);
  assert.match(teacherPage, /id="refreshBtn"/);
  assert.match(teacherPage, /id="logoutBtn"/);
  assert.match(teacherScript, /data\.user\?\.role !== "teacher"/);
  assert.match(teacherScript, /\/api\/teacher\/assignments/);
  assert.match(teacherScript, /textContent = item\.className/);
  assert.match(teacherPage, /prefers-reduced-motion:\s*reduce/);
  assert.doesNotMatch(teacherPage, /attendance/i);
});

test("Parent API scopes data to the active signed-in guardian and blocks first-login sessions", () => {
  assert.match(source, /async function requireParent\(request, env\)[\s\S]*?session\.role !== "parent"[\s\S]*?session\.must_change_password/);
  assert.match(source, /async function handleParentChildren\(request, env\)[\s\S]*?gp\.user_id = \?[\s\S]*?u\.is_active = 1[\s\S]*?sg\.guardian_id = \?/);
  assert.match(source, /s\.is_active = 1/);
  assert.match(source, /url\.pathname === "\/api\/parent\/children"[\s\S]*?handleParentChildren/);
});

test("Parent workspace script parses and exposes only the linked-child view", () => {
  const script = parentPage.slice(parentPage.indexOf("<script>") + 8, parentPage.indexOf("</script>"));
  assert.ok(script.length > 0);
  assert.doesNotThrow(() => new Script(script, { filename: "parent.html" }));
  assert.match(parentPage, /id="loginForm"/);
  assert.match(parentPage, /id="passwordForm"/);
  assert.match(script, /\/api\/parent\/children/);
  assert.match(script, /name\.textContent=child\.fullName/);
  assert.doesNotMatch(parentPage, /attendance/i);
});

test("Admin fee charge API requires Admin authorization and exposes scoped list/create handlers", () => {
  assert.match(source, /async function handleAdminFees\(request, env\)[\s\S]*?requireAdmin\(request, env\)/);
  assert.match(source, /url\.pathname === "\/api\/admin\/fees\/charges"[\s\S]*?handleAdminFees/);
  assert.match(source, /studentIds\.length > 500/);
  for (const feeType of ["monthly", "registration", "trip", "manual_extra"]) assert.ok(source.includes('"' + feeType + '"'));
  assert.match(source, /fee\.charge\.create/);
});

test("Admin Fees workspace exposes class-wide charge creation and an accessible register", () => {
  for (const marker of ['data-tab="fees"', 'id="feesTab"', 'id="feeCreateForm"', 'id="feeClassSection"',
    'id="feeType"', 'id="feeAmount"', 'id="feeDueDate"', 'id="feeRows"', 'id="feeStatusFilter"']) {
    assert.ok(adminPage.includes(marker), "Missing Fees workspace marker: " + marker);
  }
  assert.ok(adminPage.includes('/admin/fees/charges'));
  assert.ok(adminPage.includes('amountPaise:Math.round(amount*100)'));
  assert.ok(adminPage.includes('populateFeeClassOptions'));
});

test("Parent fee overview is limited to active children linked to the signed-in guardian", () => {
  assert.match(source, /async function handleParentFees\(request, env\)[\s\S]*?requireParent\(request, env\)[\s\S]*?sg\.guardian_id = \?/);
  assert.match(source, /url\.pathname === "\/api\/parent\/fees"[\s\S]*?handleParentFees/);
  assert.match(source, /JOIN students s ON s\.id = sg\.student_id AND s\.is_active = 1/);
  const script = parentPage.slice(parentPage.indexOf("<script>") + 8, parentPage.indexOf("</script>"));
  assert.doesNotThrow(() => new Script(script, { filename: "parent.html" }));
  assert.ok(script.includes("/api/parent/fees"));
  assert.ok(script.includes("renderFees(fees)"));
  assert.ok(parentPage.includes('id="parentFeeRows"'));
});

test("Manual fee payments are audited and cannot exceed the remaining charge balance", () => {
  assert.ok(source.includes("fee_payments") && source.includes("payments$"));
  assert.ok(source.includes("fee.payment.manual"));
  assert.ok(source.includes("receiptNumber"));
  assert.match(source, /amount_paise - COALESCE\(\(SELECT SUM\(p\.amount_paise\)/);
  assert.ok(adminPage.includes('id="feePaymentDialog"'));
  assert.ok(adminPage.includes('id="saveFeePayment"'));
  assert.ok(adminPage.includes('Save payment & receipt'));
});

test("Admin fee payment history is role-protected and scoped to one charge", () => {
  assert.match(source, /request\.method === "GET" && paymentMatch[\s\S]*?WHERE charge_id = \?/);
  assert.match(source, /ORDER BY created_at DESC, id DESC LIMIT 100/);
  assert.ok(adminPage.includes('id="feeHistoryDialog"'));
  assert.ok(adminPage.includes('data-fee-history'));
  assert.ok(adminPage.includes('receipt.html?id='));
});

test("Printable fee receipt page reads only the Admin-authorized receipt endpoint", () => {
  assert.match(source, /async function handleAdminFeeReceipt\(request, env, paymentId\)[\s\S]*?requireAdmin\(request, env\)/);
  assert.match(source, /feeReceiptPath[\s\S]*?handleAdminFeeReceipt/);
  assert.ok(source.includes("p.provider AS paymentProvider"));
  assert.ok(source.includes("WHERE p.id = ? AND p.status = 'success' LIMIT 1"));
  assert.ok(source.includes("receiptNumber"));
  assert.ok(adminPage.includes('id="feeReceiptLink"'));
  assert.ok(adminPage.includes('receipt.html?id='));
  assert.ok(receiptPage.includes('id="paymentMode"'));
  assert.ok(receiptPage.includes('r.paymentProvider==="cashfree"'));
  assert.ok(receiptPage.includes('src="../logo.png"'));
  assert.ok(receiptPage.includes("PAYMENT VERIFIED"));
  assert.ok(receiptPage.includes("receiptBackLink"));
  assert.ok(receiptPage.includes("Back to Parent Portal"));
  assert.ok(receiptPage.includes("+91 9580890503"));
  assert.ok(receiptPage.includes("@page{size:A4;margin:0}"));
});

test("Admin profile username change requires re-authentication and is audit logged", () => {
  assert.match(source, /async function handleAdminProfile\(request, env\)[\s\S]*?requireAdmin\(request, env\)/);
  assert.match(source, /url\.pathname === "\/api\/admin\/profile"[\s\S]*?handleAdminProfile/);
  assert.match(source, /verifyPassword\(currentPassword, current\.passwordHash\)/);
  assert.match(source, /admin\.username\.change/);
  assert.ok(adminPage.includes('data-tab="profile"'));
  assert.ok(adminPage.includes('id="adminProfileForm"'));
  assert.ok(adminPage.includes('id="adminCurrentPassword"'));
  assert.ok(adminPage.includes('/admin/profile'));
});


test("Admin Audit Log viewer uses the protected paginated API and safely renders event metadata", () => {
  for (const marker of ['data-tab="audit"', 'id="auditTab"', 'id="auditRows"', 'id="auditActionFilter"',
    'id="auditEntityFilter"', 'id="auditPrev"', 'id="auditNext"', 'id="refreshAudit"']) {
    assert.ok(adminPage.includes(marker), "Missing Audit Log viewer marker: " + marker);
  }
  const script = adminPage.slice(adminPage.indexOf("<script>") + 8, adminPage.indexOf("</script>"));
  assert.doesNotThrow(() => new Script(script, { filename: "admin.html" }));
  assert.match(script, /async function loadAuditLogs\(reset\)/);
  assert.match(script, /api\("\/admin\/audit-logs\?/);
  assert.match(script, /esc\(details\)/);
  assert.match(script, /auditOffset\+=50/);
  assert.match(source, /async function handleAdminAuditLogs\(request, env\)[\s\S]*?requireAdmin\(request, env\)/);
});


test("Cashfree parent checkout is parent-scoped, CSRF protected and never trusts browser success alone", () => {
  assert.ok(source.includes('async function cashfreeConfig(env)'));
  assert.ok(source.includes('env.CASHFREE_MODE !== "sandbox"'));
  assert.ok(source.includes('https://sandbox.cashfree.com/pg'));
  assert.ok(source.includes('x-client-id'));
  assert.ok(source.includes('x-client-secret'));
  assert.ok(source.includes('payment_session_id'));
  assert.ok(source.includes('order.order_status !== "PAID"'));
  assert.ok(source.includes('x-webhook-signature'));
  assert.ok(source.includes('x-webhook-timestamp') && source.includes('hmacSha256Base64(env.CASHFREE_SECRET_KEY'));
  assert.ok(source.includes('PAYMENT_SUCCESS_WEBHOOK'));
  assert.ok(source.includes('/api/webhooks/cashfree'));
  assert.ok(source.includes('requireCsrf(request, auth.session)'));
});
 
test("Parent fee table offers Pay now only for an outstanding non-waived balance", () => {
  assert.match(parentPage, /<th(?:\s+[^>]*)?>Action<\/th>/);
  assert.match(parentPage, /async function payFee\(fee, button\)/);
  assert.match(parentPage, /fee\.balancePaise>0&&fee\.status!=="waived"/);
  assert.match(parentPage, /paymentSessionId/);
  assert.match(parentPage, /window\.Cashfree/);
  assert.match(parentPage, /If money was debited, do not pay again/);
});


test("Cashfree checkout reuses one open order per fee charge to prevent concurrent duplicate attempts", () => {
  assert.match(source, /existingPending[\s\S]*?provider_order_id IS NOT NULL[\s\S]*?WHERE NOT EXISTS[\s\S]*?provider = 'cashfree' AND status = 'created'/);
  assert.match(source, /A Cashfree payment order is already being prepared/);
  assert.match(source, /provider_payment_id = \?, status = 'success'/);
});


test("Parent receipt API is parent-role and linked-child scoped", () => {
  assert.match(source, /async function handleParentFeeReceipt\(request, env, paymentId\)[\s\S]*?requireParent\(request, env\)[\s\S]*?student_guardians sg[\s\S]*?WHERE p\.id = \? AND p\.status = 'success'/);
  assert.match(source, /parentReceiptPath[\s\S]*?handleParentFeeReceipt/);
  assert.match(source, /latestPaymentId/);
  assert.match(parentPage, /fee\.latestPaymentId/);
  assert.match(receiptPage, /sessionData\.user\.role==="parent"\?["']\/api\/parent\/fees\/payments\//);
});

test("Cashfree webhook only short-circuits events after successful processing", () => {
  assert.match(source, /SELECT id, processed_at AS processedAt FROM payment_webhook_events[\s\S]*?if \(prior\?\.processedAt\) return json\(\{ received: true, duplicate: true \}\)/);
});


test("Cashfree checkout refuses to reuse an open order when the outstanding balance has changed", () => {
  assert.match(source, /if \(Number\(existingPending\.amountPaise\) !== amountPaise\)[\s\S]*?different balance/);
});

test("Cashfree webhook records success only after a signed provider event", () => {
  assert.match(source, /event\.type === "PAYMENT_SUCCESS_WEBHOOK"/);
  assert.match(source, /x-webhook-signature/);
  assert.match(source, /x-webhook-timestamp/);
  assert.doesNotMatch(source, /UPDATE fee_payments SET status = 'failed' WHERE provider = 'cashfree' AND provider_order_id/);
});


test("Teacher, Student and Parent portal documents have clean title markup", () => {
  for (const [name, page] of [["Teacher", teacherPage], ["Student", studentPage], ["Parent", parentPage]]) {
    assert.match(page, /<title>[^<]+<\/title>/i, name + " portal must have a document title");
    assert.doesNotMatch(page, /<\/title>>/i, name + " portal must not contain a stray character after its title");
  }
});


test("Cashfree Sandbox configuration cannot select a live provider endpoint", () => {
  const config = source.match(/async function cashfreeConfig\(env\)[\s\S]*?\n}/)?.[0] || "";
  assert.ok(config, "Cashfree config helper must exist");
  assert.match(config, /env\.CASHFREE_MODE !== "sandbox"/);
  assert.match(config, /https:\/\/sandbox\.cashfree\.com\/pg/);
  assert.doesNotMatch(config, /https:\/\/api\.cashfree\.com/);
  assert.match(config, /!env\.CASHFREE_APP_ID \|\| !env\.CASHFREE_SECRET_KEY/);
});

test("Cashfree verification enforces linked-parent ownership and exact INR amount", () => {
  const verify = source.match(/async function handleParentFeeVerify\(request, env\)[\s\S]*?\n}\n\nasync function handleCashfreeWebhook/)?.[0] || "";
  assert.ok(verify, "Cashfree verification handler must exist");
  assert.match(verify, /JOIN student_guardians sg[\s\S]*?sg\.guardian_id = \?/);
  assert.match(verify, /order\.order_currency !== "INR"/);
  assert.match(verify, /order\.order_amount[\s\S]*?pending\.amountPaise/);
  assert.match(verify, /paid\.payment_amount[\s\S]*?pending\.amountPaise/);
  assert.match(verify, /status = 'created' AND amount_paise = \?/);
});

test("Cashfree webhook validates signature metadata, INR currency, amount and pending state", () => {
  const webhook = source.match(/async function handleCashfreeWebhook\(request, env\)[\s\S]*?(?=\nasync function handleParentFeeReceipt)/)?.[0] || "";
  assert.ok(webhook, "Cashfree webhook handler must exist");
  assert.match(webhook, /!timestamp \|\| !\/\^\\d\{10,16\}\$\/\.test\(timestamp\)/);
  assert.match(webhook, /request\.headers\.get\("x-webhook-version"\)/);
  assert.match(webhook, /test\(webhookVersion\)/);
  assert.match(webhook, /toISOString\(\)\.slice\(0, 10\) === webhookVersion/);
  assert.match(webhook, /!validWebhookVersion/);
  assert.match(webhook, /constantTimeEqual\(expected, signature\)/);
  assert.match(webhook, /event\.data\?\.order\?\.order_currency === "INR"/);
  assert.match(webhook, /orderAmountPaise !== amountPaise/);
  assert.match(webhook, /amount_paise = \? AND status = 'created'/);
  assert.match(webhook, /processed_at = \?/);
});

test("Cashfree webhook records provider event identity and marks it processed after handling", () => {
  const webhook = source.match(/async function handleCashfreeWebhook\(request, env\)[\s\S]*?(?=\nasync function handleParentFeeReceipt)/)?.[0] || "";
  assert.ok(webhook, "Cashfree webhook handler must exist");
  assert.match(webhook, /request\.headers\.get\("x-idempotency-key"\)/);
  assert.match(webhook, /eventId\.length > 200/);
  assert.match(webhook, /INSERT OR IGNORE INTO payment_webhook_events/);
  assert.match(webhook, /UPDATE payment_webhook_events SET processed_at = \?/);
  assert.ok(webhook.indexOf("INSERT OR IGNORE INTO payment_webhook_events") < webhook.indexOf("UPDATE payment_webhook_events SET processed_at"));
  assert.match(webhook, /status = 'created'/);
});


test("sensitive payment and assignment handlers reject unsupported HTTP methods", () => {
  const handlers = [
    ["Parent checkout", /async function handleParentFeeCheckout\(request, env, chargeId\)[\s\S]*?(?=\nasync function )/, "POST"],
    ["Parent payment verification", /async function handleParentFeeVerify\(request, env\)[\s\S]*?(?=\nasync function )/, "POST"],
    ["Cashfree webhook", /async function handleCashfreeWebhook\(request, env\)[\s\S]*?(?=\nasync function )/, "POST"],
    ["Parent receipt", /async function handleParentFeeReceipt\(request, env, paymentId\)[\s\S]*?(?=\nasync function )/, "GET"],
    ["Admin teacher assignments", /async function handleAdminTeacherAssignments\(request, env\)[\s\S]*?(?=\nexport default)/, "GET, POST, DELETE"],
  ];
  for (const [label, pattern, allowed] of handlers) {
    const handler = source.match(pattern)?.[0] || "";
    assert.ok(handler, label + " handler must exist");
    assert.match(handler, /Method not allowed/);
    assert.ok(handler.includes('allow: "' + allowed + '"'), label + " must advertise its allowed methods");
  }
});

test("read-only role endpoints are dispatched only for GET requests", () => {
  for (const [path, handler] of [
    ["/api/teacher/assignments", "handleTeacherAssignments"],
    ["/api/student/profile", "handleStudentProfile"],
    ["/api/parent/children", "handleParentChildren"],
    ["/api/parent/fees", "handleParentFees"],
    ["/api/auth/me", "handleMe"],
  ]) {
    const route = 'request.method === "GET" && url.pathname === "' + path + '"';
    assert.ok(source.includes(route + ") return await " + handler), path + " must be GET-only at dispatch");
  }
});

test("session and CSRF cookies retain the required host-only security attributes", () => {
  const cookieBuilder = source.slice(source.indexOf("function cookie("), source.indexOf("function clearCookie("));
  assert.ok(source.includes('const SESSION_COOKIE = "__Host-kprv_session"'));
  assert.ok(source.includes('const CSRF_COOKIE = "__Host-kprv_csrf"'));
  assert.ok(cookieBuilder.includes('"Path=/"'));
  assert.ok(cookieBuilder.includes('"Secure"'));
  assert.ok(cookieBuilder.includes('"SameSite=Lax"'));
  assert.ok(cookieBuilder.includes('if (options.httpOnly) parts.push("HttpOnly")'));
  assert.ok(cookieBuilder.includes('if (options.maxAge !== undefined) parts.push(`Max-Age=${options.maxAge}`)'));
  const login = source.slice(source.indexOf("async function handleLogin"), source.indexOf("async function handleMe"));
  assert.ok(login.includes('cookie(SESSION_COOKIE, sessionToken, { httpOnly: true, maxAge: SESSION_SECONDS })'));
  assert.ok(login.includes('cookie(CSRF_COOKIE, csrfToken, { maxAge: SESSION_SECONDS })'));
});

test("logout validates origin and CSRF, revokes the current session, and clears both cookies", () => {
  const logout = source.slice(source.indexOf("async function handleLogout"), source.indexOf("async function handleChangePassword"));
  assert.ok(logout.includes("if (!isSameOrigin(request))"));
  assert.ok(logout.includes("if (!(await requireCsrf(request, session)))"));
  assert.ok(logout.includes('UPDATE sessions SET revoked_at = ? WHERE id = ?'));
  assert.ok(logout.includes("clearCookie(SESSION_COOKIE, true)"));
  assert.ok(logout.includes("clearCookie(CSRF_COOKIE)"));
});

test("password change requires same-origin CSRF, current-password reauthentication and strong length", () => {
  const handler = source.slice(source.indexOf("async function handleChangePassword"), source.indexOf("async function handleBootstrapAdmin"));
  assert.ok(handler.includes("if (!isSameOrigin(request))"));
  assert.ok(handler.includes("if (!session) return json({ error: \"Authentication required.\" }, 401)"));
  assert.ok(handler.includes("if (!(await requireCsrf(request, session)))"));
  assert.ok(handler.includes('newPassword.length < 12 || newPassword.length > 256'));
  assert.ok(handler.includes('verifyPassword(currentPassword, user.password_hash)'));
  assert.ok(handler.includes("const passwordHash = await hashPassword(newPassword)"));
  assert.ok(handler.includes("must_change_password = 0"));
});

test("password change revokes every other active session but preserves the current session", () => {
  const handler = source.slice(source.indexOf("async function handleChangePassword"), source.indexOf("async function handleBootstrapAdmin"));
  assert.ok(handler.includes("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id <> ? AND revoked_at IS NULL"));
  assert.ok(handler.includes(".bind(new Date().toISOString(), session.user_id, session.session_id)"));
  assert.ok(handler.includes("env.DB.batch(["));
});


test("JSON request parsing requires JSON content type and enforces the 16 KiB body limit", () => {
  const parser = source.slice(source.indexOf("async function readJson"), source.indexOf("async function getSession"));
  assert.match(parser, /Content-Type/);
  assert.ok(parser.includes('const mediaType = type.split(";", 1)[0].trim().toLowerCase()'));
  assert.ok(parser.includes('mediaType !== "application/json"'));
  assert.match(parser, /await request\.text\(\)/);
  assert.match(parser, /encoder\.encode\(raw\)\.byteLength > 16384/);
  assert.match(parser, /throw new Error\("Request is too large\."\)/);
  assert.match(parser, /return JSON\.parse\(raw\)/);
});

test("authentication and bootstrap handlers fail closed when JSON parsing rejects a request", () => {
  for (const name of ["handleLogin", "handleBootstrapAdmin", "handleChangePassword"]) {
    const start = source.indexOf("async function " + name);
    assert.notEqual(start, -1, "Missing handler: " + name);
    const next = source.indexOf("\nasync function ", start + 1);
    const handler = source.slice(start, next === -1 ? source.length : next);
    assert.match(handler, /try \{ body = await readJson\(request\); \} catch \{/);
    assert.match(handler, /return json\(\{ error: "Invalid request\." \}, 400\)/);
  }
});


test("Admin profile GET exposes only the active administrator username", () => {
  const handler = source.slice(source.indexOf("async function handleAdminProfile"), source.indexOf("async function handleAdminAuditLogs"));
  const getHandler = handler.slice(0, handler.indexOf('if (request.method === "PATCH")'));
  assert.ok(handler.includes("requireAdmin(request, env)"));
  assert.match(getHandler, /request\.method === "GET"[\s\S]*?SELECT username FROM users WHERE id = \? AND role = 'admin' AND is_active = 1/);
  assert.match(getHandler, /return json\(\{ profile: \{ username: profile\.username \} \}\)/);
  assert.doesNotMatch(getHandler, /password_hash|token_hash|csrf_token_hash|passwordHash/);
});

test("Admin profile username changes require CSRF, password reauthentication, uniqueness and audit logging", () => {
  const handler = source.slice(source.indexOf("async function handleAdminProfile"), source.indexOf("async function handleAdminAuditLogs"));
  assert.match(handler, /request\.method === "PATCH"[\s\S]*?isSameOrigin\(request\)[\s\S]*?requireCsrf\(request, auth\.session\)/);
  assert.match(handler, /verifyPassword\(currentPassword, current\.passwordHash\)/);
  assert.match(handler, /SELECT id FROM users WHERE username = \? COLLATE NOCASE AND id <> \?/);
  assert.match(handler, /UPDATE users SET username = \?, updated_at = \? WHERE id = \? AND role = 'admin'/);
  assert.match(handler, /admin\.username\.change/);
  assert.match(handler, /previousUsername: current\.username, newUsername: username/);
  assert.match(handler, /allow: "GET, PATCH"/);
});
