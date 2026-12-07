"""
High-recall YOLOv8 person detector designed for disaster and thermal imagery.

Implements toggleable recall improvements:
1. High input resolution inference (default imgsz=1280).
2. SAHI-style overlapping grid tiling merged via IoU NMS.
3. Horizontal-flip Test-Time Augmentation (TTA) union.
4. Dual confidence thresholds ("confirmed" vs low-threshold "possible").
5. Optional CLAHE luminance contrast enhancement (disabled by default until verified on val recall).
"""

from __future__ import annotations

import hashlib
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

import cv2
import numpy as np

DEFAULT_WEIGHTS = os.getenv("DETECTOR_WEIGHTS_PATH", "yolov8s.pt")
DEFAULT_PERSON_CLASS_ID = int(os.getenv("THERMAL_PERSON_CLASS_ID", "0"))
CLEAR_THRESHOLD = float(os.getenv("CLEAR_THRESHOLD", os.getenv("DETECTOR_CONFIRMED_CONF", "0.45")))
UNCLEAR_THRESHOLD = float(os.getenv("UNCLEAR_THRESHOLD", os.getenv("DETECTOR_POSSIBLE_CONF", "0.12")))
DEFAULT_CONFIRMED_CONF = CLEAR_THRESHOLD
DEFAULT_POSSIBLE_CONF = UNCLEAR_THRESHOLD
DEFAULT_IMGSZ = int(os.getenv("DETECTOR_IMGSZ", "1280"))
DEFAULT_NMS_IOU = float(os.getenv("DETECTOR_NMS_IOU", "0.45"))
DEFAULT_MIN_CLEAR_AREA_RATIO = float(os.getenv("CLEAR_MIN_AREA_RATIO", "0.008"))
DEFAULT_MIN_CLEAR_HEIGHT_RATIO = float(os.getenv("CLEAR_MIN_HEIGHT_RATIO", "0.08"))
DEFAULT_CLEAR_OVERLAP_IOU = float(os.getenv("CLEAR_OVERLAP_IOU", "0.25"))


@dataclass
class DetectorConfig:
    imgsz: int = DEFAULT_IMGSZ
    tiled: bool = True
    tta: bool = True
    clahe: bool = False
    clear_threshold: float = CLEAR_THRESHOLD
    unclear_threshold: float = UNCLEAR_THRESHOLD
    confirmed_conf: Optional[float] = None
    possible_conf: Optional[float] = None
    nms_iou: float = DEFAULT_NMS_IOU
    tile_overlap: float = 0.25
    person_class_id: int = DEFAULT_PERSON_CLASS_ID
    min_clear_area_ratio: float = DEFAULT_MIN_CLEAR_AREA_RATIO
    min_clear_height_ratio: float = DEFAULT_MIN_CLEAR_HEIGHT_RATIO
    clear_overlap_iou: float = DEFAULT_CLEAR_OVERLAP_IOU

    def __post_init__(self) -> None:
        if self.confirmed_conf is not None:
            self.clear_threshold = float(self.confirmed_conf)
        if self.possible_conf is not None:
            self.unclear_threshold = float(self.possible_conf)
        self.clear_threshold = float(self.clear_threshold)
        self.unclear_threshold = float(self.unclear_threshold)
        if self.unclear_threshold > self.clear_threshold:
            raise ValueError(
                f"UNCLEAR_THRESHOLD ({self.unclear_threshold}) must be <= CLEAR_THRESHOLD ({self.clear_threshold})."
            )
        self.confirmed_conf = self.clear_threshold
        self.possible_conf = self.unclear_threshold


def compute_file_sha256_prefix(file_path: str, length: int = 8) -> str:
    """Return short SHA-256 fingerprint of model weights for traceable detector versions."""
    path = Path(file_path)
    if not path.is_file():
        return "unhashed"
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while chunk := handle.read(65536):
            digest.update(chunk)
    return digest.hexdigest()[:length]


