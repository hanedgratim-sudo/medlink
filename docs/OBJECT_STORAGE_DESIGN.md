---
title: "MedLink: Object Storage for Medical Images"
subtitle: "Design document (report section)"
---

# 1. Problem

Medical images (X-rays and similar) are currently stored as raw bytes inside the PostgreSQL table `imaging_records`. This is simple and keeps all data and all access control in one place, but it does not scale: the database grows quickly (the free database plan is limited), backups and restores become slow, queries compete with large binary transfers, and the database becomes the only place that can ever serve a file.

# 2. Goals and non-goals

| Goals | Non-goals |
|---|---|
| Keep image files outside the database | Replacing the access-control model |
| Keep every access decision in the application server (same role, license, treatment-relationship and emergency rules) | Medical imaging standards (DICOM, a PACS) |
| Be able to switch back and forth safely | Image processing, thumbnails, virus scanning (future work) |
| Leave existing images readable at all times | A public or shared-link download mechanism |
| Fail safely and visibly | |

# 3. Options considered

| Option | Description | Assessment |
|---|---|---|
| A. Keep in database (current) | Bytes in a `BYTEA` column | Simple and consistent, but does not scale |
| **B. Private bucket, server as gatekeeper (chosen)** | The file is stored in a private bucket. Every upload and every view passes through the application server, which applies the access rules and the audit log. | Keeps the security model unchanged. Costs some server bandwidth. |
| C. Temporary signed links | The server checks access, then gives the browser a short-lived link to download directly from storage | Saves server bandwidth, but a copied link works until it expires, and support depends on the provider. A later optimization. |
| D. Public bucket | Anyone with the address can read the file | Rejected: incompatible with medical privacy |

# 4. Decision and architecture

