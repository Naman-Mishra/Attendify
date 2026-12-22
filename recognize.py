"""
Live multi-face recognition + automatic attendance.

Detects every face in the webcam frame, matches each against enrolled
students, draws labelled boxes, and marks attendance once per student per day.

The AI runs in a background thread, so the video stays smooth even when
recognition is slow.

Usage:
    python recognize.py                 # default webcam, threshold 0.4, det 480, every 2
    python recognize.py --threshold 0.35
    python recognize.py --camera 1
    python recognize.py --det 320       # smaller detection size = faster
    python recognize.py --every 3       # send a frame to the AI every N frames

Controls in the window:
    Q / ESC  quit          O  overlay on/off
"""
import argparse
import sys
import threading
import time

import cv2

import db
from recognizer import FaceEngine, match_embedding, DEFAULT_THRESHOLD


class RecognitionWorker(threading.Thread):
    """Runs detection + matching in the background so the video never freezes.

    The main thread hands over the newest frame; the worker processes it and
    leaves the results for the main thread to pick up. Database writes stay in
    the main thread (SQLite connections are not thread-safe by default).
    """

    def __init__(self, engine, known_embs, known_labels, known_fks, threshold):
        super().__init__(daemon=True)
        self.engine = engine
        self.known_embs = known_embs
        self.known_labels = known_labels
        self.known_fks = known_fks
        self.threshold = threshold
        self._lock = threading.Lock()
        self._frame = None
        self._results = []
        self._fresh = False
        self._wake = threading.Event()
        self._stop_event = threading.Event()
        self.last_ms = 0.0

    def submit(self, frame):
        """Give the worker the newest frame (an older unprocessed one is dropped)."""
        with self._lock:
            self._frame = frame
        self._wake.set()

    def take_results(self):
        """Return new results [(bbox, student_id, dist)] or None if nothing new."""
        with self._lock:
            if not self._fresh:
                return None
            self._fresh = False
            return self._results

    def stop(self):
        self._stop_event.set()
        self._wake.set()

    def run(self):
        while not self._stop_event.is_set():
            self._wake.wait()
            self._wake.clear()
            if self._stop_event.is_set():
                break
            with self._lock:
                frame, self._frame = self._frame, None
            if frame is None:
                continue
            start = time.time()
            try:
                faces = self.engine.detect(frame)
                results = []
                for f in faces:
                    sid, dist = match_embedding(
                        f.normed_embedding, self.known_embs,
                        self.known_labels, self.known_fks, self.threshold
                    )
                    results.append((f.bbox.astype(int), sid, dist))
            except Exception as exc:  # keep the video running if one frame fails
                print(f"[recognition error] {exc}")
                continue
            self.last_ms = (time.time() - start) * 1000
            with self._lock:
                self._results = results
                self._fresh = True


class CameraStream(threading.Thread):
    """Reads the camera continuously so the main loop always gets the newest frame."""
    def __init__(self, cap):
        super().__init__(daemon=True)
        self.cap = cap
        self.frame = None
        self.ok = True
        self._stop_event = threading.Event()

    def run(self):
        while not self._stop_event.is_set():
            ok, frame = self.cap.read()
            if not ok:
                self.ok = False
                break
            self.frame = frame

    def read(self):
        return self.frame

    def stop(self):
        self._stop_event.set()
        

