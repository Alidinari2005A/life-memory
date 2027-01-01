# PostgreSQL backups (LM-288)

Recurring, verified backups of the production LIFE MEMORY database, using
`pg_dump --format=custom` compressed with gzip.

## What is backed up

- `backend/scripts/backup.mjs` dumps the PostgreSQL database referenced by
  `DATABASE_URL` (including `users`, `memories`, `categories`, `tags`,
  `memory_tag`, `media_files` metadata, `memory_embeddings` with pgvector
  values, conversations and messages).
- `MEDIA_STORAGE_DIR` holds the uploaded private files referenced by
  `media_files`. Back up that persistent volume separately (for example with
  `restic`/`borg` or a nightly snapshot) using the same schedule and retention.
  Restoring the database alone will leave broken media file references.

Credentials are read from `DATABASE_URL` (or `backend/.env`) and passed to
`pg_dump` via `PGPASSWORD`; the password is never written to backup files,
logs or process arguments.

## Schedule and retention

Defaults: daily at 02:15, keep `BACKUP_RETENTION_DAYS=14` days and at most
`BACKUP_MAX_COUNT=30` archives named `life-memory-YYYYMMDDTHHMMSSZ.dump.gz`.
Rotation always keeps the newest archive.

Linux (systemd timer):

```bash
sudo cp deploy/life-memory-backup.service deploy/life-memory-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now life-memory-backup.timer
systemctl list-timers life-memory-backup.timer
```

Or use `deploy/backup.cron` with cron. On any platform:

```bash
npm run backup -w @life-memory/backend           # run once now
npm run backup -w @life-memory/backend -- --dry-run  # print plan, no DB call
```

Each run verifies the gzip stream before publishing the `.tmp` file as final,
optionally runs `pg_restore --list` when `PG_RESTORE` is configured, and appends
a JSON line to `BACKUP_DIR/backup.log` (file name, size, retention, rotated files).

Install `pg_dump`/`pg_restore` client tools matching the PostgreSQL server
version (18.x), or point `PG_DUMP` / `PG_RESTORE` at their absolute paths.

## Restore procedure

1. Stop the API so no writes occur during the restore.
2. Restore into a fresh database (never overwrite a live DB blindly). Prisma-style
   `DATABASE_URL` values often include `?schema=public`, which `pg_restore` rejects
   (`invalid URI query parameter: "schema"`), so strip that parameter first while
   keeping TLS options such as `sslmode`:

   ```bash
   CLEAN_URL=$(node -e "const u=new URL(process.env.DATABASE_URL);u.searchParams.delete('schema');process.stdout.write(u.toString())")
   gunzip -c /srv/life-memory/backups/life-memory-20270101T021500Z.dump.gz \
     | pg_restore --clean --if-exists --no-owner --no-privileges \
       --dbname="$CLEAN_URL"
   ```

3. Restore `MEDIA_STORAGE_DIR` from the volume backup to the same path.
4. Verify extensions and the pgvector HNSW index survived:

   ```sql
   SELECT extname FROM pg_extension WHERE extname IN ('vector', 'citext');
   SELECT indexname FROM pg_indexes
   WHERE tablename = 'memory_embeddings'
     AND indexname = 'memory_embeddings_embedding_hnsw_idx';
   ```

5. Run `npm run db:status -w @life-memory/backend` and the smoke tests in
   [deployment.md](./deployment.md#7-smoke-test), then restart the API.

## Restore drill

At least once per release, restore the latest archive into a throwaway database,
run `pg_restore --list` (or the equivalent integrity check), and confirm row
counts for `users`, `memories`, `media_files` and `memory_embeddings` match the
source. Rotate backups to off-site/storage with immutability or versioning so a
compromised host cannot delete all recovery points.
