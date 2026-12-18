# Authentication & RBAC

## Sessions

- Registration and login issue an access JWT (short-lived) and a refresh JWT (long-lived), both delivered as `HttpOnly` cookies scoped to `/api` and `/api/v1/auth`.
- The access token can also be used as a `Bearer` header for API tooling; the frontend relies on cookies.
- `/api/v1/auth/refresh` rotates the refresh token (new cookie, old session row revoked) and returns fresh access cookies. The frontend shares one in-flight refresh across concurrent 401s.
- Logout revokes the refresh session server-side and clears cookies.
- `SameSite=Lax` by default; `AUTH_COOKIE_SECURE` must be true in production (enforced by config validation).

## CSRF

Unsafe methods (`POST/PUT/DELETE/PATCH`) with cookie authentication require the `X-CSRF-Token` header matching the `csrf_token` cookie, set on sign-in. The frontend attaches it automatically in its API client.

## Rate limiting

Login attempts are rate limited (slowapi). Failed attempts count toward the limit; see `api/app/core/rate_limit.py`.

## Google OAuth (optional)

When `GOOGLE_CLIENT_ID/SECRET/REDIRECT_URI` are set, `/api/v1/auth/google/start` redirects to Google and the callback exchanges the code, verifies the email, and creates/links the local user (provider subject unique). `oauth_error` query parameters map to user-facing messages on the sign-in page.

## Roles

The backend role model is a strict hierarchy (`api/app/api/deps.py`):

```text
annotator (1) < reviewer (2) < admin (3)
```

`require_project_role(db, user, project_id, min_role=X)` admits any role at or above `X`; global admins pass everywhere. Consequences the frontend mirrors:

- Annotate endpoints require `>= annotator` → reviewers can annotate too.
- Review/bulk-review require `>= reviewer`.
- Exports: creating requires reviewer; listing requires annotator.
- Member management and project deletion require project admin (or global admin).

The UI hides controls according to this hierarchy for usability, but the backend is authoritative — an IDOR or role-forgery attempt is rejected server-side (403) and audited.

## Audit logging

Security-relevant mutations (auth events, project/member changes, annotation saves, reviews, job creation, uploads) write one `audit_logs` row with actor, project, entity, action, and payload — including the revision for annotation writes.