def apply_clahe_rgb(image_rgb: np.ndarray) -> np.ndarray:
    """Enhance local thermal contrast on luminance channel without altering RGB layout."""
    lab = cv2.cvtColor(image_rgb, cv2.COLOR_RGB2LAB)
    l_channel, a_channel, b_channel = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    l_enhanced = clahe.apply(l_channel)
    merged = cv2.merge((l_enhanced, a_channel, b_channel))
    return cv2.cvtColor(merged, cv2.COLOR_LAB2RGB)


def generate_tile_windows(width: int, height: int, overlap: float = 0.25) -> List[Tuple[int, int, int, int]]:
    """
    Generate overlapping tile coordinates (x1, y1, x2, y2) covering the image.
    Uses a 2x2 or 3x2 grid depending on image size to magnify small background figures.
    """
    if width < 400 or height < 300:
        return [(0, 0, width, height)]

    cols = 3 if width >= 1000 else 2
    rows = 2

    tile_w = int(np.ceil(width / (cols - (cols - 1) * overlap)))
    tile_h = int(np.ceil(height / (rows - (rows - 1) * overlap)))
    step_x = max(1, int(tile_w * (1.0 - overlap)))
    step_y = max(1, int(tile_h * (1.0 - overlap)))

    windows: List[Tuple[int, int, int, int]] = []
    for r in range(rows):
        y1 = min(r * step_y, max(0, height - tile_h))
        y2 = min(height, y1 + tile_h)
        for c in range(cols):
            x1 = min(c * step_x, max(0, width - tile_w))
            x2 = min(width, x1 + tile_w)
            windows.append((x1, y1, x2, y2))

    return windows


def compute_iou(box_a: List[float], box_b: List[float]) -> float:
    """Compute Intersection-over-Union between two [x1, y1, x2, y2] boxes."""
    ax1, ay1, ax2, ay2 = box_a
    bx1, by1, bx2, by2 = box_b

    ix1 = max(ax1, bx1)
    iy1 = max(ay1, by1)
    ix2 = min(ax2, bx2)
    iy2 = min(ay2, by2)

    iw = max(0.0, ix2 - ix1)
    ih = max(0.0, iy2 - iy1)
    inter = iw * ih
    if inter <= 0.0:
        return 0.0

    area_a = max(0.0, ax2 - ax1) * max(0.0, ay2 - ay1)
    area_b = max(0.0, bx2 - bx1) * max(0.0, by2 - by1)
    union = area_a + area_b - inter
    return inter / union if union > 0.0 else 0.0


def non_max_suppression(detections: List[Dict[str, Any]], iou_threshold: float = 0.45) -> List[Dict[str, Any]]:
    """Class-agnostic NMS keeping highest-scoring overlapping boxes across full frame, tiles, and TTA."""
    if not detections:
        return []

    ordered = sorted(detections, key=lambda d: d["score"], reverse=True)
    kept: List[Dict[str, Any]] = []

    for candidate in ordered:
        suppressed = False
        for existing in kept:
            if compute_iou(candidate["bbox"], existing["bbox"]) >= iou_threshold:
                suppressed = True
                break
        if not suppressed:
            kept.append(candidate)

    return kept


