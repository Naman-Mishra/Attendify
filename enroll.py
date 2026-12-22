"""
Enrollment script.

Captures face samples for a student from the webcam and stores their
InsightFace embeddings in the database. Run once per student.

Usage:
    python enroll.py --id S001 --name "Alice Sharma"
    python enroll.py --id S001 --name "Alice Sharma" --samples 10

Press SPACE to capture a sample, Q / ESC to finish early. Moving your head
slightly between captures gives the recognizer more varied, robust samples.
"""
import argparse
import sys
import time

import cv2
import numpy as np

import db
from recognizer import FaceEngine, DEFAULT_THRESHOLD  # noqa: F401  (engine reused)


def main():
    ap = argparse.ArgumentParser(description="Enroll a student's face.")
    ap.add_argument("--id", required=True, help="Student ID, e.g. S001")
    ap.add_argument("--name", required=True, help="Student full name")
    ap.add_argument("--samples", type=int, default=10, help="Number of face samples to capture (default 10)")
    ap.add_argument("--camera", type=int, default=0, help="Webcam index")
    ap.add_argument("--gpu", action="store_true", help="Use GPU for face detection (if available)")
    args = ap.parse_args()

    conn = db.connect()
    student_fk = db.add_student(conn, args.id, args.name)
    print(f"Enrolling {args.name} ({args.id}) -> db row {student_fk}")

    providers = ["CUDAExecutionProvider", "CPUExecutionProvider"] if args.gpu else ["CPUExecutionProvider"]
    engine = FaceEngine(det_size=(320, 320), providers=providers)
    backend = cv2.CAP_DSHOW if sys.platform == "win32" else cv2.CAP_ANY
    cap = cv2.VideoCapture(args.camera, backend)
    if not cap.isOpened():
        raise SystemExit("Could not open webcam.")
    # Small MJPG frames with a 1-frame buffer keep the preview smooth.
    cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
    cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
    cap.set(cv2.CAP_PROP_FPS, 30)
    cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)

    captured = 0
    faces = None
    frame_no = 0
    print(f"Capture {args.samples} samples. SPACE = capture, Q/ESC = finish.")
    try:
        while captured < args.samples:
            ok, frame = cap.read()
            if not ok:
                break
            frame_no += 1
            # Detect on every second frame so the preview stays responsive.
            if frame_no % 2 == 1 or faces is None:
                faces = engine.detect(frame)
            display = frame.copy()
            if faces:
                b = faces[0].bbox.astype(int)
                cv2.rectangle(display, (b[0], b[1]), (b[2], b[3]), (0, 255, 0), 2)
                cv2.putText(display, "Face detected - press SPACE", (10, 30),
                            cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 255, 0), 2)
            else:
                cv2.putText(display, "No face", (10, 30),
                            cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 0, 255), 2)

            cv2.putText(display, f"Captured {captured}/{args.samples}", (10, 60),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 0), 2)
            cv2.imshow("Enrollment", display)

            key = cv2.waitKey(1) & 0xFF
            if key in (ord("q"), 27):
                break
            if key == 32 and faces:  # SPACE
                fresh = engine.detect(frame)
                if fresh:
                    faces = fresh
                emb = faces[0].normed_embedding
                db.add_face_sample(conn, student_fk, emb)
                captured += 1
                print(f"  sample {captured} saved")
                time.sleep(0.25)  # small pause so the next press is distinct
    finally:
        cap.release()
        cv2.destroyAllWindows()

    print(f"Done. {captured} sample(s) stored for {args.name} ({args.id}).")


if __name__ == "__main__":
    main()
