"""Verify the competing PostgreSQL queries' locking contract without a live DB."""
from types import SimpleNamespace
from uuid import uuid4

import pytest
from sqlalchemy import event
from sqlalchemy.dialects import postgresql
from sqlalchemy.orm import Session

from app.api.v1 import images
from app.jobs import runner


@pytest.mark.parametrize('cleanup', [False, True], ids=['commit-waits', 'cleanup-skips'])
def test_upload_intent_claim_precedes_storage(monkeypatch, cleanup):
    statements = []
    class StopQuery(Exception):
        pass

    with Session() as db:
        @event.listens_for(db, 'do_orm_execute')
        def intercept(execution):
            sql = str(execution.statement.compile(dialect=postgresql.dialect()))
            if 'FROM upload_intents' in sql:
                statements.append(sql)
                raise StopQuery
            pytest.fail(f'Unexpected query before locking the intent: {sql}')

        if cleanup:
            monkeypatch.setattr(runner, 'SessionLocal', lambda: db)
            monkeypatch.setattr(runner, 'purge_project_events', lambda *a, **kw: 0)
            monkeypatch.setattr('app.services.auth_sessions.purge_expired_auth_sessions', lambda db: 0)
            monkeypatch.setattr(runner, 'run_once', lambda **kw: False)
            runner.run_forever(once=True)
        else:
            project = uuid4()
            monkeypatch.setattr(images, 'require_project_role', lambda *a, **kw: None)
            with pytest.raises(StopQuery):
                images.commit_upload(project, SimpleNamespace(object_key=f'projects/{project}/images/key'), SimpleNamespace(id=uuid4()), db)
    assert len(statements) == 1
    assert 'FOR UPDATE' in statements[0]
    assert ('SKIP LOCKED' in statements[0]) is cleanup
