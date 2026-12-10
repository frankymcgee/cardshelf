// Limits apply across all app processes through the scanning advisory lock.
// At the maximum accepted image size, queued photo buffers occupy at most 48 MB
// across the instance. A user cannot fill the queue on their own.
export const SCAN_QUEUE_LIMIT = 12;
export const SCAN_USER_QUEUE_LIMIT = 4;
export const SCAN_CONCURRENCY = 2;
export const SCAN_QUEUE_TIMEOUT_SECONDS = 120;
export const SCAN_QUEUE_POLL_MS = 250;

export async function expireScanQueue(sql, id = null) {
  await sql`UPDATE card_scans SET status='failed',error_code='queue_expired',
    accounted_micros=0,settled=true,finished_at=now()
    WHERE status='queued' AND created_at+${SCAN_QUEUE_TIMEOUT_SECONDS}*interval '1 second'<now()
    ${id ? sql`AND id=${id}` : sql``}`;
  // A processing request may already have reached the provider. Keep its cost
  // reservation even if its process disappeared or the HTTP response was lost.
  await sql`UPDATE card_scans SET status='failed',error_code='interrupted',finished_at=now()
    WHERE status='processing' AND coalesce(started_at,created_at)+(request_timeout_seconds+75)*interval '1 second'<now()
    ${id ? sql`AND id=${id}` : sql``}`;
}

// Call inside the same transaction/advisory lock used for admission. Selecting
// the first pending item for each idle user avoids a busy user's queue blocking
// another user's work, while keeping one active provider request per user.
export async function claimScanSlot(sql, id) {
  await expireScanQueue(sql);
  const [count]=await sql`SELECT count(*)::integer AS n FROM card_scans WHERE status='processing'`;
  const capacity=SCAN_CONCURRENCY-count.n;
  if(capacity<=0)return false;
  const eligible=await sql`SELECT q.id FROM card_scans q
    WHERE q.status='queued' AND q.user_id IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM card_scans active WHERE active.status='processing' AND active.user_id=q.user_id)
      AND NOT EXISTS(SELECT 1 FROM card_scans earlier WHERE earlier.status='queued' AND earlier.user_id=q.user_id
        AND (earlier.created_at,earlier.id)<(q.created_at,q.id))
    ORDER BY q.created_at,q.id LIMIT ${capacity}`;
  if(!eligible.some(row=>row.id===id))return false;
  const rows=await sql`UPDATE card_scans SET status='processing',started_at=now() WHERE id=${id} AND status='queued' RETURNING id`;
  return rows.length===1;
}
