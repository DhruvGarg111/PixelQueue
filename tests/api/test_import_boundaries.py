"""Import-boundary rules for the modular monolith (plan §4.4).

Web routes may use services, models, and infrastructure; domain services
must not import route/HTTP dependency modules; job handlers may reuse
services but must not call HTTP routes. These checks run without a live
stack so they are pure static assertions over module sources.
"""

from pathlib import Path
import ast

REPO_ROOT = Path(__file__).resolve().parents[2]
APP_DIR = REPO_ROOT / "api" / "app"

SERVICE_FILES = [
    APP_DIR / "services" / "annotations.py",
    APP_DIR / "services" / "audit.py",
    APP_DIR / "services" / "auth_sessions.py",
    APP_DIR / "services" / "events.py",
    APP_DIR / "services" / "jobs.py",
    APP_DIR / "services" / "minio_client.py",
    APP_DIR / "services" / "image_validation.py",
]
FORBIDDEN_IN_SERVICES = {
    "app.api",  # route/HTTP layer
    "app.main",
}

FORBIDDEN_IN_ACCESS = {
    "fastapi",
    "app.api",
    "app.main",
}


def _imported_modules(path: Path) -> set[str]:
    tree = ast.parse(path.read_text(encoding="utf-8"))
    modules: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                modules.add(alias.name)
        elif isinstance(node, ast.ImportFrom) and node.module:
            modules.add(node.module)
    return modules


def test_domain_services_do_not_import_route_layer():
    """Services receive authorization context; they never import app.api."""
    for path in SERVICE_FILES:
        assert path.exists(), f"expected service module {path}"
        imported = _imported_modules(path)
        violations = {
            m
            for m in imported
            if any(m == f or m.startswith(f + ".") for f in FORBIDDEN_IN_SERVICES)
        }
        assert not violations, f"{path.name} imports route layer: {sorted(violations)}"


def test_access_module_is_http_free():
    """The authorization context stays free of HTTP/framework imports."""
    path = APP_DIR / "access.py"
    assert path.exists(), "app.access must exist"
    imported = _imported_modules(path)
    violations = {
        m
        for m in imported
        if any(m == f or m.startswith(f + ".") for f in FORBIDDEN_IN_ACCESS)
    }
    assert not violations, f"access.py imports HTTP machinery: {sorted(violations)}"


def test_worker_tasks_do_not_call_http_routes():
    """Job handlers reuse services; they never import route modules."""
    worker_dir = REPO_ROOT / "worker"
    for path in worker_dir.rglob("*.py"):
        imported = _imported_modules(path)
        violations = {m for m in imported if m == "app.api" or m.startswith("app.api.")}
        assert not violations, f"{path} imports route layer: {sorted(violations)}"


def test_job_execution_helpers_live_in_app_jobs():
    """app.jobs.execution is the canonical home; worker.execution re-exports."""
    assert (APP_DIR / "jobs" / "execution.py").exists()
    shim = (REPO_ROOT / "worker" / "execution.py").read_text(encoding="utf-8")
    assert "from app.jobs.execution import" in shim, "worker/execution.py must re-export app.jobs.execution"


def test_only_storage_adapters_import_object_store_sdks():
    """Routes and jobs depend on the port; only the MinIO adapter imports SDKs."""
    adapter_files = {APP_DIR / "storage" / "minio_backend.py"}
    checked = [
        *SERVICE_FILES,
        APP_DIR / "api" / "v1" / "images.py",
        APP_DIR / "api" / "v1" / "annotations.py",
        APP_DIR / "api" / "v1" / "exports.py",
        APP_DIR / "api" / "v1" / "projects.py",
        APP_DIR / "api" / "v1" / "health.py",
        APP_DIR / "main.py",
        APP_DIR / "jobs" / "execution.py",
    ]
    checked += [p for p in (APP_DIR / "storage").glob("*.py")]
    checked += [p for p in (REPO_ROOT / "worker").rglob("*.py")]
    checked += [p for p in (REPO_ROOT / "scripts").rglob("*.py")]
    for path in checked:
        if not path.exists() or path in adapter_files:
            continue
        imported = _imported_modules(path)
        violations = {m for m in imported if m == "minio" or m.startswith("minio.")}
        assert not violations, f"{path} imports the object-store SDK directly: {sorted(violations)}"
