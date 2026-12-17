"""Run live-stack integration tests against compact deployment topology (PQ-28).

Requires compact docker-compose stack running (port 8010).
Usage:
    python scripts/test_live_compact.py
"""

import os
import subprocess
import sys


def main():
    os.environ.setdefault("API_URL", "http://localhost:8010")
    cmd = [
        sys.executable,
        "-m",
        "pytest",
        "-m",
        "live",
        "-v",
    ]
    print(f"[test_live_compact] Running live tests with API_URL={os.environ['API_URL']}...")
    return subprocess.run(cmd, check=False).returncode


if __name__ == "__main__":
    sys.exit(main())
