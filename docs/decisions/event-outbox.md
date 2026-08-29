# Decision: durable project-event outbox replaces Redis pub/sub

**Status:** proposed (supersedes the SSE-over-Redis path described in the
[Celery + Redis decision](celery-and-redis.md) after its migration window).

**Context:** `publish_project_event` publishes to a per-project Redis pub/sub
channel; the SSE endpoint subscribes and forwards. Redis is otherwise being
removed from the default deployment, and pub/sub loses any event published
while a client is disconnected, so clients must re-fetch everything after a
reconnect.

**Decision:**

- Introduce an event publisher port; the durable adapter writes a
  `project_events` outbox row (monotonic id, project id, event name, payload)
  in the same transaction as the business change.
- Keep a Redis publisher adapter until the outbox SSE path passes
  compatibility tests for every current event name.
- The SSE endpoint authenticates project membership, sends the outbox id as
  the SSE event id, accepts `Last-Event-ID`, and replays retained events on
  reconnect; keep-alives do not create business events.
- Event names and payload keys stay exactly as they are today; UI event
  messages remain hints and clients re-fetch authoritative state.
- Add a retention/cleanup policy so the outbox stays bounded.

**Consequences:**

- Reconnecting clients recover retained events instead of missing them.
- `publish_project_event` migrates in isolation (GitNexus rates it
  CRITICAL-impact upstream); every publish site moves behind the port.
- Redis can be removed from the default path without losing event behavior.
- Rollback: bind the publisher and SSE subscriber back to Redis.
