from unittest.mock import MagicMock, patch

import pytest
from sqlalchemy.orm import Session

from app.cli.seed import seed_database
from app.services.events import purge_project_events


def test_purge_project_events_batched_deletion_and_no_unintended_commit():
    mock_db = MagicMock(spec=Session)

    # 1st call finds 500, 2nd call finds 200, 3rd call finds 0
    mock_db.query.return_value.filter.return_value.limit.return_value.all.side_effect = [
        [(1,)] * 500,
        [(2,)] * 200,
        [],
    ]
    mock_db.query.return_value.filter.return_value.delete.side_effect = [500, 200, 0]

    # Without commit
    deleted = purge_project_events(mock_db, retention_days=7, batch_size=500, commit=False)
    assert deleted == 700
    assert mock_db.commit.call_count == 0

    # With commit
    mock_db.query.return_value.filter.return_value.limit.return_value.all.side_effect = [
        [(1,)] * 500,
        [],
    ]
    mock_db.query.return_value.filter.return_value.delete.side_effect = [500, 0]
    deleted = purge_project_events(mock_db, retention_days=7, batch_size=500, commit=True)
    assert deleted == 500
    assert mock_db.commit.call_count > 0


def test_seed_refuses_production_without_override():
    with patch("app.cli.seed.get_settings") as mock_settings:
        mock_settings.return_value.app_env = "production"
        with patch.dict("os.environ", {}, clear=True):
            with pytest.raises(RuntimeError, match="Demo seeder refused to run in production environment"):
                seed_database(allow_production=False)


def test_seed_allows_production_with_explicit_override():
    with patch("app.cli.seed.get_settings") as mock_settings:
        mock_settings.return_value.app_env = "production"
        with patch.dict(
            "os.environ",
            {
                "SEED_ADMIN_PASSWORD": "admin-test-password",
                "SEED_REVIEWER_PASSWORD": "reviewer-test-password",
                "SEED_ANNOTATOR_PASSWORD": "annotator-test-password",
            },
            clear=True,
        ):
            with patch("app.cli.seed.SessionLocal") as mock_session_local:
                mock_db = MagicMock()
                mock_session_local.return_value = mock_db
                # Mock query calls so it runs smoothly
                mock_db.query.return_value.filter.return_value.one_or_none.return_value = MagicMock()
                seed_database(allow_production=True)
                assert mock_db.commit.called


def test_development_seed_does_not_print_passwords(monkeypatch, capsys):
    with patch("app.cli.seed.get_settings") as settings, patch("app.cli.seed.SessionLocal"):
        settings.return_value.app_env = "development"
        for role in ("ADMIN", "REVIEWER", "ANNOTATOR"):
            monkeypatch.setenv(f"SEED_{role}_PASSWORD", f"test-marker-{role}")
        seed_database()

    output = capsys.readouterr()
    assert "Seed complete" in output.out
    assert "test-marker-" not in output.out + output.err
