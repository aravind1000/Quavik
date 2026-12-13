import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadInterviewEnvironment } from './interview-env.mjs';

const base = fileURLToPath(new URL('../backend/target/interview-env-tests/', import.meta.url));
async function fixture(t) {
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'case-'));
  t.after(async () => {
    assert.ok(resolve(root).startsWith(resolve(base) + sep));
    await rm(root, { recursive: true, force: true });
  });
  return root;
}
test('missing files leave AI honestly unconfigured', async (t) => {
  assert.deepEqual(await loadInterviewEnvironment(await fixture(t), {}), { loaded: [], configured: false });
});
test('process settings override local files, .env.local overrides .env and unrelated env never propagates', async (t) => {
  const root = await fixture(t);
  await writeFile(join(root, '.env'), 'GEMINI_API_KEY=synthetic-base\nGEMINI_INTERVIEW_TEXT_MODEL=base-model\nNODE_OPTIONS=unsafe\n');
  await writeFile(join(root, '.env.local'), 'GEMINI_API_KEY="synthetic-local"\nGEMINI_INTERVIEW_TEXT_MODEL=local-model\n');
  const env = { GEMINI_INTERVIEW_TEXT_MODEL: 'process-model' };
  const result = await loadInterviewEnvironment(root, env);
  assert.equal(env.GEMINI_API_KEY, 'synthetic-local');
  assert.equal(env.GEMINI_INTERVIEW_TEXT_MODEL, 'process-model');
  assert.equal(env.NODE_OPTIONS, undefined);
  assert.deepEqual(result, { loaded: ['.env.local', '.env'], configured: true });
  assert.equal(JSON.stringify(result).includes('synthetic'), false);
});
test('an explicit empty process key disables file credentials', async (t) => {
  const root = await fixture(t);
  await writeFile(join(root, '.env.local'), 'GEMINI_API_KEY=synthetic\n');
  assert.equal((await loadInterviewEnvironment(root, { GEMINI_API_KEY: '' })).configured, false);
});
test('oversized and multiline credentials are rejected before launch without exposing values', async (t) => {
  const root = await fixture(t);
  await writeFile(join(root, '.env.local'), 'GEMINI_API_KEY="synthetic\nsecond-line"');
  await assert.rejects(loadInterviewEnvironment(root, {}), /invalid value/);
  await writeFile(join(root, '.env.local'), '#'.repeat(65537));
  await assert.rejects(loadInterviewEnvironment(root, {}), /at most 64 KiB/);
});
