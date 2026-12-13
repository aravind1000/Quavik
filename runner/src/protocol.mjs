import { timingSafeEqual } from 'node:crypto';

export const RUNNER_VERSION = 'quavik-java-1';
export const LIMITS = Object.freeze({ files: 4, fileBytes: 32768, totalBytes: 65536, outputBytes: 16384, compileMs: 15000, runMs: 2500, maxTries: 3 });
export const TERMINAL_STATES = new Set(['ACCEPTED', 'SAMPLES_PASSED', 'WRONG_ANSWER', 'COMPILE_ERROR', 'RUNTIME_ERROR', 'TIMEOUT', 'INFRASTRUCTURE_ERROR']);

export function validateJob(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid job');
  const { kind, contentId, contentVersion, mode, files } = input;
  if (kind !== 'DSA') throw new Error('Hosted SQL and incident evaluation are unavailable in this runner');
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(contentId ?? '')) throw new Error('Invalid content ID');
  if (!Number.isSafeInteger(contentVersion) || contentVersion < 1) throw new Error('Invalid content version');
  if (!['SAMPLES', 'SUBMIT'].includes(mode)) throw new Error('Invalid execution mode');
  if (!Array.isArray(files) || files.length !== 1) throw new Error('Exactly one Solution.java source is supported');
  let bytes = 0;
  const safeFiles = files.map(file => {
    if (!file || file.path !== 'Solution.java' || typeof file.content !== 'string' || file.type === 'symlink') throw new Error('Only a regular Solution.java source is allowed');
    const length = Buffer.byteLength(file.content, 'utf8');
    if (length < 1 || length > LIMITS.fileBytes || file.content.includes('\0')) throw new Error('Invalid source size or encoding');
    bytes += length;
    return { path: file.path, content: file.content };
  });
  if (bytes > LIMITS.totalBytes) throw new Error('Source limit exceeded');
  return { kind, contentId, contentVersion, mode, files: safeFiles };
}

// Strict allowlist, not an SQL security boundary. SQL still requires an isolated disposable DB.
export function validateReadOnlySql(query) {
  if (typeof query !== 'string' || Buffer.byteLength(query) > 16384) throw new Error('Invalid query size');
  const clean = query.trim().replace(/;\s*$/, '');
  if (!/^select\b/i.test(clean) || /;|--|\/\*|\*\/|\x00/.test(clean)) throw new Error('Only a single SELECT is supported');
  if (/\b(insert|update|delete|drop|alter|create|copy|call|do|execute|grant|revoke|set|into|for|pg_\w*|information_schema|dblink|lo_\w*|generate_series)\b/i.test(clean)) throw new Error('Unsupported SQL statement or function');
  return clean;
}

export function authenticateWorker(actual, expected) {
  if (typeof actual !== 'string' || typeof expected !== 'string' || expected.length < 32) return false;
  const a = Buffer.from(actual), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function safeOutcome(state, passed, total, details = {}) {
  if (!TERMINAL_STATES.has(state)) throw new Error('Invalid terminal outcome');
  return { ...details, state, passed, total, runnerVersion: RUNNER_VERSION, timestamp: new Date().toISOString() };
}
