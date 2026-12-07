import sys
from pathlib import Path

import numpy as np
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import app as app_module  # noqa: E402
from detector import (  # noqa: E402
    DetectorConfig,
    ThermalPersonDetector,
    assign_tiers_and_format,
    compute_uncertainty,
    generate_tile_windows,
    non_max_suppression,
)


def test_detector_count_always_equals_box_count_and_tiers():
    """Detector count invariant: estimated_max == clear + unclear == len(boxes), range is consistent."""
    def mock_predict(image_rgb, imgsz, conf, person_class_id):
        return [
            {"bbox": [20, 20, 120, 260], "score": 0.82},
            {"bbox": [150, 30, 230, 240], "score": 0.52},
            {"bbox": [300, 40, 340, 130], "score": 0.19},
            {"bbox": [350, 45, 380, 120], "score": 0.14},
            {"bbox": [400, 45, 420, 100], "score": 0.05},  # Below UNCLEAR_THRESHOLD -> dropped
        ]

    det = ThermalPersonDetector(weights_path="yolov8s.pt", predict_fn=mock_predict)
    img = np.zeros((320, 480, 3), dtype=np.uint8)
    result = det.detect(img, DetectorConfig(tiled=False, tta=False, clear_threshold=0.45, unclear_threshold=0.12))

    assert result["clear"] == 2
    assert result["unclear"] == 2
    assert result["estimated_min"] == result["clear"] == 2
    assert result["estimated_max"] == result["clear"] + result["unclear"] == 4
    assert len(result["boxes"]) == result["clear"] + result["unclear"] == result["estimated_max"]
    assert all(b["tier"] in ("clear", "unclear") for b in result["boxes"])


def test_tiering_below_between_above_thresholds_and_size_overlap():
    """
    Boxes below UNCLEAR_THRESHOLD are ignored; boxes between UNCLEAR and CLEAR go to 'unclear';
    boxes >= CLEAR go to 'clear' only if sufficiently large and non-overlapping.
    """
    # Image is 1000 x 1000 (1,000,000 px^2); min_clear_area = 8000 px^2, min_clear_height = 80 px
    detections = [
        {"bbox": [50, 50, 170, 350], "score": 0.85},     # Large, well-separated, >= 0.45 -> clear
        {"bbox": [250, 50, 370, 350], "score": 0.30},    # Between 0.12 and 0.45 -> unclear
        {"bbox": [450, 50, 550, 350], "score": 0.08},    # Below 0.12 -> dropped (not counted)
        {"bbox": [700, 50, 725, 110], "score": 0.91},    # High score but tiny (0.15% area, 6% h) -> unclear
        {"bbox": [800, 500, 920, 800], "score": 0.89},   # Overlaps next box IoU > 0.25 -> unclear
        {"bbox": [840, 510, 960, 810], "score": 0.86},   # Overlaps previous box IoU > 0.25 -> unclear
    ]

    tiered = assign_tiers_and_format(
        detections,
        width=1000,
        height=1000,
        clear_threshold=0.45,
        unclear_threshold=0.12,
    )

    assert len(tiered) == 5  # 0.08 dropped cleanly
    by_score = {item["score"]: item for item in tiered}
    assert by_score[0.85]["tier"] == "clear"
    assert by_score[0.3]["tier"] == "unclear"
    assert "score_below_clear_threshold" in by_score[0.3]["tier_reason"]
    assert by_score[0.91]["tier"] == "unclear"
    assert "small_relative_size" in by_score[0.91]["tier_reason"]
    assert by_score[0.89]["tier"] == "unclear"
    assert by_score[0.86]["tier"] == "unclear"
    assert "overlapping_neighbour" in by_score[0.89]["tier_reason"]


def test_tta_horizontal_flip_keeps_union():
    """A mirrored-only detection discovered in flipped orientation must appear in merged output."""
    def flip_aware_predict(image_rgb, imgsz, conf, person_class_id):
        # Detect marker bright patch on left side [10..60] when bright pixel exists there
        if int(image_rgb[50, 30, 0]) > 200:
            return [{"bbox": [10.0, 20.0, 60.0, 140.0], "score": 0.61}]
        return []

    img = np.zeros((200, 400, 3), dtype=np.uint8)
    # 0-indexed width=400: cv2.flip maps x=369 -> 400 - 1 - 369 = 30
    img[50, 369] = [255, 255, 255]

    det = ThermalPersonDetector(weights_path="yolov8s.pt", predict_fn=flip_aware_predict)
    no_tta = det.detect(img, DetectorConfig(tiled=False, tta=False))
    with_tta = det.detect(img, DetectorConfig(tiled=False, tta=True))

    assert no_tta["estimated_max"] == 0
    assert with_tta["estimated_max"] == 1
    bx1, _, bx2, _ = with_tta["boxes"][0]["bbox"]
    assert 330.0 <= bx1 <= 350.0 and 380.0 <= bx2 <= 400.0


def test_tiling_remaps_tile_coordinates_and_nms_merges_overlaps():
    windows = generate_tile_windows(1280, 720, overlap=0.25)
    assert len(windows) == 6

    merged = non_max_suppression(
        [
            {"bbox": [100, 100, 200, 300], "score": 0.8},
            {"bbox": [104, 102, 202, 298], "score": 0.65},
            {"bbox": [500, 120, 560, 240], "score": 0.4},
        ],
        iou_threshold=0.45,
    )
    assert len(merged) == 2
    assert merged[0]["score"] == 0.8


def test_uncertainty_high_when_many_unclear_or_small_overlapping_boxes():
    boxes = [
        {"bbox": [10, 10, 25, 35], "tier": "unclear"},
        {"bbox": [18, 12, 32, 37], "tier": "unclear"},
        {"bbox": [24, 14, 38, 39], "tier": "unclear"},
        {"bbox": [100, 10, 115, 35], "tier": "unclear"},
    ]
    level, reasons = compute_uncertainty(boxes, width=1000, height=600)
    assert level == "HIGH"
    assert len(reasons) >= 1


def test_fastapi_detect_endpoint_returns_schema_and_non_radiometric_flag():
    def mock_predict(image_rgb, imgsz, conf, person_class_id):
        return [{"bbox": [50, 50, 150, 250], "score": 0.77}]

    app_module.detector = ThermalPersonDetector(weights_path="yolov8s.pt", predict_fn=mock_predict)
    client = TestClient(app_module.app)

    import io
    from PIL import Image

    buf = io.BytesIO()
    Image.new("RGB", (300, 300), color=(20, 30, 80)).save(buf, format="PNG")
    buf.seek(0)

    res = client.post(
        "/detect/people?tiled=false&tta=false",
        files={"image": ("thermal_screenshot.png", buf.read(), "image/png")},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["radiometric"] is False
    assert body["temperature_status"] == "Not measurable from this image"
    assert body["people"]["clear"] == 1
    assert body["people"]["unclear"] == 0
    assert body["people"]["estimated_min"] == 1
    assert body["people"]["estimated_max"] == len(body["people"]["boxes"]) == 1
