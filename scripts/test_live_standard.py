"""Run live-stack integration tests against standard deployment topology (PQ-28).

Requires standard docker-compose stack running (PostgreSQL, Redis, MinIO, API, Worker).
Usage:
    python scripts/test_live_standard.py
"""

import os
import subprocess
import sys


def main():
    os.environ.setdefault("API_URL", "http://localhost:8000")
    cmd = [
        sys.executable,
        "-m",
        "pytest",
        "-m",
        "live",
        "-v",
    ]
    print(f"[test_live_standard] Running live tests with API_URL={os.environ['API_URL']}...")
    return subprocess.run(cmd, check=False).returncode


if __name__ == "__main__":
    sys.exit(main())
