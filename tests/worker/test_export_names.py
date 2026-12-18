import io
import json
import zipfile
from unittest.mock import MagicMock

import pytest
from PIL import Image

from worker.tasks import export


@pytest.mark.parametrize(('mime', 'fmt'), [('image/png', 'PNG'), (None, 'PNG'), ('image/webp', 'WEBP')])
def test_coco_names_match_archived_bytes(monkeypatch, mime, fmt):
    payload = io.BytesIO()
    Image.new('RGB', (2, 2)).save(payload, format=fmt)
    data = payload.getvalue()
    db = MagicMock()
    job = db.get.return_value
    job.format.value = 'coco'
    row = dict(image_id='sample', object_key='objects/opaque', mime_type=mime, width=2, height=2)
    annotation = dict(image_id='sample', label='cat', geometry_jsonb=dict(type='bbox', x=0, y=0, w=1, h=1))
    monkeypatch.setattr(export, 'SessionLocal', lambda: db)
    monkeypatch.setattr(export, '_fetch_image_and_annotation_rows', lambda *_: ([row], [annotation]))
    monkeypatch.setattr(export, 'begin_job', lambda *_, **__: True)
    monkeypatch.setattr(export, 'complete_job', lambda *_: None)
    monkeypatch.setattr(export, 'publish_project_event', lambda *_, **__: None)
    backend = MagicMock()
    backend.open_read.return_value = io.BytesIO(data)
    monkeypatch.setattr(export, 'get_storage_backend', lambda: backend)

    def inspect_zip(key, path, content_type):
        with zipfile.ZipFile(path) as archive:
            name = json.loads(archive.read('annotations.json'))['images'][0]['file_name']
            assert name == f'sample.{fmt.lower()}'
            assert archive.read(f'images/{name}') == data

    backend.put_file.side_effect = inspect_zip
    export.export_dataset.run('export-id')
    backend.put_file.assert_called_once()
