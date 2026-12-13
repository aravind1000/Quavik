import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { DevelopmentJavaRunner } from './runner.mjs';
import { validateJob, safeOutcome } from './protocol.mjs';
import { recoverAbandoned, claim, heartbeat, finish } from './queue.mjs';

const runner = new DevelopmentJavaRunner(process.env);
// Driver is deliberately a separately installed optional operational dependency. API doesn't depend on it.
const { Client } = await import('pg');
if (!process.env.RUNNER_QUEUE_URL) throw new Error('Dedicated narrow-privilege queue connection required');
const db = new Client({ connectionString: process.env.RUNNER_QUEUE_URL, statement_timeout: 5000 });
await db.connect();
const workerId = randomUUID(); let stopping = false;
process.on('SIGTERM', () => { stopping = true; }); process.on('SIGINT', () => { stopping = true; });
try {
  while (!stopping) {
    await recoverAbandoned(db);
    const row = await claim(db, workerId);
    if (!row) { await delay(2000); continue; }
    let timer; let leaseLost = false; const cancellation = new AbortController();
    try {
      const job = validateJob(JSON.parse(row.payload));
      const path = resolve(process.env.EVALUATOR_ROOT ?? './evaluators', `${job.contentId}-v${job.contentVersion}.json`);
      const evaluator = JSON.parse(await readFile(path, 'utf8'));
      timer = setInterval(() => {
        heartbeat(db, row.id, workerId).then(owned => { if (!owned) { leaseLost = true; cancellation.abort(); } })
          .catch(() => { leaseLost = true; stopping = true; cancellation.abort(); });
      }, 10000);
      const outcome = await runner.evaluate(job, evaluator, { signal: cancellation.signal });
      const committed = !leaseLost && await finish(db, row.id, workerId, outcome);
      // Only job IDs/status go to routine logs. No code, test inputs or evaluator output.
      process.stdout.write(JSON.stringify({ jobId: row.id, state: committed ? outcome.state : 'LEASE_LOST', persisted: committed }) + '\n');
    } catch {
      if (!leaseLost) await finish(db, row.id, workerId, safeOutcome('INFRASTRUCTURE_ERROR', 0, 0));
    } finally { clearInterval(timer); }
  }
} finally { await db.end(); }
