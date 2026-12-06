# MedLink: central multi-hospital patient record system (course project)
One central PostgreSQL database (Neon), one API (Node.js on Render), one web page served per hospital (`/h/zliten`, `/h/tripoli`, `/h/misurata`, `/h/zawia`).

Security: JWT login with bcrypt, login and search rate limiting, RBAC + licensed-professional check on every request, relationship-based access with expiring visits, break-glass with reviewed justification, tamper-evident audit log, image validation, security headers.

Operations: Dockerfile, `render.yaml` (infrastructure as code), CI with tests, versioned migrations, health endpoints, structured logs, staging environment, scheduled backups. See `docs/RUNBOOK.md`.

All data in this project is fictional. Do not store real patient data on free hosting that would be risky.
