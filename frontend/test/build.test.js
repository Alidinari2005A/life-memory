import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { verifyBuild } from '../scripts/verify-build.mjs';

async function makeDist(files) {
  const dir = await mkdtemp(join(tmpdir(), 'lm-build-'));
  for (const [name, content] of Object.entries(files)) {
    const path = join(dir, name);
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, content, 'utf8');
  }
  return dir;
}

const VALID = {
  'index.html': '<script type="module" src="/assets/index-abc12345.js"></script><link rel="stylesheet" href="/assets/index-def67890.css">',
  'assets/index-abc12345.js': 'const api="https://app.example.com";console.log(api);',
  'assets/index-def67890.css': 'body{margin:0}',
};

test('verifyBuild accepts a hashed production bundle with the baked API URL', async () => {
  const dir = await makeDist(VALID);
  try {
    const result = await verifyBuild(dir, { expectedApiUrl: 'https://app.example.com' });
    assert.equal(result.assets.length, 2);
    assert.ok(result.totalBytes > 0);
    assert.deepEqual(result.referenced, [
      '/assets/index-abc12345.js',
      '/assets/index-def67890.css',
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('verifyBuild rejects index.html references to missing assets', async () => {
  const dir = await makeDist({
    'index.html': '<script type="module" src="/assets/index-abc12345.js"></script><link rel="stylesheet" href="/assets/index-def67890.css">',
    'assets/index-abc12345.js': 'const api="https://app.example.com";',
  });
  try {
    await assert.rejects(verifyBuild(dir), /missing asset/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('verifyBuild rejects missing index, forbidden files and localhost fallback', async () => {
  const missing = await makeDist({ 'assets/index-abc12345.js': 'console.log(1);' });
  try {
    await assert.rejects(verifyBuild(missing), /index.html is missing/);
  } finally {
    await rm(missing, { recursive: true, force: true });
  }

  const leaked = await makeDist({ ...VALID, '.env.production': 'VITE_API_URL=https://x' });
  try {
    await assert.rejects(verifyBuild(leaked), /Forbidden files/);
  } finally {
    await rm(leaked, { recursive: true, force: true });
  }

  const fallback = await makeDist({
    ...VALID,
    'assets/index-abc12345.js': 'const api="http://localhost:4000";console.log(api);',
  });
  try {
    await assert.rejects(
      verifyBuild(fallback, { expectedApiUrl: 'https://app.example.com' }),
      /VITE_API_URL/,
    );
  } finally {
    await rm(fallback, { recursive: true, force: true });
  }
});
