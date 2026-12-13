import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { claim, heartbeat, finish, recoverAbandoned } from '../src/queue.mjs';

const enabled = process.env.QUAVIK_PG_QA_URL === 'jdbc:postgresql://127.0.0.1:55439/quavik_disposable_qa';
test('real PostgreSQL concurrent claiming, leases and idempotent finish', { skip: !enabled, timeout: 20_000 }, async () => {
  assert.equal(process.env.QUAVIK_PG_QA_USER, 'quavik_qa');
  assert(process.env.QUAVIK_PG_QA_PASSWORD);
  const config = { host: '127.0.0.1', port: 55439, database: 'quavik_disposable_qa', user: 'quavik_qa', password: process.env.QUAVIK_PG_QA_PASSWORD, connectionTimeoutMillis: 3000, statement_timeout: 3000, query_timeout: 5000 };
  const db = new Client(config);
  const clients = Array.from({ length: 8 }, () => new Client(config));
  const account = randomUUID(), content = `qa-queue-${randomUUID()}`;
  const attempts = Array.from({ length: 8 }, () => randomUUID());
  const jobs = Array.from({ length: 8 }, () => randomUUID());
  await db.connect();
  try {
    const migrations = await db.query('select count(*)::int as count from flyway_schema_history where success=true');
    assert(migrations.rows[0].count >= 8, 'Run the full real-PostgreSQL migration check first');
    await db.query("insert into accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at) values($1,$2,'not-a-login-password','Synthetic queue QA','UTC','LEARNER',true,false,CURRENT_TIMESTAMP)", [account, `${account}@example.test`]);
    await db.query("insert into content_items(id,current_version,publication,sort_order,created_at) values($1,1,'DRAFT',999,CURRENT_TIMESTAMP)", [content]);
    for (let i = 0; i < attempts.length; i++) {
      await db.query("insert into attempts(id,account_id,content_id,content_version,mode,status,provenance,source,report,created_at) values($1,$2,$3,1,'SUBMIT','QUEUED','UNVERIFIED','','',CURRENT_TIMESTAMP)", [attempts[i], account, content]);
      await db.query("insert into execution_jobs(id,attempt_id,state,payload,tries,available_at,created_at,updated_at) values($1,$2,'QUEUED','{}',0,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)", [jobs[i], attempts[i]]);
    }
    await Promise.all(clients.map(client => client.connect()));
    const claimed = await Promise.all(clients.map((client, index) => claim(client, `qa-worker-${index}`)));
    assert.equal(new Set(claimed.map(job => job.id)).size, 8);
    assert.deepEqual(new Set(claimed.map(job => job.id)), new Set(jobs));
    assert(claimed.every(job => job.state === 'RUNNING' && job.tries === 1));
    assert.equal(await claim(db, 'qa-no-work'), null);
    const first = claimed[0];
    assert.equal(await heartbeat(db, first.id, 'wrong-worker'), false);
    assert.equal(await heartbeat(db, first.id, first.worker_id), true);
    assert.equal(await finish(db, first.id, 'wrong-worker', { state: 'WRONG_ANSWER' }), false);
    assert.equal(await finish(db, first.id, first.worker_id, { state: 'WRONG_ANSWER', passed: 0, total: 1 }), true);
    assert.equal(await finish(db, first.id, first.worker_id, { state: 'ACCEPTED' }), false);
    assert.equal((await db.query('select state from execution_jobs where id=$1', [first.id])).rows[0].state, 'WRONG_ANSWER');
    const abandoned = claimed[1];
    await db.query("update execution_jobs set tries=2,lease_until=CURRENT_TIMESTAMP-INTERVAL '1 second' where id=$1", [abandoned.id]);
    assert.equal(await heartbeat(db, abandoned.id, abandoned.worker_id), false);
    await recoverAbandoned(db);
    let recovered = (await db.query('select * from execution_jobs where id=$1', [abandoned.id])).rows[0];
    assert.equal(recovered.state, 'QUEUED');
    assert.equal(recovered.worker_id, null);
    assert.equal(await claim(db, 'qa-before-delay'), null);
    await db.query('update execution_jobs set available_at=CURRENT_TIMESTAMP where id=$1', [abandoned.id]);
    recovered = await claim(db, 'qa-replacement');
    assert.equal(recovered.id, abandoned.id);
    assert.equal(recovered.tries, 3);
    assert.equal(await finish(db, recovered.id, abandoned.worker_id, { state: 'ACCEPTED' }), false);
    await db.query("update execution_jobs set lease_until=CURRENT_TIMESTAMP-INTERVAL '1 second' where id=$1", [abandoned.id]);
    await recoverAbandoned(db);
    assert.equal((await db.query('select state from execution_jobs where id=$1', [abandoned.id])).rows[0].state, 'INFRASTRUCTURE_ERROR');
    assert.equal(await claim(db, 'qa-retry-limit'), null);
    console.log(`Verified ${migrations.rows[0].count} migrations and 8 simultaneous unique claims; no learner code executed.`);
  } finally {
    await Promise.allSettled(clients.map(client => client.end()));
    await db.query('delete from execution_jobs where id=ANY($1::varchar[])', [jobs]);
    await db.query('delete from attempts where id=ANY($1::varchar[])', [attempts]);
    await db.query('delete from content_items where id=$1', [content]);
    await db.query('delete from accounts where id=$1', [account]);
    await db.end();
  }
});
