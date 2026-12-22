"""Runs the existing CLI scripts (enroll.py / recognize.py) as managed jobs.

The web dashboard never re-implements face recognition – it launches the
original scripts in a subprocess, streams their output back to the UI and lets
the admin stop them again.  Jobs live in memory for the lifetime of the server.
"""
from __future__ import annotations

import importlib.util
import os
import subprocess
import sys
import threading
from datetime import datetime

MAX_LOG_LINES = 400


def _now_iso() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _has_module(name: str) -> bool:
    try:
        return importlib.util.find_spec(name) is not None
    except Exception:
        return False


class TerminalManager:
    def __init__(self, root_dir: str):
        self.root = root_dir
        self._lock = threading.RLock()
        self._jobs: dict[int, dict] = {}
        self._procs: dict[int, subprocess.Popen] = {}
        self._next_id = 1

    # ------------------------------------------------------------------ info
    def deps(self) -> dict:
        return {
            "cv2": _has_module("cv2"),
            "insightface": _has_module("insightface"),
            "onnxruntime": _has_module("onnxruntime"),
            "python": sys.executable,
            "python_version": sys.version.split()[0],
            "enroll_script": os.path.exists(os.path.join(self.root, "enroll.py")),
            "recognize_script": os.path.exists(os.path.join(self.root, "recognize.py")),
        }

    def ready(self) -> bool:
        d = self.deps()
        return d["cv2"] and d["insightface"] and d["enroll_script"] and d["recognize_script"]

    def _public(self, job: dict, log_from: int | None = None) -> dict:
        log = job["log"]
        if log_from is not None and log_from > 0:
            log = log[log_from:]
        return {
            "id": job["id"],
            "kind": job["kind"],
            "label": job["label"],
            "status": job["status"],
            "started_at": job["started_at"],
            "ended_at": job["ended_at"],
            "exit_code": job["exit_code"],
            "student_fk": job.get("student_fk"),
            "log": log,
            "log_total": len(job["log"]),
        }

    def list_jobs(self) -> list[dict]:
        with self._lock:
            jobs = sorted(self._jobs.values(), key=lambda j: j["id"], reverse=True)
            return [self._public(j) for j in jobs]

    def get_job(self, job_id: int, log_from: int | None = None) -> dict | None:
        with self._lock:
            job = self._jobs.get(job_id)
            return self._public(job, log_from) if job else None

    def running(self, kind: str | None = None) -> dict | None:
        with self._lock:
            for job in self._jobs.values():
                if job["status"] == "running" and (kind is None or job["kind"] == kind):
                    return job
            return None

    # ------------------------------------------------------------------ start
    def _start(self, kind: str, label: str, args: list[str], student_fk: int | None = None) -> dict:
        with self._lock:
            if self.running():
                raise RuntimeError("A face terminal session is already running. Stop it before starting another one.")
            if not self.ready():
                raise RuntimeError(
                    "The face recognition runtime (OpenCV + InsightFace) is not installed in this Python environment."
                )
            job_id = self._next_id
            self._next_id += 1
            cmd = [sys.executable, "-u", *args]
            creation = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0) if os.name == "nt" else 0
            env = dict(os.environ)
            env.setdefault("PYTHONIOENCODING", "utf-8")
            try:
                proc = subprocess.Popen(
                    cmd,
                    cwd=self.root,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    stdin=subprocess.DEVNULL,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    bufsize=1,
                    creationflags=creation,
                    env=env,
                )
            except OSError as exc:
                raise RuntimeError(f"Could not start the terminal process: {exc}")
            job = {
                "id": job_id,
                "kind": kind,
                "label": label,
                "status": "running",
                "started_at": _now_iso(),
                "ended_at": None,
                "exit_code": None,
                "student_fk": student_fk,
                "log": ["$ " + " ".join(cmd[1:]), "Starting… a camera window will open on this computer."],
                "stop_requested": False,
            }
            self._jobs[job_id] = job
            self._procs[job_id] = proc
            threading.Thread(target=self._pump, args=(job_id, proc), daemon=True).start()
            return self._public(job)

    def _pump(self, job_id: int, proc: subprocess.Popen) -> None:
        try:
            if proc.stdout is not None:
                for line in proc.stdout:
                    with self._lock:
                        job = self._jobs[job_id]
                        job["log"].append(line.rstrip("\r\n"))
                        if len(job["log"]) > MAX_LOG_LINES:
                            job["log"] = job["log"][-MAX_LOG_LINES:]
            code = proc.wait()
        except Exception as exc:  # pragma: no cover - defensive
            code = -1
            with self._lock:
                self._jobs[job_id]["log"].append(f"[terminal error] {exc}")
        with self._lock:
            job = self._jobs[job_id]
            job["exit_code"] = code
            job["ended_at"] = _now_iso()
            if job["stop_requested"]:
                job["status"] = "stopped"
            else:
                job["status"] = "finished" if code == 0 else "failed"
            job["log"].append(f"Process exited with code {code}.")
            self._procs.pop(job_id, None)

    def start_enroll(self, student: dict, samples: int, camera: int) -> dict:
        args = [
            "enroll.py",
            "--id",
            student["student_id"],
            "--name",
            student["name"],
            "--samples",
            str(samples),
            "--camera",
            str(camera),
        ]
        return self._start("enroll", f"Face enrollment · {student['name']} ({student['student_id']})", args, student["fk"])

    def start_recognize(self, threshold: float, camera: int, det: int, every: int) -> dict:
        args = [
            "recognize.py",
            "--threshold",
            f"{threshold:g}",
            "--camera",
            str(camera),
            "--det",
            str(det),
            "--every",
            str(every),
        ]
        return self._start("recognize", "Live face recognition", args)

    def stop(self, job_id: int) -> dict | None:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return None
            proc = self._procs.get(job_id)
            if job["status"] == "running" and proc is not None:
                job["stop_requested"] = True
                job["log"].append("Stop requested – closing the camera window…")
                try:
                    proc.terminate()
                except Exception as exc:
                    job["log"].append(f"Could not stop process: {exc}")
            return self._public(job)

    def shutdown(self) -> None:
        with self._lock:
            for proc in list(self._procs.values()):
                try:
                    proc.terminate()
                except Exception:
                    pass
