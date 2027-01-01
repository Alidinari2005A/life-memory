import { spawn } from 'node:child_process';
import { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGunzip, createGzip } from 'node:zlib';
import dotenv from 'dotenv';

/**
 * Recurring PostgreSQL backup for LIFE MEMORY (LM-288).
 *
 * Uses pg_dump's custom format compressed with gzip, verifies the archive, and
 * rotates old backups by age and count. Credentials from DATABASE_URL are never
 * written to disk or passed on the command line (only via PGPASSWORD).
 *
 * Usage:
 *   node scripts/backup.mjs [--dry-run] [--once]
 * Env:
 *   DATABASE_URL, BACKUP_DIR (default backend/backups),
 *   BACKUP_RETENTION_DAYS (default 14), BACKUP_MAX_COUNT (default 30),
 *   PG_DUMP (path to pg_dump), PG_RESTORE (path to pg_restore)
 */

const here = dirname(fileURLToPath(import.meta.url));
const backendRoot = resolve(here, '..');
dotenv.config({ path: join(backendRoot, '.env') });

const BACKUP_NAME = /^life-memory-\d{8}T\d{6}Z\.dump\.gz$/;

/** Timestamp encoded in the backup filename (UTC, lexicographically sortable). */
function parseBackupTime(name) {
  const match = name.match(
    /^life-memory-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z\.dump\.gz$/,
  );
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match;
  return Date.UTC(+year, +month - 1, +day, +hour, +minute, +second);
}

export function backupFileName(date = new Date()) {
  const stamp = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return `life-memory-${stamp}.dump.gz`;
}

export function parseRetention(env = process.env) {
  const days = Number(env.BACKUP_RETENTION_DAYS ?? 14);
  const maxCount = Number(env.BACKUP_MAX_COUNT ?? 30);
  if (!Number.isInteger(days) || days < 1) throw new Error('BACKUP_RETENTION_DAYS must be >= 1');
  if (!Number.isInteger(maxCount) || maxCount < 1) throw new Error('BACKUP_MAX_COUNT must be >= 1');
  const dir = env.BACKUP_DIR ? resolve(env.BACKUP_DIR) : join(backendRoot, 'backups');
  return { days, maxCount, dir };
}

/** Strip the password from DATABASE_URL so it never appears in process listings. */
export function parseDatabaseUrl(databaseUrl) {
  if (!databaseUrl) throw new Error('DATABASE_URL is required for database backups');
  let url;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL URL');
  }
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    throw new Error('DATABASE_URL must use the postgresql: scheme');
  }
  const password = url.password ? decodeURIComponent(url.password) : undefined;
  url.password = '';
  // Prisma appends ?schema=public; libpq/pg_dump rejects unknown URI parameters.
  url.searchParams.delete('schema');
  return { dbname: url.toString(), password };
}

export function buildPgDumpArgs(dbname, pgDump = 'pg_dump') {
  return [pgDump, '--format=custom', '--no-owner', '--no-privileges', `--dbname=${dbname}`];
}

/** Keep the newest backups within both the age and count limits. */
export async function rotateBackups(dir, { days, maxCount, now = new Date() } = {}) {
  await mkdir(dir, { recursive: true });
  const entries = await readdir(dir);
  const backups = [];
  for (const name of entries) {
    const time = parseBackupTime(name);
    if (time === null) continue;
    backups.push({ name, path: join(dir, name), time });
  }
  backups.sort((a, b) => b.time - a.time || b.name.localeCompare(a.name));

  const cutoff = now.getTime() - days * 24 * 60 * 60 * 1000;
  const removed = [];
  for (let index = 0; index < backups.length; index += 1) {
    const item = backups[index];
    if (index >= maxCount || (index > 0 && item.time < cutoff)) {
      await rm(item.path, { force: true });
      removed.push(item.name);
    }
  }
  return { kept: backups.length - removed.length, removed };
}

/** Windows cannot spawn .cmd/.bat directly without a shell (Node EINVAL guard). */
const needsShell = (cmd) => process.platform === 'win32' && /\.(cmd|bat)$/i.test(cmd);

/** Run pg_restore for archive verification; discard stdout so large TOCs cannot hang. */
function run(cmd, args, { env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env, shell: needsShell(cmd), stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} exited with code ${code}: ${stderr.trim().slice(0, 800)}`));
    });
  });
}

/** Stream pg_dump stdout through gzip into an atomic temporary file. */
async function dumpToArchive({ dbname, password, target, pgDump, pgRestore }) {
  const tmp = `${target}.tmp`;
  const verifyTmp = `${target}.verify`;
  const args = buildPgDumpArgs(dbname, pgDump);
  await mkdir(dirname(target), { recursive: true });

  try {
    const child = spawn(args[0], args.slice(1), {
      env: { ...process.env, ...(password !== undefined ? { PGPASSWORD: password } : {}) },
      shell: needsShell(args[0]),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    const childDone = new Promise((resolve, reject) => {
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`pg_dump exited with code ${code}: ${stderr.trim().slice(0, 800)}`));
      });
    });
    // Await both the process and the full pipeline flush before verifying tmp.
    await Promise.all([
      childDone,
      pipeline(child.stdout, createGzip(), createWriteStream(tmp, { mode: 0o600 })),
    ]);

    // Verify the gzip container before publishing the backup (streaming, no RAM spike).
    let uncompressedBytes = 0;
    const counter = new Writable({
      write(chunk, _encoding, callback) {
        uncompressedBytes += chunk.length;
        callback();
      },
    });
    await pipeline(createReadStream(tmp), createGunzip(), counter);
    if (uncompressedBytes < 32) {
      throw new Error('Backup archive is empty or truncated');
    }
    if (pgRestore) {
      await pipeline(
        createReadStream(tmp),
        createGunzip(),
        createWriteStream(verifyTmp, { mode: 0o600 }),
      );
      try {
        await run(pgRestore, ['--list', verifyTmp]);
      } finally {
        await rm(verifyTmp, { force: true });
      }
    }
    await rename(tmp, target);
    const info = await stat(target);
    return { path: target, bytes: info.size };
  } catch (error) {
    await Promise.all([rm(tmp, { force: true }), rm(verifyTmp, { force: true })]);
    throw error;
  }
}

export async function runBackup({ env = process.env, now = new Date(), dryRun = false } = {}) {
  const retention = parseRetention(env);
  const { dbname, password } = parseDatabaseUrl(env.DATABASE_URL);
  const name = backupFileName(now);
  const target = join(retention.dir, name);
  const args = buildPgDumpArgs(dbname, env.PG_DUMP ?? 'pg_dump');

  if (dryRun) {
    return {
      dryRun: true,
      command: args.join(' '),
      target,
      rotation: { kept: 'unchanged', removed: [] },
    };
  }

  const archive = await dumpToArchive({
    dbname,
    password,
    target,
    pgDump: env.PG_DUMP ?? 'pg_dump',
    pgRestore: env.PG_RESTORE,
  });
  const rotation = await rotateBackups(retention.dir, { ...retention, now });
  const entry = {
    at: now.toISOString(),
    file: name,
    bytes: archive.bytes,
    retentionDays: retention.days,
    maxCount: retention.maxCount,
    removed: rotation.removed,
  };
  await mkdir(retention.dir, { recursive: true });
  await writeFile(join(retention.dir, 'backup.log'), `${JSON.stringify(entry)}\n`, { flag: 'a' });
  return { dryRun: false, ...archive, rotation, entry };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dryRun = process.argv.includes('--dry-run');
  const result = await runBackup({ dryRun });
  console.log(`[backup] ${JSON.stringify(result)}`);
}
