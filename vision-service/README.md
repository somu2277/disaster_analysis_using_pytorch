# Thermal Person Detector Microservice (PyTorch + Ultralytics YOLOv8)

Separate Python inference service for recall-first thermal human detection.  
**Why not Vercel Serverless?** PyTorch + Ultralytics + OpenCV easily exceed Vercel Serverless Functions' 250 MB bundle ceiling and cold-start timeouts. Host this folder on a PyTorch-capable container host and connect Express via `DETECTOR_SERVICE_URL`.

## Supported Hosting Targets

1. **Hugging Face Spaces (Recommended Free Tier — 16 GB RAM CPU or T4 GPU)**
   - Create a new Space with SDK = **Docker**.
   - Push the `vision-service/` directory contents (including `Dockerfile`, `app.py`, `detector.py`, `requirements.txt`).
   - HF Spaces automatically exposes port `7860` (`EXPOSE 7860` already configured).
   - Set Express/Render env var: `DETECTOR_SERVICE_URL=https://<username>-<space-name>.hf.space`

2. **Render Docker Web Service / Railway**
   - Create a Web Service with Root Directory = `vision-service`, Environment = **Docker**.
   - Set `PORT` if overridden by host (`uvicorn app:app --host 0.0.0.0 --port ${PORT:-7860}`).
   - Note: Render Free 512 MB RAM tier is frequently too tight for PyTorch + `imgsz=1280`; use Hugging Face Spaces (16 GB RAM) or a paid >=2 GB RAM instance.

3. **Google Colab T4 (Testing / Demo Tunnel)**
   - Launch `uvicorn app:app --host 0.0.0.0 --port 7860` inside Colab and expose temporarily via ngrok / Cloudflare Tunnel while benchmarking.

## People Visibility Tiers & Threshold Definitions

- **Clearly visible (`clear`)**: A whole or mostly whole person, large enough to see the body shape (`>= 0.8%` image area and `>= 8%` height), detector score `>= CLEAR_THRESHOLD` (`CLEAR_THRESHOLD`, selected on a validation set rather than guessed; initial uncalibrated default `0.45`), and not heavily overlapped with another box (`max_neighbour_iou < 0.25`).
- **Unclear / partly visible (`unclear`)**: Detector score between `UNCLEAR_THRESHOLD` (initial default `0.12`) and `CLEAR_THRESHOLD`, OR small relative size, cut off/blurred, OR overlapping with a neighbouring detection (`IoU >= 0.25`). **A human must verify these boxes manually.**
- **Below `UNCLEAR_THRESHOLD`**: Dropped and not counted.

## API Contract (`POST /detect/people`)

Returns exact schema consumed by Node `thermalDetectorService.js`:

```json
{
  "people": {
    "clear": 4,
    "unclear": 9,
    "estimated_min": 4,
    "estimated_max": 13,
    "boxes": [
      {
        "bbox": [100, 120, 220, 400],
        "bbox_norm": [0.1, 0.2, 0.22, 0.66],
        "score": 0.72,
        "tier": "clear",
        "visibility": "clear",
        "tier_reason": "clear_body_shape",
        "area_ratio": 0.056,
        "height_ratio": 0.46,
        "max_neighbour_iou": 0.0
      }
    ],
    "uncertainty": "HIGH",
    "detector": "baseline-yolov8s-unhashed",
    "clear_threshold": 0.45,
    "unclear_threshold": 0.12,
    "is_baseline": true,
    "tta": true,
    "tiled": true,
    "clahe": false
  },
  "radiometric": false,
  "temperature_status": "Not measurable from this image"
}
```

> `clear + unclear == len(boxes)` and `estimated_min = clear`, `estimated_max = clear + unclear`.

## Uncertainty Rule

- **`HIGH`**: `unclear >= 4`, OR `unclear > clear` (with >= 2 total boxes), OR `>= 45%` of detected boxes are tiny (`< 0.8%` image area or `< 8%` image height), OR `>= 2` overlapping box pairs (`IoU >= 0.25`).
- **`MEDIUM`**: `unclear >= 1`, OR `>= 1` overlapping box pair, OR `>= 20%` tiny boxes, OR 0 detections.
- **`LOW`**: All detections are `clear`, well-separated, and above `CLEAR_THRESHOLD`.

## Run Tests Locally

```bash
cd vision-service
pytest -v
```