Images are stored in an **S3-compatible bucket** (Neon Object Storage: according to the provider's documentation it is S3-compatible, branch-aware, free during its beta period within usage limits (5 GB per project on the Free plan), and available in the Frankfurt region used by this project). The database keeps only the **metadata** (patient, visit, hospital, file name, type, report) and the **object key**. The bucket is private. Only the application server holds the credentials.

## 4.1 Upload flow

1. The doctor selects an image and saves. The browser sends it to the server.
2. The server checks authentication, the license, the `imaging.upload` permission, and that the doctor has an open visit with that patient at their own hospital.
3. The server verifies the file's real content (PNG, JPEG or WEBP, by its first bytes, never by its name) and its size (maximum 3 MB).
4. The server writes the object to the bucket under the key `imaging/<patient id>/<random id>`. The key contains no name or other personal data.
5. The server inserts the database row with the key. If this insert fails, the server deletes the object it just wrote, so no orphan file remains.
6. If the bucket is unavailable, the server answers "temporarily unavailable, nothing was saved" and writes nothing to the database.

## 4.2 View flow

1. The browser requests the image with its login token.
2. The server looks up the image's owner and runs the same access check used for the medical record (license, role, treatment relationship, or a justified emergency, with the audit entry).
3. Only after the check passes does the server read the object from the bucket (or the bytes from the row, for older images) and return it, with headers that forbid caching.
4. If the bucket is unavailable, the server answers with a clear temporary error.

## 4.3 Data model

One column is added by a versioned migration (`003_storage_key.sql`): `storage_key TEXT`. A row has either bytes in `file_data` (older images, or database mode) or a `storage_key` (bucket mode). The migration is additive and harmless in both modes.

# 5. The switch

| Setting | Meaning |
|---|---|
| `STORAGE_MODE=db` (default) | New images go into the database, as before. Merging the code changes nothing visible. |
| `STORAGE_MODE=bucket` | New images go into the bucket. Requires `STORAGE_BUCKET`, `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` (and `AWS_REGION`; path-style addressing is the default, as the provider requires, and `S3_FORCE_PATH_STYLE=0` turns it off). |

- **Reading works in both modes for both kinds of rows.** Switching never makes an existing image unreadable, provided the bucket settings remain configured while bucket-stored images exist.
- **Fail fast:** in bucket mode the server writes and deletes a probe object at start-up. Wrong credentials or bucket name stop the deployment with a clear message, instead of failing at the first upload.
- **Rollback:** setting the mode back to `db` and redeploying returns new uploads to the database.
- **Dark launch:** the change can be merged and deployed with the default mode (no behavior change), and switched on later as a separate, reversible step.

# 6. Security considerations

| Concern | Measure |
|---|---|
| Unauthorized access | Bucket is private. Credentials exist only in server environment variables. All reads go through the guarded endpoint. |
| Guessable addresses | Keys contain a random identifier. Access never depends on secrecy of the key. |
| Personal data in names | Keys contain only the internal patient id and a random id. |
| Malicious files | Type checked from real bytes, size limited, only three image types accepted. Virus scanning is future work. |
| Accountability | Every view is audited as before (record read, with emergency flag if used). |
| Secrets | Credentials are not in the code or the repository, only in the hosting service's settings. |
| Encryption | Transport is encrypted (HTTPS). Encryption at rest depends on the provider and must be confirmed in its documentation. |

# 7. Consistency, failure handling and backup

- **Two stores, one record.** The order "write object, then write row, delete object if the row fails" prevents orphan files in the normal failure case. A crash between the two steps could still leave an orphan, so a periodic reconciliation job (list objects, compare with rows) is a future improvement.
- **Backup must now cover two stores.** The current weekly `pg_dump` backs up only the database. After enabling the bucket, a restored database would point to objects that must also exist. The plan is to back up or replicate the bucket as well, and test a combined restore. Neon documents that its storage branches with the project, which also supports creating a consistent test copy of both.
- **Lifecycle rules** in Neon's storage are stored but not executed according to its documentation, so automatic expiry cannot be relied on.
- **Availability:** a bucket outage makes images unavailable, but not the rest of the record. The server reports this explicitly with HTTP 502.

# 8. Migration of existing images

Existing images stay in the database and stay readable (no action needed). An optional script, `scripts/migrate-images-to-bucket.js`, copies them: it runs as a dry run by default, with `--apply` it uploads each image and verifies it by reading it back, and with `--clear` it then empties the database copy. It requires a computer with Node and the same environment variables as the server.

# 9. Testing plan

| Level | What | Status |
|---|---|---|
| Unit | Seven automatic tests of the storage layer with an in-memory fake bucket: database mode, bucket mode, reading both kinds of rows in both modes, removal, start-up check, missing-object error, configuration validation | Written and passing |
| Integration | Upload and view against a real bucket on a staging service with a Neon branch database | To do before any production switch |
| Failure | Wrong credentials (the server must refuse to start), bucket unreachable (HTTP 502), database failure after upload (object removed) | To do on staging |
| Regression | Existing images remain viewable after the switch and after switching back | To do on staging |

# 10. Deployment plan

1. Develop on a separate Git branch (`object-storage`), after freezing the working version (release tag, downloaded copy, database branch and backup file). The pull request runs the automated tests and the container build. Deployment is not triggered by pull requests.
2. Create a Neon branch of the production database. Branches inherit buckets copy-on-write and keep separate storage, so uploads on the test branch are invisible to production. Create a bucket on the test branch. Deploy the branch to a separate staging service with those settings and `STORAGE_MODE=bucket`. Run the integration, failure and regression tests.
3. Merge to `main` with the production mode left at `db`. The migration runs, behavior does not change.
4. Create the production bucket, add its settings, set `STORAGE_MODE=bucket`, and watch the start-up check and a test upload.
5. If anything is wrong, set `STORAGE_MODE=db` and redeploy.

# 11. Risks and limitations

- The provider's object storage is a **beta** feature, free within usage limits during beta. Its terms may change, and it is offered only in some regions (Frankfurt is one of them).
- The provider documents that path-style addressing is required and that credentials are scoped to one branch. The code follows both, but they were taken from documentation, not from a live account in this work.
- The bucket code path has been tested only against an in-memory fake, not a real bucket.
- Server-proxied downloads use server bandwidth. Signed links are a possible later optimization.
- Vendor lock-in is limited, since the S3 API is supported by most providers.

# 12. Conclusion

Moving images to object storage separates large files from transactional data, and the chosen design preserves the existing security model by keeping the application server as the single gatekeeper. A reversible switch and the ability to read both storage kinds make the change safe to introduce. The design is implemented and unit-tested, and is ready for staging tests on a real bucket.
