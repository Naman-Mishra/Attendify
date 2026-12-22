"""
Face recognition engine wrapper around InsightFace.

Handles model loading and detection/embedding. Matching happens in
recognize.py using cosine similarity on the normed embeddings.
"""
import numpy as np
from insightface.app import FaceAnalysis

# Cosine-distance threshold for a match. Lower = stricter.
# InsightFace cosine distance: ~0.3 = very strict, ~0.4 = balanced, ~0.5 = loose.
DEFAULT_THRESHOLD = 0.4


class FaceEngine:
    def __init__(self, det_size=(640, 640), providers=None):
        # Let pip-installed CUDA/cuDNN DLLs be found (safe to fail).
        try:
            import onnxruntime as ort
            ort.preload_dlls()
        except Exception:
            pass

        # GPU first; InsightFace falls back to CPU if the GPU can't be loaded.
        if providers is None:
            providers = ["CUDAExecutionProvider", "CPUExecutionProvider"]

        # Attendance only needs face detection + recognition. Skipping the
        # landmark and gender/age models makes every frame much faster.
        self.app = FaceAnalysis(
            name="buffalo_l",
            allowed_modules=["detection", "recognition"],
            providers=providers,
        )
        self.app.prepare(ctx_id=0 if "CUDAExecutionProvider" in providers else -1,
                         det_size=det_size)

        # Which device is REALLY being used (CUDA or CPU)?
        self.active_provider = "unknown"
        for model in self.app.models.values():
            session = getattr(model, "session", None)
            if session is not None:
                self.active_provider = session.get_providers()[0]
                break

        # Warm-up: the very first inference is always slow, so do it now.
        try:
            self.app.get(np.zeros((480, 640, 3), dtype=np.uint8))
        except Exception:
            pass

    def detect(self, frame_bgr):
        """Return list of InsightFace Face objects (each has .bbox and .normed_embedding)."""
        faces = self.app.get(frame_bgr)
        # Sort biggest first so the largest (closest) face draws on top.
        faces.sort(key=lambda f: (f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]), reverse=True)
        return faces


def match_embedding(embedding, known_embs, known_labels, known_fks, threshold=DEFAULT_THRESHOLD):
    """
    Match one face embedding against the gallery.
    Returns (student_id or None, distance). Uses best (min) cosine distance.
    """
    if known_embs is None or len(known_embs) == 0:
        return None, 1.0
    # Embeddings are L2-normalized, so dot product == cosine similarity.
    sims = known_embs @ embedding
    dists = 1.0 - sims                      # cosine distance in [0, 2]
    best = int(np.argmin(dists))
    if dists[best] <= threshold:
        return known_labels[best], float(dists[best])
    return None, float(dists[best])