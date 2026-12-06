# MedLink Operations Runbook

## 1. Environments
| Environment | Hosting | Database | Branch |
|---|---|---|---|
| Production | Render web service `medlink` | Neon branch `production` | `main` |
| Staging | Render web service `medlink-staging` | Neon branch `staging` (created from production, no real data) | `staging` |
Staging receives every change first. Only after it works is `staging` merged into `main`.

## 2. Configuration (environment variables, never in code)
| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Neon connection string (secret) |
| `JWT_SECRET` | Signs login tokens; at least 32 characters. The server refuses to start without it. |
| `SEED_PASSWORD` | Password for demo accounts, used only when the database has no users |
| `RESET_PASSWORDS_TO` | One-time reset of every account's password. Remove it after one deploy. |
| `VISIT_TTL_HOURS` | How long an open visit grants access (default 48) |
| `DB_SSL_INSECURE` | Set to `1` only if certificate verification fails (not recommended) |

## 3. Delivery pipeline
1. Commit to a branch, open a pull request. GitHub Actions (`ci.yml`) runs unit tests, syntax checks and a Docker build.
2. Merge to `staging`: Render deploys staging automatically. Check `/readyz` and run the demo script.
3. Merge to `main`: Render deploys production, waiting for `/readyz` to pass before routing traffic.
4. Database changes are SQL files in `migrations/`, applied automatically and once at start-up (table `schema_migrations`). Never edit the live database by hand: add a migration.

## 4. Rollback
- Application: Render, service page, Deploys, choose the previous deploy, Rollback.
- Database: migrations only move forward. Write a new migration to undo a change. For data loss, restore from backup (section 6).

## 5. Monitoring
- `/healthz` liveness, `/readyz` readiness (also checks the database), `/api/admin/metrics` (admin only: uptime, request and error counts, denied requests, failed logins, unreviewed emergency accesses, pool state).
- Logs: one JSON line per request with request id, route, status, duration, user id (no patient data). Search the Render log by `"status":5` for server errors.
- Alerts: add a free uptime monitor on `https://<service>/readyz` with email alerts.
- Security review: weekly, open Admin, Emergency access review, and Verify audit integrity.

## 6. Backup and restore
- Backup: GitHub Actions `backup.yml` runs weekly and on demand, storing a `pg_dump` file as an artifact for 14 days. Store `DATABASE_URL` as a repository secret. (Production would encrypt backups and keep them outside the repository.) Neon also keeps point-in-time history; check the retention allowed on your plan.
- Restore test (do once before the demo): create a Neon branch `restore-test`, then
  `pg_restore --no-owner -d "<restore-test connection string>" medlink-YYYY-MM-DD.dump`
  and confirm `SELECT count(*) FROM patients;` matches.

## 7. Incident checklist
1. Is `/readyz` failing? If yes: Neon console (database up?), then Render logs.
2. Recent deploy? Roll back.
3. Suspected misuse? Disable the account (Admin, Staff), review the audit log, verify audit integrity.

## 8. Known limits of the free tier (stated honestly)
Single region and single instance (no failover); the service sleeps after 15 idle minutes; no guaranteed availability or support. Production would use an always-on paid instance, multiple instances, a replicated database and written availability targets.
