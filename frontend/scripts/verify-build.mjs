import assert from 'node:assert/strict';
import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';

/**
 * Verify the Vite production build output (LM-286).
 *
 * Checks that dist/index.html references hashed assets, that VITE_API_URL was
 * baked in at build time (no localhost fallback), and that no secrets, source
 * maps or dependency trees leaked into the published directory.
 */

const here = dirname(fileURLToPath(import.meta.url));
const frontendRoot = resolve(here, '..');
const defaultDist = join(frontendRoot, 'dist');
const HASHED_ASSET = /\/assets\/[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8,}\.(js|css)\b/;

async function walk(dir, root = dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await walk(path, root));
    else files.push(relative(root, path).split('\\').join('/'));
  }
  return files.sort();
}

export async function verifyBuild(distDir = defaultDist, { expectedApiUrl } = {}) {
  const files = await walk(distDir);
  assert.ok(files.includes('index.html'), 'dist/index.html is missing');

  const forbidden = files.filter((file) =>
    /(^|\/)\.env(\.|$)|node_modules\/|\.map$|\.env\.production$/i.test(file),
  );
  assert.deepEqual(forbidden, [], `Forbidden files in build output: ${forbidden.join(', ')}`);

  const html = await readFile(join(distDir, 'index.html'), 'utf8');
  const referenced = [...html.matchAll(new RegExp(HASHED_ASSET, 'g'))].map((m) => m[0]);
  assert.ok(referenced.some((ref) => ref.endsWith('.js')), 'index.html has no hashed JS bundle');
  assert.ok(referenced.some((ref) => ref.endsWith('.css')), 'index.html has no hashed CSS bundle');

  for (const ref of referenced) {
    const assetPath = ref.replace(/^\//, '');
    assert.ok(
      files.includes(assetPath),
      `index.html references a missing asset: ${assetPath}`,
    );
  }

  const assetFiles = files.filter((file) => file.startsWith('assets/'));
  assert.ok(assetFiles.length > 0, 'dist/assets is empty');

  let totalBytes = 0;
  for (const file of files) {
    const info = await stat(join(distDir, file));
    assert.ok(info.size > 0, `Empty build file: ${file}`);
    totalBytes += info.size;
  }

  const jsAssets = assetFiles.filter((file) => file.endsWith('.js'));
  const jsContents = await Promise.all(
    jsAssets.map((file) => readFile(join(distDir, file), 'utf8')),
  );
  const joinedJs = jsContents.join('\n');

  if (expectedApiUrl) {
    assert.ok(
      joinedJs.includes(expectedApiUrl),
      `VITE_API_URL (${expectedApiUrl}) was not baked into the bundle`,
    );
    assert.equal(
      joinedJs.includes('http://localhost:4000'),
      false,
      'Production bundle still contains the localhost:4000 fallback',
    );
  }

  return { files, assets: assetFiles, totalBytes, referenced };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Match Vite's build-time resolution: real env vars first, then
  // frontend/.env.production (via Vite's loadEnv). Fail loudly when unset so a
  // bundle with the localhost fallback can never pass verification.
  const prodEnv = loadEnv('production', frontendRoot, 'VITE_');
  const expectedApiUrl = process.env.VITE_API_URL || prodEnv.VITE_API_URL;
  if (!expectedApiUrl) {
    console.error(
      '[verify-build] FAIL: VITE_API_URL is not set. Set it in the environment or ' +
        'frontend/.env.production (copy frontend/.env.production.example) before building.',
    );
    process.exitCode = 1;
  } else {
    const result = await verifyBuild(defaultDist, { expectedApiUrl });
    console.log(
      `[verify-build] OK: ${result.files.length} files, ${result.assets.length} hashed assets, ` +
        `${(result.totalBytes / 1024).toFixed(1)} KiB, VITE_API_URL=${expectedApiUrl}`,
    );
  }
}
