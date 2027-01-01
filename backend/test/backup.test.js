import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import {
  backupFileName,
  buildPgDumpArgs,
  parseDatabaseUrl,
  parseRetention,
  rotateBackups,
  runBackup,
} from '../scripts/backup.mjs';

test('backupFileName and parseRetention produce deterministic names and defaults', () => {
  assert.equal(
    backupFileName(new Date('2027-01-01T02:15:00.000Z')),
    'life-memory-20270101T021500Z.dump.gz',
  );
  const retention = parseRetention({ BACKUP_DIR: '/tmp/lm-backups' });
  assert.equal(retention.days, 14);
  assert.equal(retention.maxCount, 30);
  assert.equal(retention.dir, resolve('/tmp/lm-backups'));
  assert.throws(() => parseRetention({ BACKUP_RETENTION_DAYS: '0' }), /RETENTION_DAYS/);
});

test('parseDatabaseUrl removes credentials from the dump target', () => {
  const { dbname, password } = parseDatabaseUrl(
    'postgresql://lm_user:s3cr%40t@db.example.com:5432/life_memory?sslmode=require',
  );
  assert.equal(password, 's3cr@t');
  assert.equal(dbname.includes('s3cr'), false);
  assert.equal(dbname.includes('life_memory'), true);
  assert.equal(dbname.includes('sslmode=require'), true);

  // Prisma URLs include ?schema=public which pg_dump rejects.
  const prisma = parseDatabaseUrl('postgresql://u:p@localhost:5432/life_memory?schema=public');
  assert.equal(prisma.dbname.includes('schema='), false);
  assert.deepEqual(buildPgDumpArgs(dbname, '/usr/bin/pg_dump').slice(0, 3), [
    '/usr/bin/pg_dump',
    '--format=custom',
    '--no-owner',
  ]);
  assert.throws(() => parseDatabaseUrl(''), /DATABASE_URL/);
  assert.throws(() => parseDatabaseUrl('mysql://localhost/db'), /postgresql/);
});

test('rotateBackups keeps the newest archives by age and count', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lm-backup-'));
  try {
    const now = new Date('2027-01-15T12:00:00.000Z');
    const days = [1, 3, 10, 20, 40];
    for (const age of days) {
      const date = new Date(now.getTime() - age * 24 * 60 * 60 * 1000);
      await writeFile(join(dir, backupFileName(date)), 'backup');
    }
    await writeFile(join(dir, 'backup.log'), 'log');

    const result = await rotateBackups(dir, { days: 14, maxCount: 3, now });
    assert.equal(result.kept, 3);
    assert.deepEqual(
      result.removed.sort(),
      [
        backupFileName(new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000)),
        backupFileName(new Date(now.getTime() - 40 * 24 * 60 * 60 * 1000)),
      ].sort(),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('runBackup --dry-run never touches the database or filesystem', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lm-backup-dry-'));
  try {
    const result = await runBackup({
      env: {
        DATABASE_URL: 'postgresql://user:secret@localhost:5432/life_memory',
        BACKUP_DIR: dir,
      },
      dryRun: true,
    });
    assert.equal(result.dryRun, true);
    assert.equal(result.command.includes('secret'), false);
    assert.match(result.target, /life-memory-\d{8}T\d{6}Z\.dump\.gz$/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
