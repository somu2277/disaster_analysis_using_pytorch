"""
FastAPI microservice hosting PyTorch Ultralytics YOLOv8 thermal people detection.
Deploy on Hugging Face Spaces (Docker), Render Docker Web Service, Railway, or Colab GPU.
Do NOT deploy on Vercel serverless functions (exceeds 250MB bundle / PyTorch runtime limits).
"""

from __future__ import annotations

import io
import os
from typing import Optional

import numpy as np
from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from PIL import Image

from detector import (
    CLEAR_THRESHOLD,
    DEFAULT_IMGSZ,
    DEFAULT_WEIGHTS,
    UNCLEAR_THRESHOLD,
    DetectorConfig,
    ThermalPersonDetector,
)

app = FastAPI(
    title="AI Disaster Intelligence — Thermal Person Detector Service",
    version="1.0.0",
)

detector = ThermalPersonDetector(weights_path=DEFAULT_WEIGHTS)


def is_radiometric_image(pil_image: Image.Image) -> bool:
    """
    Detect genuine FLIR/radiometric raw thermal image metadata.
    Standard colour-mapped RGB screenshots (JPG/PNG/WEBP) return False.
    """
    info = pil_image.info or {}
    if any(k in info for k in ("RawThermalImage", "PlanckR1", "PlanckB", "PlanckF")):
        return True
    exif = pil_image.getexif() if hasattr(pil_image, "getexif") else {}
    return any(str(v).lower().find("flir") != -1 and "thermal" in str(v).lower() for v in dict(exif).values())


@app.get("/health")
def health():
    return {
        "status": "ok",
        "detector": detector.detector_id,
        "is_baseline": detector.is_baseline,
        "weights_path": detector.weights_path,
    }


@app.post("/detect/people")
async def detect_people(
    image: UploadFile = File(...),
    imgsz: int = Query(DEFAULT_IMGSZ, ge=320, le=2048),
    tiled: bool = Query(True),
    tta: bool = Query(True),
    clahe: bool = Query(False),
    clear_threshold: Optional[float] = Query(None, ge=0.05, le=0.95),
    unclear_threshold: Optional[float] = Query(None, ge=0.01, le=0.9),
    confirmed_conf: Optional[float] = Query(None, ge=0.05, le=0.95),
    possible_conf: Optional[float] = Query(None, ge=0.01, le=0.9),
    is_mocked: Optional[bool] = Query(False),
):
    resolved_clear = (
        clear_threshold
        if clear_threshold is not None
        else (confirmed_conf if confirmed_conf is not None else CLEAR_THRESHOLD)
    )
    resolved_unclear = (
        unclear_threshold
        if unclear_threshold is not None
        else (possible_conf if possible_conf is not None else UNCLEAR_THRESHOLD)
    )
    if resolved_unclear > resolved_clear:
        raise HTTPException(
            status_code=422,
            detail=f"unclear_threshold ({resolved_unclear}) must be <= clear_threshold ({resolved_clear}).",
        )

    raw_bytes = await image.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded image payload is empty.")

    try:
        pil_img = Image.open(io.BytesIO(raw_bytes))
        radiometric = is_radiometric_image(pil_img)
        rgb = np.array(pil_img.convert("RGB"))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid image file: {exc}") from exc

    cfg = DetectorConfig(
        imgsz=imgsz,
        tiled=tiled,
        tta=tta,
        clahe=clahe,
        clear_threshold=resolved_clear,
        unclear_threshold=resolved_unclear,
    )

    try:
        result = detector.detect(rgb, cfg)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Detector inference failed: {exc}") from exc

    return {
        "people": result,
        "radiometric": radiometric,
        "temperature_status": "Measurable" if radiometric else "Not measurable from this image",
        "is_mocked": bool(is_mocked),
    }
