# D1 Backup & Recovery Runbook

## Scope and current status

This document defines the safe backup and restore procedure for the K.P. Rose Valley School portal's Cloudflare D1 database. It is an operational checklist, not evidence that a backup has already been taken or a restore drill has passed.

The repository currently contains a development Worker configuration template only. Do not run remote commands until the school owner has explicitly approved production setup and the exact D1 database has been independently confirmed.

## Before any production backup

- Obtain explicit approval for the backup window and confirm the target Cloudflare account and D1 database name/ID.
- Confirm the database is the intended production database; never rely only on a local Wrangler alias.
- Confirm the operator has least-privilege access and MFA enabled.
- Ensure the destination is an approved private storage location with encryption at rest and in transit. Do not put SQL exports in this repository, public GitHub artifacts, chat messages, or an unencrypted personal device.
- Decide and document retention, access list, encryption/key custody, and deletion dates with the school owner. Do not invent a retention period.
- Record the current Worker version, migration list, backup operator, approval reference, and UTC timestamp.

## Export procedure (operator-run only after approval)

Run from `school-portal/` after configuring the correct, verified Wrangler account and database:

```sh
APPROVED_BACKUP_DIR="/absolute/path/to/approved/encrypted/storage"
BACKUP_FILE="$APPROVED_BACKUP_DIR/kprv-school-portal-YYYYMMDD-HHMMSS.sql"
npx wrangler d1 export kprv-school-portal-db --remote --output "$BACKUP_FILE"
sha256sum "$BACKUP_FILE"
```

Replace the directory with the approved encrypted storage mount outside the Git repository, and replace the timestamp with the actual UTC time. Do not use a folder inside the repository or an unencrypted personal folder. Never commit or upload the SQL dump to GitHub. Store the checksum separately in the approved backup record.

Record the export command result, file size, checksum, database identity, and operator. A successful command alone is not a verified backup; confirm the file exists, is non-empty, and its checksum can be recalculated.

## Restore drill (never overwrite production)

- Obtain separate approval for a restore drill.
- Create or nominate a separate empty staging D1 database. Verify its database ID before any write.
- Verify the backup checksum before use.
- Restore the SQL export into the staging database only, using the verified staging database name/ID and Wrangler's D1 execute command.
- Apply no production migrations and do not point the production Worker at the staging database.
- Run schema/migration checks and the full Worker + local D1 integration suite against staging.
- Validate row counts and representative relationships without exposing student/parent data in logs or screenshots.
- Record duration, errors, test results, and whether the restore was usable. Delete staging data only under the approved process.

Example command shape (set this only after independently verifying the staging database name):

```sh
STAGING_DATABASE_NAME="verified-staging-database"
APPROVED_BACKUP_DIR="/absolute/path/to/approved/encrypted/storage"
BACKUP_FILE="$APPROVED_BACKUP_DIR/kprv-school-portal-YYYYMMDD-HHMMSS.sql"
npx wrangler d1 execute "$STAGING_DATABASE_NAME" --remote --file "$BACKUP_FILE"
```

Do not copy/paste this command until the staging database has been confirmed. Never use the production database name for a restore drill.

## Recovery and rollback decision

A recovery event requires the school owner's approval and a documented incident record. Pause writes if appropriate, preserve the current database state before any recovery action, identify the last known-good backup and its checksum, restore to a separate database first, validate application compatibility, and prepare a rollback plan. Switching production traffic or replacing production data is a separate explicitly approved change.

## Current verification checklist

- [ ] Production D1 database identity and access controls confirmed.
- [ ] Approved encrypted backup destination and retention policy documented.
- [ ] First approved export completed and checksum independently verified.
- [ ] Restore drill completed against a separate staging database.
- [ ] Recovery time and data-loss objectives agreed with the school owner.
- [ ] Production rollback plan reviewed and approved.

**Current status:** No production D1 database is connected from this repository, no production backup has been taken, and no restore drill has been run. The steps above are a runbook only.
