"""Exercise task entry points against durable job state (no broker needed)."""
import pytest
from sqlalchemy import Column, Enum, Integer, String, DateTime, create_engine
from sqlalchemy.orm import declarative_base, sessionmaker

from app.models import JobStatus
from worker.tasks import auto_label, export

Base = declarative_base()


class Job(Base):
    __tablename__ = 'jobs'
    id = Column(String, primary_key=True)
    status = Column(Enum(JobStatus))
    attempt_count = Column(Integer)
    error_text = Column(String)
    finished_at = Column(DateTime)
    project_id = image_id = 'example'


@pytest.fixture(params=[(auto_label, 'AutoLabelJob', 'auto_label_image'), (export, 'ExportJob', 'export_dataset')])
def delivery(request, monkeypatch):
    module, model, name = request.param
    engine = create_engine('sqlite://')
    Base.metadata.create_all(engine)
    session = sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(module, model, Job)
    monkeypatch.setattr(module, 'SessionLocal', session)
    monkeypatch.setattr(module, 'publish_project_event', lambda *a, **kw: None)
    return session, getattr(module, name)


@pytest.mark.parametrize('redelivered,expected', [(True, JobStatus.failed), (False, JobStatus.running)])
def test_running_final_attempt(delivery, redelivered, expected):
    session, task = delivery
    with session.begin() as db:
        db.add(Job(id='a', status=JobStatus.running, attempt_count=4))
    task.push_request(delivery_info={'redelivered': redelivered})
    try:
        task.run('a')
    finally:
        task.pop_request()
    with session() as db:
        job = db.get(Job, 'a')
        assert job.status == expected
        assert job.attempt_count == 4
        assert (job.finished_at is not None) == redelivered


def test_worker_loss_is_requeued(delivery):
    _, task = delivery
    assert task.reject_on_worker_lost


def test_recovered_attempt_requeues_transient_failure(delivery, monkeypatch):
    from app.jobs.execution import TransientJobError
    from app.storage.port import StorageTransientError

    session, task = delivery
    with session.begin() as db:
        db.add(Job(id='a', status=JobStatus.running, attempt_count=1))

    def unavailable(*args):
        raise StorageTransientError('offline')

    if task.name == auto_label.auto_label_image.name:
        monkeypatch.setattr(auto_label, 'Image', Job)
        monkeypatch.setattr(Job, 'image_id', 'a')
        monkeypatch.setattr(Job, 'object_key', 'test', raising=False)
        monkeypatch.setattr(auto_label, 'get_storage_backend', unavailable)
    else:
        monkeypatch.setattr(export, '_fetch_image_and_annotation_rows', unavailable)
    task.push_request(delivery_info={'redelivered': True})
    try:
        with pytest.raises(TransientJobError):
            task.run('a')
    finally:
        task.pop_request()
    with session() as db:
        job = db.get(Job, 'a')
        assert (job.status, job.attempt_count) == (JobStatus.queued, 2)


def test_replacement_between_claim_and_work_fences_old_delivery(delivery):
    from sqlalchemy import event, update

    session, task = delivery
    with session.begin() as db:
        db.add(Job(id='a', status=JobStatus.queued, attempt_count=0))

    # A second delivery claims the job in the gap after the first claim
    # commits. The first task must neither execute work nor fail its successor.
    def replace(db):
        with db.get_bind().begin() as conn:
            conn.execute(update(Job).where(Job.id == 'a').values(attempt_count=2))

    event.listen(session, 'after_commit', replace, once=True)
    task.run('a')
    with session() as db:
        job = db.get(Job, 'a')
        assert (job.status, job.attempt_count) == (JobStatus.running, 2)