def assign_tiers_and_format(
    detections: List[Dict[str, Any]],
    width: int,
    height: int,
    clear_threshold: Optional[float] = None,
    unclear_threshold: Optional[float] = None,
    confirmed_conf: Optional[float] = None,
    possible_conf: Optional[float] = None,
    min_clear_area_ratio: float = DEFAULT_MIN_CLEAR_AREA_RATIO,
    min_clear_height_ratio: float = DEFAULT_MIN_CLEAR_HEIGHT_RATIO,
    clear_overlap_iou: float = DEFAULT_CLEAR_OVERLAP_IOU,
) -> List[Dict[str, Any]]:
    """
    Filter detections below unclear_threshold, then tier kept boxes into 'clear' vs 'unclear'
    using detector score, bounding-box size relative to the image, and IoU overlap with neighbours.
    """
    eff_clear = float(clear_threshold if clear_threshold is not None else (confirmed_conf if confirmed_conf is not None else CLEAR_THRESHOLD))
    eff_unclear = float(unclear_threshold if unclear_threshold is not None else (possible_conf if possible_conf is not None else UNCLEAR_THRESHOLD))

    img_w = max(width, 1)
    img_h = max(height, 1)
    img_area = max(img_w * img_h, 1)

    kept_boxes: List[Dict[str, Any]] = []
    for det in detections:
        score = float(det["score"])
        if score < eff_unclear:
            continue

        x1, y1, x2, y2 = det["bbox"]
        cx1 = round(float(max(0.0, min(width, x1))), 2)
        cy1 = round(float(max(0.0, min(height, y1))), 2)
        cx2 = round(float(max(0.0, min(width, x2))), 2)
        cy2 = round(float(max(0.0, min(height, y2))), 2)

        if cx2 <= cx1 or cy2 <= cy1:
            continue

        box_w = cx2 - cx1
        box_h = cy2 - cy1
        area_ratio = (box_w * box_h) / img_area
        height_ratio = box_h / img_h

        kept_boxes.append(
            {
                "bbox": [cx1, cy1, cx2, cy2],
                "bbox_norm": [
                    round(cx1 / img_w, 4),
                    round(cy1 / img_h, 4),
                    round(cx2 / img_w, 4),
                    round(cy2 / img_h, 4),
                ],
                "score": round(score, 4),
                "area_ratio": round(area_ratio, 5),
                "height_ratio": round(height_ratio, 4),
            }
        )

    formatted: List[Dict[str, Any]] = []
    for idx, box in enumerate(kept_boxes):
        max_neighbour_iou = 0.0
        for other_idx, other in enumerate(kept_boxes):
            if other_idx == idx:
                continue
            iou = compute_iou(box["bbox"], other["bbox"])
            if iou > max_neighbour_iou:
                max_neighbour_iou = iou

        reasons: List[str] = []
        if box["score"] < eff_clear:
            reasons.append("score_below_clear_threshold")
        if box["area_ratio"] < min_clear_area_ratio or box["height_ratio"] < min_clear_height_ratio:
            reasons.append("small_relative_size")
        if max_neighbour_iou >= clear_overlap_iou:
            reasons.append("overlapping_neighbour")

        tier = "unclear" if reasons else "clear"
        tier_reason = ", ".join(reasons) if reasons else "clear_body_shape"

        formatted.append(
            {
                **box,
                "max_neighbour_iou": round(max_neighbour_iou, 4),
                "tier": tier,
                "visibility": tier,
                "tier_reason": tier_reason,
            }
        )

    formatted.sort(key=lambda item: item["score"], reverse=True)
    return formatted


