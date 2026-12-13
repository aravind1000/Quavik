import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  prepareNativeRuntimeJar,
  resolveNativeDatabase,
} from './native-runtime.mjs';

const workspace = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixtureRoot = join(
  workspace,
  'backend',
  'target',
  'native-runtime-tests',
);
async function fixture(t) {
  await mkdir(fixtureRoot, { recursive: true });
  const root = await mkdtemp(join(fixtureRoot, 'case-'));
  await mkdir(join(root, 'backend', 'target'), { recursive: true });
  t.after(async () => {
    const target = resolve(root);
    assert.ok(target.startsWith(resolve(fixtureRoot) + sep));
    await rm(target, { recursive: true, force: true });
  });
  return root;
}
async function settings(root, value) {
  const directory = join(root, 'backend', 'data', 'runtime');
  await mkdir(directory, { recursive: true });
  const path = join(directory, 'native-settings.json');
  await writeFile(
    path,
    typeof value === 'string' ? value : JSON.stringify(value),
    { mode: 0o600 },
  );
  return path;
}

test('different builds get immutable content-addressed copies and never replace the previous runtime', async (t) => {
  const root = await fixture(t);
  const source = join(root, 'backend', 'target', 'quavik-api-0.1.0.jar');
  const firstBytes = Buffer.from('Synthetic trusted JAR fixture one');
  await writeFile(source, firstBytes);
  const first = await prepareNativeRuntimeJar(root);
  assert.equal(
    first.sha256,
    createHash('sha256').update(firstBytes).digest('hex'),
  );
  assert.equal(
    first.jarPath,
    join(
      root,
      'backend',
      'data',
      'runtime',
      `quavik-api-${first.sha256}.jar`,
    ),
  );
  const firstStat = await stat(first.jarPath);
  const repeated = await prepareNativeRuntimeJar(root);
  assert.deepEqual(repeated, first);
  assert.equal((await stat(first.jarPath)).mtimeMs, firstStat.mtimeMs);
  await writeFile(source, 'Synthetic trusted JAR fixture two');
  const second = await prepareNativeRuntimeJar(root);
  assert.notEqual(second.jarPath, first.jarPath);
  assert.deepEqual(await readFile(first.jarPath), firstBytes);
  assert.equal((await readdir(dirname(first.jarPath))).length, 2);
});

test('corrupted hash-named runtime is rejected without overwriting it', async (t) => {
  const root = await fixture(t);
  await writeFile(
    join(root, 'backend', 'target', 'quavik-api-0.1.0.jar'),
    'Trusted fixture',
  );
  const prepared = await prepareNativeRuntimeJar(root);
  await writeFile(prepared.jarPath, 'Unexpected retained bytes');
  await assert.rejects(prepareNativeRuntimeJar(root), /integrity/);
  assert.equal(
    await readFile(prepared.jarPath, 'utf8'),
    'Unexpected retained bytes',
  );
});

test('fresh checkouts use quavik, private local settings retain owner database, and env override does not rewrite settings', async (t) => {
  const root = await fixture(t);
  assert.deepEqual(await resolveNativeDatabase(root, {}), {
    name: 'quavik',
    source: 'default',
    url: 'jdbc:h2:file:./data/quavik;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH',
  });
  const path = await settings(root, {
    version: 1,
    database: 'acceptance-final',
  });
  assert.equal(
    (await resolveNativeDatabase(root, {})).name,
    'acceptance-final',
  );
  assert.equal(
    (await resolveNativeDatabase(root, {})).source,
    'local settings',
  );
  assert.equal(
    (
      await resolveNativeDatabase(root, {
        QUAVIK_NATIVE_DB: '_temporary-qa2',
      })
    ).name,
    '_temporary-qa2',
  );
  assert.equal(
    JSON.parse(await readFile(path, 'utf8')).database,
    'acceptance-final',
  );
});

test('database names reject traversal, JDBC injection, whitespace and unbounded input', async (t) => {
  const root = await fixture(t);
  for (const value of [
    '',
    '../other',
    '..\\other',
    '/absolute',
    'C:\\db',
    'db;INIT=RUNSCRIPT',
    'db?x=1',
    'db name',
    ' db',
    'a'.repeat(65),
    '学習',
    null,
    42,
  ]) {
    await assert.rejects(
      resolveNativeDatabase(root, { QUAVIK_NATIVE_DB: value }),
      /1–64/,
    );
  }
  const maximum = 'a'.repeat(64);
  assert.equal(
    (await resolveNativeDatabase(root, { QUAVIK_NATIVE_DB: maximum })).name,
    maximum,
  );
  await settings(root, { version: 1, database: 'db;INIT=RUNSCRIPT' });
  await assert.rejects(resolveNativeDatabase(root, {}), /1–64/);
});

test('invalid or oversized private settings fail closed instead of silently choosing another database', async (t) => {
  const root = await fixture(t);
  for (const value of [
    '{broken',
    [],
    { version: 2, database: 'example' },
    { version: 1, database: 'safe', password: 'synthetic-not-a-secret' },
    { version: 1 },
    ' '.repeat(4097),
  ]) {
    await settings(root, value);
    await assert.rejects(resolveNativeDatabase(root, {}), /Native settings/);
  }
  assert.match(
    await readFile(join(workspace, '.gitignore'), 'utf8'),
    /\*\*\/data\//,
  );
});

test('redirected data parents are rejected before creating runtime files or reading another settings file', async (t) => {
  const root = await fixture(t);
  const outside = await fixture(t);
  await writeFile(
    join(root, 'backend', 'target', 'quavik-api-0.1.0.jar'),
    'Trusted fixture',
  );
  const redirected = join(root, 'backend', 'data');
  try {
    await symlink(
      outside,
      redirected,
      process.platform === 'win32' ? 'junction' : 'dir',
    );
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) {
      t.skip('This filesystem cannot create the controlled test junction.');
      return;
    }
    throw error;
  }
  try {
    await assert.rejects(
      prepareNativeRuntimeJar(root),
      /symlinks or junctions/,
    );
    await assert.rejects(stat(join(outside, 'runtime')), { code: 'ENOENT' });
    await mkdir(join(outside, 'runtime'));
    await writeFile(
      join(outside, 'runtime', 'native-settings.json'),
      JSON.stringify({ version: 1, database: 'unrelated-owner-data' }),
    );
    await assert.rejects(
      resolveNativeDatabase(root, {}),
      /symlinks or junctions/,
    );
    assert.equal(
      JSON.parse(
        await readFile(
          join(outside, 'runtime', 'native-settings.json'),
          'utf8',
        ),
      ).database,
      'unrelated-owner-data',
    );
  } finally {
    // Remove only the test junction before the bounded fixture cleanups run.
    await unlink(redirected);
  }
});
