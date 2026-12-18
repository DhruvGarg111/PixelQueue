"""Minimal supervisor for compact deployment mode (PQ-23).

Supervises both the Uvicorn web server and the database queue runner.
Forwards SIGTERM and SIGINT to all child processes.
Reaps children and terminates the container if either essential process exits.
"""

import os
import signal
import subprocess
import sys
import time
from typing import List


def run_supervisor(port: int = 8000) -> int:
    """Run migrations, then spawn and monitor both web and runner processes."""
    # 1. Run database migrations first
    print("[supervisor] Running database migrations...", flush=True)
    alembic_res = subprocess.run(
        [sys.executable, "-m", "alembic", "-c", "api/alembic.ini", "upgrade", "head"],
        check=False,
    )
    if alembic_res.returncode != 0:
        print(f"[supervisor] Database migration failed with code {alembic_res.returncode}", file=sys.stderr, flush=True)
        return alembic_res.returncode

    # 2. Launch web server and runner
    web_cmd = [
        sys.executable,
        "-m",
        "uvicorn",
        "app.main:app",
        "--host",
        "0.0.0.0",
        "--port",
        str(port),
    ]
    runner_cmd = [sys.executable, "-m", "app.jobs.runner"]

    print(f"[supervisor] Starting Uvicorn on port {port} and database runner...", flush=True)
    web_proc = subprocess.Popen(web_cmd)
    runner_proc = subprocess.Popen(runner_cmd)
    procs: List[subprocess.Popen] = [web_proc, runner_proc]

    terminating = False

    def handle_signal(sig, frame):
        nonlocal terminating
        if terminating:
            return
        terminating = True
        print(f"[supervisor] Received signal {sig}; shutting down children...", flush=True)
        for p in procs:
            if p.poll() is None:
                p.terminate()

    signal.signal(signal.SIGTERM, handle_signal)
    signal.signal(signal.SIGINT, handle_signal)

    # 3. Monitor both processes
    try:
        while True:
            for p in procs:
                ret = p.poll()
                if ret is not None:
                    name = "Uvicorn" if p is web_proc else "Queue runner"
                    print(f"[supervisor] {name} exited with status {ret}. Stopping remaining processes...", flush=True)
                    for other in procs:
                        if other.poll() is None:
                            other.terminate()
                    grace_deadline = time.time() + 10.0
                    while time.time() < grace_deadline:
                        if all(other.poll() is not None for other in procs):
                            break
                        time.sleep(0.5)
                    for other in procs:
                        if other.poll() is None:
                            other.kill()
                    return ret if ret is not None else 0
            time.sleep(0.5)
    except Exception as exc:
        print(f"[supervisor] Error in supervisor loop: {exc}", file=sys.stderr, flush=True)
        for p in procs:
            if p.poll() is None:
                p.kill()
        return 1


if __name__ == "__main__":
    target_port = int(os.getenv("PORT", "8000"))
    sys.exit(run_supervisor(target_port))
