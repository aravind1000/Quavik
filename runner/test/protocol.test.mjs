import test from 'node:test';
import assert from 'node:assert/strict';
import { validateJob, validateReadOnlySql, authenticateWorker, safeOutcome } from '../src/protocol.mjs';
import { assertConfiguration, dockerArgs } from '../src/docker-java.mjs';
import { claim, heartbeat, finish } from '../src/queue.mjs';
import { Runner, DevelopmentJavaRunner } from '../src/runner.mjs';

const job = { kind: 'DSA', contentId: 'signal-pair', contentVersion: 1, mode: 'SUBMIT', files: [{ path: 'Solution.java', content: 'class Solution {}' }] };
test('runner contract without a configured sandbox cannot manufacture a result',async()=>{
  await assert.rejects(()=>new Runner().evaluate(job,{}),/No isolated execution adapter/);
  assert.throws(()=>new DevelopmentJavaRunner({NODE_ENV:'production'}),/forbidden in production/);
});
test('source boundary rejects path traversal, archives, symlinks, oversized code, unsupported jobs', () => {
  assert.equal(validateJob(job).files[0].path, 'Solution.java');
  for (const path of ['../Solution.java', '/Solution.java', 'a\\Solution.java', 'solution.zip', 'Main.java', 'C:\\x']) assert.throws(() => validateJob({ ...job, files: [{ path, content: 'x' }] }));
  assert.throws(() => validateJob({ ...job, files: [{ path: 'Solution.java', content: 'x', type: 'symlink' }] }));
  assert.throws(() => validateJob({ ...job, files: [{ path: 'Solution.java', content: 'x'.repeat(32769) }] }));
  assert.throws(() => validateJob({ ...job, kind: 'SQL' }));
});
test('development executor fails closed in production and without explicit configuration', () => {
  const configured = { NODE_ENV: 'development', QUAVIK_DEV_EXECUTION: 'explicitly-enabled', EVALUATOR_IMAGE_ID: 'sha256:' + 'a'.repeat(64) };
  assert.throws(() => assertConfiguration({}));
  assert.throws(() => assertConfiguration({ ...configured, NODE_ENV: 'production' }));
  assert.throws(() => assertConfiguration({ ...configured, NODE_ENV: 'Production' }));
  assert.throws(() => assertConfiguration({ ...configured, NODE_ENV: 'test' }));
  assert.throws(() => assertConfiguration({ ...configured, SPRING_PROFILES_ACTIVE: 'prod' }));
  assert.throws(() => assertConfiguration({ ...configured, EVALUATOR_IMAGE_ID: 'java:latest' }));
  assert.equal(assertConfiguration(configured), configured.EVALUATOR_IMAGE_ID);
});
test('sandbox uses network none, non-root, bounded resources and readonly runtime mount', () => {
  const args = dockerArgs('lr-test', 'sha256:' + 'a'.repeat(64), '/safe/job', ['java', 'Main'], true);
  for (const arg of ['none', '--read-only', 'ALL', 'no-new-privileges', '10001:10001', '--memory', '--pids-limit', '--cpus']) assert.ok(args.includes(arg));
  assert.ok(args.some(arg => arg.endsWith('target=/work,readonly')));
  assert.ok(!args.includes('/var/run/docker.sock'));
});
test('SQL preflight rejects writes, system access, multiple statements and unsupported CTE', () => {
  assert.equal(validateReadOnlySql('SELECT name FROM learners;'), 'SELECT name FROM learners');
  for (const sql of ['DELETE FROM learners', 'select 1; drop table x', 'select pg_read_file(\'x\')', 'select * from information_schema.tables', 'select 1 into x', 'with x as (delete from a) select 1', 'select 1 -- hi']) assert.throws(() => validateReadOnlySql(sql));
});
test('sample success is distinct from accepted and worker auth is constant-time with strong secret', () => {
  assert.equal(safeOutcome('SAMPLES_PASSED', 1, 1).state, 'SAMPLES_PASSED');
  assert.equal(safeOutcome('WRONG_ANSWER', 0, 1, {state:'ACCEPTED',passed:1}).state,'WRONG_ANSWER');
  assert.throws(() => safeOutcome('SELF_REPORTED', 1, 1));
  assert.ok(authenticateWorker('a'.repeat(32), 'a'.repeat(32)));
  assert.ok(!authenticateWorker('short', 'short'));
  assert.ok(!authenticateWorker('a'.repeat(32), 'b'.repeat(32)));
});
test('queue claims atomically and stale workers cannot finish', async () => {
  const calls = []; const db = { query: async (sql, params) => { calls.push({sql, params}); return { rows: [], rowCount: 0 }; } };
  assert.equal(await claim(db, 'worker-a'), null);
  assert.match(calls[0].sql, /FOR UPDATE SKIP LOCKED/);
  assert.equal(await heartbeat(db, 'job', 'worker-a'), false);
  assert.equal(await finish(db, 'job', 'worker-a', safeOutcome('WRONG_ANSWER', 0, 1)), false);
  assert.match(calls[2].sql, /worker_id=\$2/);
  assert.match(calls[2].sql, /lease_until>CURRENT_TIMESTAMP/);
});
