import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { createGunzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { Writable } from 'node:stream';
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

test('runBackup verifies a large archive with pg_restore without hanging or leaving temp files', { timeout: 30000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lm-backup-stream-'));
  const node = process.execPath;
  const win = process.platform === 'win32';
  const ext = win ? '.cmd' : '.sh';
  const dumpScript = join(dir, `fake-dump${ext}`);
  const restoreScript = join(dir, `fake-restore${ext}`);
  const dumpJs = join(dir, 'fake-dump.mjs');
  const restoreJs = join(dir, 'fake-restore.mjs');

  await writeFile(
    dumpJs,
    'const chunk=Buffer.alloc(65536,65);for(let i=0;i<32;i++)process.stdout.write(chunk);\n',
  );
  await writeFile(
    restoreJs,
    `import { readFile } from 'node:fs/promises';\n` +
      'await readFile(process.argv[3]);\n' +
      'const chunk=Buffer.alloc(65536,66);for(let i=0;i<64;i++)process.stdout.write(chunk);\n',
  );
  await writeFile(dumpScript, win ? `@echo off\r\n"${node}" "${dumpJs}" %*\r\n` : `#!/bin/sh\nexec "${node}" "${dumpJs}" "$@"\n`, win ? {} : { mode: 0o700 });
  await writeFile(restoreScript, win ? `@echo off\r\n"${node}" "${restoreJs}" %*\r\n` : `#!/bin/sh\nexec "${node}" "${restoreJs}" "$@"\n`, win ? {} : { mode: 0o700 });

  const backupDir = join(dir, 'backups');
  try {
    const result = await runBackup({
      env: {
        DATABASE_URL: 'postgresql://u:p@localhost:5432/life_memory?schema=public',
        BACKUP_DIR: backupDir,
        PG_DUMP: dumpScript,
        PG_RESTORE: restoreScript,
      },
    });
    assert.equal(result.dryRun, false);
    let bytes = 0;
    await pipeline(
      createReadStream(result.path),
      createGunzip(),
      new Writable({ write(chunk, _e, cb) { bytes += chunk.length; cb(); } }),
    );
    assert.equal(bytes, 32 * 65536);
    const files = await readdir(backupDir);
    assert.equal(files.some((f) => f.endsWith('.tmp') || f.endsWith('.verify')), false);
    assert.ok(files.includes('backup.log'));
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
