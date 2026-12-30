# KPRV School Portal — Security Operations Runbook

**Scope:** Staging and production operations for the K.P. Rose Valley School portal.  
**Working branch:** `website-premium-upgrade`  
**Status:** Operational guidance; school-owner approval and environment-specific values are still required.

## 1. Safety boundaries

- Keep development, staging, and production credentials separate.
- Use synthetic test accounts and synthetic student records in staging.
- Never place real student data, passwords, session tokens, Cashfree secrets, or bootstrap tokens in source control, screenshots, tickets, or CI logs.
- Do not enable live payments, run production migrations, change DNS, or deploy a release without explicit school-owner approval.
- Attendance is outside the current portal scope.

## 2. Initial administrator bootstrap

1. Confirm the deployment is the intended staging environment and its database is the staging D1 database.
2. Set `ADMIN_BOOTSTRAP_TOKEN` as a secret in the staging environment. It must be at least 32 characters and must not be reused elsewhere.
3. Use the one-time bootstrap flow to create the first administrator.
4. Confirm the Admin can sign in and is prompted to use a unique private password where applicable.
5. Immediately remove or rotate the bootstrap secret after successful setup.
6. Verify a second bootstrap attempt is rejected and that missing/short secrets fail closed.
7. Never share an administrator password in chat, email, source files, or an audit-log detail field. Use the supported reset flow and hand a temporary password directly to its intended user through an approved private channel.

## 3. Account and access review

- Review active Admin, Teacher, Student, and Parent accounts at least once per school term and whenever staff/guardian access changes.
- Deactivate accounts promptly when access is no longer required.
- Confirm Parent-child links with authorized school records before changing them.
- Confirm Teacher class/section assignments with the school administrator.
- Password resets must issue temporary credentials that require a first-login password change; existing password hashes must never be displayed or recoverable.
- Investigate unexpected Admin actions and account changes before restoring access.

## 4. Audit-log handling and retention

- Audit logs contain security-relevant metadata. Restrict access to authenticated Admin users and approved operators.
- Do not put passwords, password hashes, session tokens, CSRF tokens, bootstrap secrets, payment secrets, or unnecessary student personal information in audit details.
- Review unusual account, assignment, fee, import, and administrator events at least monthly and after any suspected incident.
- **No automatic deletion or truncation is authorized by this runbook.** The school owner must approve a retention period and archive/deletion procedure after reviewing applicable school, financial, and legal recordkeeping requirements.
- Before any approved cleanup, export and verify an access-controlled backup, record the approval and date, test the procedure on staging, and preserve records subject to a dispute, investigation, payment reconciliation, or legal hold.
- Record the approved retention period, approver, effective date, archive location, and cleanup verification in the release checklist before implementing a scheduled cleanup job.

## 5. Database backup and restore

- Define an owner, frequency, retention, encryption/access controls, and recovery-point objective for D1 backups before production launch.
- Keep backups separate from the application deployment and limit access to named operators.
- Never use a production backup as a casual test fixture. Use synthetic staging data.
- Test restore into an isolated staging database before relying on a backup.
- After restore, verify schema migrations, account/session behavior, fee/payment references, receipt numbering, and audit-log continuity.
- Record backup timestamp, source environment, restore target, operator, verification results, and any data gap. Do not claim a backup is recoverable until a restore test succeeds.

## 6. Cashfree payment operations

- Use Cashfree Sandbox credentials only in staging until the school owner approves the provider account, settlement bank account, fees/taxes, refund handling, and live launch.
- Store provider secrets as environment secrets; never expose them to browser code or commit them.
- Test successful, failed, cancelled, interrupted/retried, duplicate-webhook, invalid-signature, amount/order-mismatch, and receipt-ownership scenarios in Sandbox.
- Reconcile successful payments against provider records and school fee records before issuing a production sign-off.
- A payment receipt is shown only after server-side verification or a verified webhook; never treat a browser redirect alone as proof of payment.
- Do not run live transactions as part of development or CI.

## 7. Incident response

1. Record the time, environment, affected feature, and observed behavior without copying secrets or unnecessary student data.
2. Restrict or deactivate the affected account/key where appropriate; preserve relevant audit and provider records.
3. Notify the designated school owner/operator through the approved channel.
4. Rotate exposed credentials and revoke affected sessions/tokens.
5. Investigate using staging reproduction and sanitized logs.
6. Restore service only after the cause is addressed and regression checks pass.
7. Record impact, actions, approvals, recovery evidence, and follow-up work.

## 8. Release gate

Before production approval, attach evidence for:
- Successful CI on the exact release commit.
- Staging Admin bootstrap and secret removal/rotation.
- Role isolation and account lifecycle checks with synthetic accounts.
- Android/tablet and desktop review.
- Backup restore rehearsal.
- Cashfree Sandbox scenario results and school approval of settlement/refund arrangements.
- Audit-log retention approval and operational owner.
- Verified production domain, deployment target, rollback plan, and explicit school-owner authorization.

**Current release state:** Not approved for production. This document does not itself authorize deployment, data migration, live payments, or audit-log deletion.
