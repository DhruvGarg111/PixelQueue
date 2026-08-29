"""Compatibility shim: job execution helpers live in ``app.jobs.execution``.

Kept so existing imports (worker tasks, tests) keep working during the
package-boundary migration; removal point is recorded in the plan's
WP13 (compatibility-code removal).
"""

from app.jobs.execution import (  # noqa: F401
    MAX_JOB_ATTEMPTS,
    TransientJobError,
    begin_job,
    complete_job,
    fail_job,
    is_transient_dependency_error,
    retry_or_fail,
    safe_error_text,
)
