// PostgreSQL protocol: each statement is parameterized. Caller supplies a narrowly privileged connection.
export async function recoverAbandoned(db) {
  return db.query(`UPDATE execution_jobs SET state = CASE WHEN tries >= 3 THEN 'INFRASTRUCTURE_ERROR' ELSE 'QUEUED' END,
    worker_id = NULL, lease_until = NULL, available_at = CURRENT_TIMESTAMP + INTERVAL '10 seconds', updated_at = CURRENT_TIMESTAMP
    WHERE state = 'RUNNING' AND lease_until < CURRENT_TIMESTAMP`);
}
export async function claim(db, workerId) {
  const result = await db.query(`UPDATE execution_jobs SET state='RUNNING', worker_id=$1, tries=tries+1,
    lease_until=CURRENT_TIMESTAMP + INTERVAL '45 seconds', updated_at=CURRENT_TIMESTAMP
    WHERE id=(SELECT id FROM execution_jobs WHERE state='QUEUED' AND available_at<=CURRENT_TIMESTAMP AND tries<3
      ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`, [workerId]);
  return result.rows[0] ?? null;
}
export async function heartbeat(db, id, workerId) {
  const result = await db.query(`UPDATE execution_jobs SET lease_until=CURRENT_TIMESTAMP + INTERVAL '45 seconds', updated_at=CURRENT_TIMESTAMP
    WHERE id=$1 AND worker_id=$2 AND state='RUNNING' AND lease_until>CURRENT_TIMESTAMP`, [id, workerId]);
  return result.rowCount === 1;
}
export async function finish(db, id, workerId, outcome) {
  const result = await db.query(`UPDATE execution_jobs SET state=$3, result=$4, lease_until=NULL, updated_at=CURRENT_TIMESTAMP
    WHERE id=$1 AND worker_id=$2 AND state='RUNNING' AND lease_until>CURRENT_TIMESTAMP`, [id, workerId, outcome.state, JSON.stringify(outcome)]);
  return result.rowCount === 1;
}
