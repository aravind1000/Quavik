import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

const databasePattern = /^[a-zA-Z0-9_-]{1,64}$/;

function databaseName(value) {
  if (typeof value !== 'string' || !databasePattern.test(value)) {
    throw new Error(
      'QUAVIK_NATIVE_DB must contain 1–64 letters, digits, underscores or hyphens.',
    );
  }
  return value;
}

function databaseSelection(name, source) {
  return {
    name: databaseName(name),
    source,
    url: `jdbc:h2:file:./data/${name};MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH`,
  };
}

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function repositoryDirectory(root, components, create) {
  const canonicalRoot = await realpath(root);
  let directory = canonicalRoot;
  for (const component of components) {
    directory = join(directory, component);
    let info;
    try {
      info = await lstat(directory);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      if (!create) return null;
      // Check each existing parent before creating the next directory.
      await mkdir(directory, { mode: 0o700 });
      info = await lstat(directory);
    }
    if (!info.isDirectory() || info.isSymbolicLink()) {
      throw new Error('Native directories must not use symlinks or junctions.');
    }
    const canonicalDirectory = await realpath(directory);
    const path = relative(canonicalRoot, canonicalDirectory);
    if (isAbsolute(path) || path === '..' || path.startsWith(`..${sep}`)) {
      throw new Error('Native directories must stay inside the repository.');
    }
    directory = canonicalDirectory;
  }
  return directory;
}

export async function resolveNativeDatabase(root, env = process.env) {
  const directory = await repositoryDirectory(
    resolve(root),
    ['backend', 'data', 'runtime'],
    false,
  );
  if (Object.hasOwn(env, 'QUAVIK_NATIVE_DB')) {
    return databaseSelection(env.QUAVIK_NATIVE_DB, 'environment');
  }
  if (!directory) return databaseSelection('quavik', 'default');
  const path = join(directory, 'native-settings.json');
  let info;
  try {
    info = await lstat(path);
  } catch (error) {
    if (error.code === 'ENOENT')
      return databaseSelection('quavik', 'default');
    throw error;
  }
  if (!info.isFile() || info.isSymbolicLink() || info.size > 4096) {
    throw new Error(
      'Native settings must be a regular local JSON file of at most 4096 bytes.',
    );
  }
  let settings;
  try {
    settings = JSON.parse(await readFile(path, 'utf8'));
  } catch {
    throw new Error('Native settings contain invalid JSON.');
  }
  if (
    !settings ||
    Array.isArray(settings) ||
    settings.version !== 1 ||
    Object.keys(settings).length !== 2 ||
    !Object.hasOwn(settings, 'database')
  ) {
    throw new Error(
      'Native settings must contain only version: 1 and database.',
    );
  }
  return databaseSelection(settings.database, 'local settings');
}

export async function prepareNativeRuntimeJar(root) {
  const buildDirectory = await repositoryDirectory(
    resolve(root),
    ['backend', 'target'],
    false,
  );
  if (!buildDirectory)
    throw new Error('Build the backend before starting native development.');
  const source = join(buildDirectory, 'quavik-api-0.1.0.jar');
  const sourceInfo = await lstat(source);
  if (!sourceInfo.isFile() || sourceInfo.isSymbolicLink()) {
    throw new Error('The backend build must be a regular JAR file.');
  }
  const bytes = await readFile(source);
  const sha256 = digest(bytes);
  const directory = await repositoryDirectory(
    resolve(root),
    ['backend', 'data', 'runtime'],
    true,
  );
  const jarPath = join(directory, `quavik-api-${sha256}.jar`);
  try {
    // Exclusive creation never replaces a JAR another native process might be using.
    await writeFile(jarPath, bytes, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const storedInfo = await lstat(jarPath);
  if (
    !storedInfo.isFile() ||
    storedInfo.isSymbolicLink() ||
    digest(await readFile(jarPath)) !== sha256
  ) {
    throw new Error(
      'Existing native runtime JAR failed integrity checks; it was not overwritten.',
    );
  }
  return { jarPath, sha256 };
}
