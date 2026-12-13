import { lstat, readFile, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseEnv } from 'node:util';

const allowed = new Set([
  'GEMINI_API_KEY',
  'GEMINI_INTERVIEW_LIVE_MODEL',
  'GEMINI_INTERVIEW_VOICE',
  'GEMINI_INTERVIEW_ENABLED',
  'GEMINI_INTERVIEW_TEXT_MODEL',
  'GEMINI_INTERVIEW_USER_DAILY_REQUESTS',
  'GEMINI_INTERVIEW_GLOBAL_DAILY_REQUESTS',
  'GEMINI_INTERVIEW_USER_DAILY_TOKEN_BUDGET',
  'GEMINI_INTERVIEW_GLOBAL_DAILY_TOKEN_BUDGET',
]);

// Native development only. The practice service receives its own secret-free env.
export async function loadInterviewEnvironment(root, env = process.env) {
  const directory = await realpath(resolve(root));
  const loaded = [];
  for (const filename of ['.env.local', '.env']) {
    const path = join(directory, filename);
    let info;
    try {
      info = await lstat(path);
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw new Error('Cannot read local AI configuration. Check file permissions.');
    }
    if (!info.isFile() || info.isSymbolicLink() || info.size > 65536 || (await realpath(path)) !== path)
      throw new Error('Local AI configuration must be a regular file inside this project, at most 64 KiB.');
    const values = parseEnv(await readFile(path, 'utf8'));
    for (const key of allowed) {
      if (Object.hasOwn(env, key) || !Object.hasOwn(values, key)) continue;
      const value = values[key];
      if (value.length > 16384 || /[\r\n\0]/.test(value))
        throw new Error('Local AI configuration contains an invalid value.');
      env[key] = value;
    }
    loaded.push(filename);
  }
  return { loaded, configured: Boolean(env.GEMINI_API_KEY?.trim()) };
}