def compute_uncertainty(boxes: List[Dict[str, Any]], width: int, height: int) -> Tuple[str, List[str]]:
    """
    Deterministic uncertainty classifier for disaster recall safety.

    Rules:
    - HIGH when unclear detections >= 4, OR unclear > clear with >= 2 boxes,
      OR >= 45% of boxes are tiny (<0.8% image area / <8% height), OR >= 2 pairs overlap (IoU >= 0.25).
    - MEDIUM when unclear detections >= 1, OR >= 1 overlapping pair, OR >= 20% small boxes.
    - LOW otherwise.
    """
    total = len(boxes)
    if total == 0:
        return "MEDIUM", ["Zero people detected above unclear threshold; manual visual verification advised."]

    clear_count = sum(1 for b in boxes if b.get("tier") in ("clear", "confirmed"))
    unclear_count = sum(1 for b in boxes if b.get("tier") in ("unclear", "possible"))
    img_area = max(width * height, 1)

    small_count = 0
    for box in boxes:
        x1, y1, x2, y2 = box["bbox"]
        box_area = max(0.0, x2 - x1) * max(0.0, y2 - y1)
        box_h_ratio = max(0.0, y2 - y1) / max(height, 1)
        if (box_area / img_area) < DEFAULT_MIN_CLEAR_AREA_RATIO or box_h_ratio < DEFAULT_MIN_CLEAR_HEIGHT_RATIO:
            small_count += 1

    overlap_pairs = 0
    for i in range(total):
        for j in range(i + 1, total):
            if compute_iou(boxes[i]["bbox"], boxes[j]["bbox"]) >= DEFAULT_CLEAR_OVERLAP_IOU:
                overlap_pairs += 1

    small_ratio = small_count / total
    reasons: List[str] = []

    if unclear_count > 0:
        reasons.append(f"{unclear_count} unclear / partly visible detection(s) require manual check.")
    if overlap_pairs > 0:
        reasons.append(f"{overlap_pairs} overlapping bounding-box pair(s) (crowd occlusion risk).")
    if small_ratio >= 0.2:
        reasons.append(f"{small_count}/{total} detected figures are small relative to frame resolution.")

    if (
        unclear_count >= 4
        or (total >= 2 and unclear_count > clear_count)
        or small_ratio >= 0.45
        or overlap_pairs >= 2
    ):
        return "HIGH", reasons

    if unclear_count >= 1 or overlap_pairs >= 1 or small_ratio >= 0.2:
        return "MEDIUM", reasons

    return "LOW", ["All detections are clearly visible, well-separated, and above clear threshold."]


PredictFn = Callable[[np.ndarray, int, float, int], List[Dict[str, Any]]]


