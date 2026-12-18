from __future__ import annotations

from unittest.mock import Mock, patch
from uuid import uuid4

from app.jobs.dispatcher import CeleryJobDispatcher, DatabaseJobDispatcher
from app.models import ExportFormat, ExportJob, JobQueue, JobStatus


class FakeSession:
    def __init__(self):
        self.added = []

    def add(self, value):
        self.added.append(value)


def test_database_dispatcher_enqueues_in_callers_transaction():
    db = FakeSession()
    job_id = uuid4()
    project_id = uuid4()

    DatabaseJobDispatcher(db).enqueue(
        job_id=job_id,
        project_id=project_id,
        kind="export",
        payload={"format": "coco"},
    )

    assert len(db.added) == 1
    row = db.added[0]
    assert isinstance(row, JobQueue)
    assert row.id == job_id
    assert row.project_id == project_id
    assert row.kind == "export"
    assert row.payload_jsonb == {"version": 1, "format": "coco"}
    assert row.status == JobStatus.queued


def test_celery_dispatcher_preserves_task_id():
    dispatcher = CeleryJobDispatcher()
    dispatcher_task = Mock()
    dispatcher_task.send_task = Mock()

    from app.jobs import dispatcher as module

    original = module.celery_app
    module.celery_app = dispatcher_task
    try:
        job_id = uuid4()
        dispatcher.enqueue(job_id=job_id, project_id=uuid4(), kind="auto_label", payload={})
    finally:
        module.celery_app = original

    dispatcher_task.send_task.assert_called_once_with(
        "worker.tasks.auto_label_image",
        args=[str(job_id)],
        task_id=str(job_id),
    )


def test_create_and_dispatch_job_assigns_id_before_outbox_payload():
    from app.services import jobs as jobs_module

    class FakeDb:
        def add(self, _value):
            pass

        def flush(self):
            pass

        def commit(self):
            pass

        def rollback(self):
            pass

        def refresh(self, _value):
            pass

    dispatcher = Mock()
    job = ExportJob(project_id=uuid4(), format=ExportFormat.coco, status=JobStatus.queued)
    captured = {}

    def capture_event(_db, _project_id, _event, payload):
        captured.update(payload)

    with patch.object(jobs_module, "get_job_dispatcher", return_value=dispatcher), patch.object(
        jobs_module, "write_audit_log"
    ), patch.object(jobs_module, "record_project_event", side_effect=capture_event):
        result = jobs_module.create_and_dispatch_job(
            FakeDb(),
            project_id=job.project_id,
            job=job,
            task_name="worker.tasks.export_dataset",
            entity_type="export_job",
            audit_action="export_queued",
            audit_payload={},
            event_name="export_queued",
            event_payload={"export_id": "None"},
            actor_id=uuid4(),
        )

    assert result.id is not None
    assert captured["export_id"] == str(result.id)