def main():
    ap = argparse.ArgumentParser(description="Multi-face attendance.")
    ap.add_argument("--camera", type=int, default=0)
    ap.add_argument("--threshold", type=float, default=DEFAULT_THRESHOLD,
                    help="Cosine-distance threshold (lower = stricter)")
    ap.add_argument("--every", type=int, default=3,
                    help="Send a frame to the AI every N frames (3 = smoother; 2 = max accuracy)")
    ap.add_argument("--det", type=int, default=320,
                    help="Detection size in pixels (320 = faster, 480 = smooth default, 640 = better for far faces)")
    args = ap.parse_args()

    conn = db.connect()
    engine = FaceEngine(det_size=(args.det, args.det))
    print(f"AI model is running on: {engine.active_provider}")
    if engine.active_provider != "CUDAExecutionProvider":
        print("  (GPU not in use - running on CPU, which is slower. "
              "Try --det 320 and --every 3 until the GPU/CUDA setup is fixed.)")

    known_embs, known_labels, known_fks = db.load_known_faces(conn)
    if known_embs is None:
        print("No enrolled students found. Run enroll.py first.")
        return
    print(f"Loaded {len(known_labels)} face sample(s). Threshold={args.threshold}")

    # DirectShow is the fastest camera backend on Windows.
    backend = cv2.CAP_DSHOW if sys.platform == "win32" else cv2.CAP_ANY
    cap = cv2.VideoCapture(args.camera, backend)
    if not cap.isOpened():
        raise SystemExit("Could not open webcam.")
    # Small frames + MJPG + a 1-frame buffer keep the preview smooth.
    cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
    cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
    cap.set(cv2.CAP_PROP_FPS, 30)
    cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
    stream = CameraStream(cap)
    stream.start()

    marked_today = {(r["student_id"]) for r in db.get_attendance_for_date(conn)}
    print(f"Already marked today: {sorted(marked_today) or 'none'}")
    print("Press Q/ESC to quit.")

    worker = RecognitionWorker(engine, known_embs, known_labels, known_fks, args.threshold)
    worker.start()

    frame_idx = 0
    last_frame = None
    last_results = []     # cached [(bbox, label, dist, is_new)]
    overlay = True
    fps, last_tick = 0.0, time.time()

    try:
        while True:
            frame = stream.read()
            if frame is None:
                time.sleep(0.005)
                continue
            if not stream.ok:
                break
            if frame is last_frame:
                # The camera has no new frame yet; sleep instead of spinning the CPU.
                time.sleep(0.002)
                continue
            last_frame = frame
            frame_idx += 1

            # Hand a copy of the frame to the AI thread (we draw on `frame` below).
            if frame_idx % args.every == 0:
                worker.submit(frame.copy())

            # Pick up fresh recognition results, if the AI finished a frame.
            new_results = worker.take_results()
            if new_results is not None:
                results = []
                for bbox, sid, dist in new_results:
                    is_new = False
                    if sid is not None and sid not in marked_today:
                        fk = known_fks[known_labels.index(sid)]
                        if db.mark_attendance(conn, fk):
                            marked_today.add(sid)
                            is_new = True
                            print(f"[MARKED] {sid}  dist={dist:.3f}  "
                                  f"({len(marked_today)} present today)")
                    results.append((bbox, sid, dist, is_new))
                last_results = results

            if overlay:
                for bbox, sid, dist, is_new in last_results:
                    x1, y1, x2, y2 = bbox
                    if sid is None:
                        color, label = (0, 0, 255), "Unknown"
                    elif is_new:
                        color, label = (0, 255, 0), f"{sid} MARKED"
                    else:
                        color, label = (255, 180, 0), f"{sid}"
                    cv2.rectangle(frame, (x1, y1), (x2, y2), color, 2)
                    cv2.putText(frame, label, (x1, max(20, y1 - 8)),
                                cv2.FONT_HERSHEY_SIMPLEX, 0.7, color, 2)
                    cv2.putText(frame, f"d={dist:.2f}", (x1, y2 + 18),
                                cv2.FONT_HERSHEY_SIMPLEX, 0.5, color, 1)

            # HUD: present count, video FPS, AI time per frame
            now = time.time()
            fps = 0.9 * fps + 0.1 * (1.0 / max(now - last_tick, 1e-6))
            last_tick = now
            cv2.putText(frame, f"Present today: {len(marked_today)}", (10, 28),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2)
            cv2.putText(frame, f"FPS {fps:.0f} | AI {worker.last_ms:.0f} ms", (10, 56),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 2)
            cv2.imshow("Face Attendance", frame)

            key = cv2.waitKey(1) & 0xFF
            if key in (ord("q"), 27):
                break
            if key == ord("o"):
                overlay = not overlay
    finally:
        worker.stop()
        stream.stop()
        cap.release()
        cv2.destroyAllWindows()
        print(f"Session ended. {len(marked_today)} student(s) present today.")


if __name__ == "__main__":
    main()