class ThermalPersonDetector:
    """Wrapper around Ultralytics YOLOv8 implementing high-recall detection and uncertainty quantification."""

    def __init__(
        self,
        weights_path: str = DEFAULT_WEIGHTS,
        predict_fn: Optional[PredictFn] = None,
    ) -> None:
        self.weights_path = weights_path
        self.is_baseline = "thermal" not in Path(weights_path).name.lower()
        self._model = None
        self._predict_fn = predict_fn
        self.weights_hash = "mock" if predict_fn is not None else compute_file_sha256_prefix(weights_path)
        model_stem = Path(weights_path).stem or "yolov8s"
        prefix = "baseline-" if self.is_baseline else ""
        self.detector_id = f"{prefix}{model_stem}-{self.weights_hash}"

    def _ensure_model(self):
        if self._model is None:
            from ultralytics import YOLO

            self._model = YOLO(self.weights_path)
            self.weights_hash = compute_file_sha256_prefix(self.weights_path)
            model_stem = Path(self.weights_path).stem or "yolov8s"
            prefix = "baseline-" if self.is_baseline else ""
            self.detector_id = f"{prefix}{model_stem}-{self.weights_hash}"
        return self._model

    def _run_raw_inference(
        self,
        image_rgb: np.ndarray,
        imgsz: int,
        conf: float,
        person_class_id: int,
    ) -> List[Dict[str, Any]]:
        if self._predict_fn is not None:
            return self._predict_fn(image_rgb, imgsz, conf, person_class_id)

        model = self._ensure_model()
        results = model.predict(
            source=image_rgb,
            imgsz=imgsz,
            conf=conf,
            classes=[person_class_id],
            verbose=False,
        )
        detections: List[Dict[str, Any]] = []
        if not results:
            return detections

        boxes = results[0].boxes
        if boxes is None:
            return detections

        xyxy = boxes.xyxy.cpu().numpy()
        confs = boxes.conf.cpu().numpy()
        for coords, score in zip(xyxy, confs):
            detections.append({"bbox": [float(c) for c in coords], "score": float(score)})
        return detections

    def detect(self, image_rgb: np.ndarray, config: Optional[DetectorConfig] = None) -> Dict[str, Any]:
        """Run high-recall person detection and return structured confirmed/possible/uncertainty payload."""
        cfg = config or DetectorConfig()
        height, width = image_rgb.shape[:2]

        working = apply_clahe_rgb(image_rgb) if cfg.clahe else image_rgb
        raw_detections: List[Dict[str, Any]] = []

        # Pass 1: Full-frame inference at high imgsz
        raw_detections.extend(self._run_raw_inference(working, cfg.imgsz, cfg.unclear_threshold, cfg.person_class_id))

        # Pass 2: Horizontal-flip TTA on full frame
        if cfg.tta:
            flipped = cv2.flip(working, 1)
            for det in self._run_raw_inference(flipped, cfg.imgsz, cfg.unclear_threshold, cfg.person_class_id):
                fx1, fy1, fx2, fy2 = det["bbox"]
                raw_detections.append(
                    {
                        "bbox": [float(width - fx2), float(fy1), float(width - fx1), float(fy2)],
                        "score": det["score"],
                    }
                )

        # Pass 3: SAHI-style overlapping tiles (+ flip union inside tiles when TTA active)
        if cfg.tiled:
            for tx1, ty1, tx2, ty2 in generate_tile_windows(width, height, cfg.tile_overlap):
                crop = working[ty1:ty2, tx1:tx2]
                crop_h, crop_w = crop.shape[:2]
                tile_imgsz = max(640, min(cfg.imgsz, max(crop_w, crop_h)))

                for det in self._run_raw_inference(crop, tile_imgsz, cfg.unclear_threshold, cfg.person_class_id):
                    bx1, by1, bx2, by2 = det["bbox"]
                    raw_detections.append(
                        {
                            "bbox": [bx1 + tx1, by1 + ty1, bx2 + tx1, by2 + ty1],
                            "score": det["score"],
                        }
                    )

                if cfg.tta:
                    crop_flipped = cv2.flip(crop, 1)
                    for det in self._run_raw_inference(
                        crop_flipped, tile_imgsz, cfg.unclear_threshold, cfg.person_class_id
                    ):
                        bx1, by1, bx2, by2 = det["bbox"]
                        raw_detections.append(
                            {
                                "bbox": [float(crop_w - bx2) + tx1, by1 + ty1, float(crop_w - bx1) + tx1, by2 + ty1],
                                "score": det["score"],
                            }
                        )

        merged = non_max_suppression(raw_detections, iou_threshold=cfg.nms_iou)
        formatted_boxes = assign_tiers_and_format(
            merged,
            width=width,
            height=height,
            clear_threshold=cfg.clear_threshold,
            unclear_threshold=cfg.unclear_threshold,
            min_clear_area_ratio=cfg.min_clear_area_ratio,
            min_clear_height_ratio=cfg.min_clear_height_ratio,
            clear_overlap_iou=cfg.clear_overlap_iou,
        )

        clear_count = sum(1 for b in formatted_boxes if b["tier"] == "clear")
        unclear_count = sum(1 for b in formatted_boxes if b["tier"] == "unclear")
        uncertainty, reasons = compute_uncertainty(formatted_boxes, width=width, height=height)

        return {
            "clear": clear_count,
            "unclear": unclear_count,
            "confirmed": clear_count,
            "possible": unclear_count,
            "estimated_min": clear_count,
            "estimated_max": clear_count + unclear_count,
            "boxes": formatted_boxes,
            "uncertainty": uncertainty,
            "uncertainty_reasons": reasons,
            "detector": self.detector_id,
            "is_baseline": self.is_baseline,
            "tta": bool(cfg.tta),
            "tiled": bool(cfg.tiled),
            "clahe": bool(cfg.clahe),
            "imgsz": int(cfg.imgsz),
            "clear_threshold": cfg.clear_threshold,
            "unclear_threshold": cfg.unclear_threshold,
            "confirmed_threshold": cfg.clear_threshold,
            "possible_threshold": cfg.unclear_threshold,
            "image_width": int(width),
            "image_height": int(height),
        }
