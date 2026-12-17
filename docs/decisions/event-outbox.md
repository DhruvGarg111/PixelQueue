# Decision: durable project-event outbox replaces Redis pub/sub

**Status:** accepted as the durable event path (Redis remains a compatibility
fan-out during its migration window).

**Context:** `publish_project_event` publishes to a per-project Redis pub/sub
channel; the SSE endpoint subscribes and forwards. Redis is otherwise being
removed from the default deployment, and pub/sub loses any event published
while a client is disconnected, so clients must re-fetch everything after a
reconnect.

**Decision:**

- Introduce a transactional outbox via `record_project_event`; the outbox row
  (`project_events`: monotonic integer id, project id, event name, payload)
  is inserted and flushed in the *same* database transaction as the business change.
- The caller service owns exactly one commit for business state plus the event row;
  a transaction rollback removes both with zero side effects.
- Post-commit fanout to Redis occurs via an `after_commit` hook only when
  `event_backend == "redis"`. Redis is lazily connected and failures never affect
  the committed business transaction or caller state.
- In database mode (`event_backend == "database"`), Redis is never contacted,
  preventing timeouts and unnecessary connection overhead in compact deployments.
- Bulk review records a single aggregate `annotations_bulk_reviewed` event in
  one atomic transaction instead of repeating commits and publishes per item.
- The SSE endpoint authenticates project membership and implements an explicit protocol:
  - Genuinely fresh connections without `Last-Event-ID` or `since_id` start at the
    current project high-water mark and receive a `stream_connected` event (no old
    activity is replayed).
  - Reconnections catch up missed events in bounded ascending pages up to the
    captured high-water mark.
  - An exclusive transaction-level lock (`pg_advisory_xact_lock`) on the project is
    acquired before sequence allocation, guaranteeing that concurrent transactions
    commit IDs in monotonic order without sequence gaps on the same project.
  - If the missed event gap exceeds `MAX_REPLAY_THRESHOLD`, a `resync_required`
    event is emitted instructing all subscribers (`useAnnotationTask`, `useProjectDashboard`,
    `useExportsList`) to perform authoritative full-state refreshes before updating cursors.
  - Redis pub/sub acts as a wake-up signal; the SSE generator drains all available
    pages from PostgreSQL and periodically queries the database as a safety net.
  - Clients track the highest processed event ID per project across component remounts
    and deduplicate duplicate deliveries.
- Add a retention/cleanup policy (`purge_project_events`) so the outbox stays bounded.

**Consequences:**

- Total transaction atomicity: state changes and outbox records commit or rollback together.
- Reconnecting clients reliably recover retained events without race conditions or arbitrary replay drops.
- Fresh page views and component remounts do not replay hundreds of historical notifications.
- Redis can be completely omitted in compact/single-container mode with zero request latency degradation.
