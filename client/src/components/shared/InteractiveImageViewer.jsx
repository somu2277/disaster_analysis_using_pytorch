import React, { useRef, useState } from 'react';
import { ImageOff } from 'lucide-react';

/**
 * Normalize either building { ymin, xmin, ymax, xmax } or detector [x1, y1, x2, y2] boxes into [xmin, ymin, xmax, ymax] in 0..1.
 */
function resolveNormalizedCoords(box, imageWidth, imageHeight) {
  if (!box) return null;

  if (box.boundingBox) {
    const { ymin, xmin, ymax, xmax } = box.boundingBox;
    if ([ymin, xmin, ymax, xmax].every((v) => typeof v === 'number' && Number.isFinite(v))) {
      return [xmin, ymin, xmax, ymax];
    }
  }

  if (Array.isArray(box.bbox_norm) && box.bbox_norm.length === 4) {
    return box.bbox_norm;
  }

  if (Array.isArray(box.bbox) && box.bbox.length === 4 && imageWidth > 0 && imageHeight > 0) {
    const [x1, y1, x2, y2] = box.bbox;
    return [x1 / imageWidth, y1 / imageHeight, x2 / imageWidth, y2 / imageHeight];
  }

  return null;
}

const InteractiveImageViewer = ({
  src,
  alt,
  boxes = [],
  imageWidth = null,
  imageHeight = null,
  isTrainedDetector = false,
  reviewMode = false,
  onAddBox = null,
  showLegend = false
}) => {
  const [failedSrc, setFailedSrc] = useState(null);
  const [loadedSize, setLoadedSize] = useState({ src: null, width: 0, height: 0 });
  const imgRef = useRef(null);

  const failed = failedSrc === src;

  if (!src || failed) {
    return (
      <div className="rounded-lg bg-bg-deep border border-dashed border-border-dark flex flex-col items-center justify-center gap-2 min-h-[300px] px-4 text-center text-text-muted">
        <ImageOff className="w-6 h-6 opacity-60" />
        <span className="text-[12px]">Image file is unavailable on the server.</span>
      </div>
    );
  }

  const effWidth = imageWidth || (loadedSize.src === src ? loadedSize.width : 0) || 1000;
  const effHeight = imageHeight || (loadedSize.src === src ? loadedSize.height : 0) || 1000;

  const handleImageClick = (event) => {
    if (!reviewMode || !onAddBox || !imgRef.current) return;
    const rect = imgRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const cx = Math.min(Math.max((event.clientX - rect.left) / rect.width, 0.03), 0.97);
    const cy = Math.min(Math.max((event.clientY - rect.top) / rect.height, 0.05), 0.95);
    const halfW = 0.035;
    const halfH = 0.075;

    const nx1 = Number(Math.max(0, cx - halfW).toFixed(4));
    const ny1 = Number(Math.max(0, cy - halfH).toFixed(4));
    const nx2 = Number(Math.min(1, cx + halfW).toFixed(4));
    const ny2 = Number(Math.min(1, cy + halfH).toFixed(4));

    onAddBox({
      bbox: [
        Math.round(nx1 * effWidth),
        Math.round(ny1 * effHeight),
        Math.round(nx2 * effWidth),
        Math.round(ny2 * effHeight)
      ],
      bbox_norm: [nx1, ny1, nx2, ny2],
      score: null,
      tier: 'manual'
    });
  };

  return (
    <div className="space-y-2.5">
      {showLegend && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-bg-surface border border-border-dark rounded-md px-3 py-2 text-text-sec">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3.5 h-3 border-2 border-solid border-[#DC2626] rounded-[2px] inline-block" />
              Clearly visible
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3.5 h-3 border-2 border-dashed border-[#D97706] rounded-[2px] inline-block" />
              Unclear / partly visible (check manually)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3.5 h-3 border-2 border-solid border-[#059669] rounded-[2px] inline-block" />
              Human-added
            </span>
          </div>
          {reviewMode && (
            <span className="text-brand font-medium">Review active: click image to add a missed person</span>
          )}
        </div>
      )}

      <div className="relative rounded-lg overflow-hidden bg-bg-deep border border-border-dark flex items-center justify-center min-h-[260px]">
        <div
          className={`relative inline-block ${reviewMode ? 'cursor-crosshair' : ''}`}
          onClick={handleImageClick}
        >
          <img
            ref={imgRef}
            src={src}
            alt={alt}
            className="max-h-[580px] w-auto block select-none"
            onLoad={(e) => {
              if (!imageWidth || !imageHeight) {
                setLoadedSize({
                  src,
                  width: e.currentTarget.naturalWidth,
                  height: e.currentTarget.naturalHeight
                });
              }
            }}
            onError={() => setFailedSrc(src)}
          />

          {boxes.map((box, idx) => {
            const norm = resolveNormalizedCoords(box, effWidth, effHeight);
            if (!norm) return null;
            const [xmin, ymin, xmax, ymax] = norm;

            const top = `${ymin * 100}%`;
            const left = `${xmin * 100}%`;
            const height = `${Math.max(0.01, ymax - ymin) * 100}%`;
            const width = `${Math.max(0.01, xmax - xmin) * 100}%`;

            let borderStyle = 'border-2 border-solid border-brand';
            let bgColor = 'bg-brand/10';
            let labelBg = 'bg-brand';

            if (box.tier) {
              switch (String(box.tier).toLowerCase()) {
                case 'clear':
                case 'confirmed':
                  borderStyle = 'border-2 border-solid border-[#DC2626]';
                  bgColor = 'bg-[#DC2626]/10';
                  labelBg = 'bg-[#DC2626]';
                  break;
                case 'unclear':
                case 'possible':
                  borderStyle = 'border-2 border-dashed border-[#D97706]';
                  bgColor = 'bg-[#D97706]/10';
                  labelBg = 'bg-[#D97706]';
                  break;
                case 'manual':
                  borderStyle = 'border-2 border-solid border-[#059669]';
                  bgColor = 'bg-[#059669]/15';
                  labelBg = 'bg-[#059669]';
                  break;
                default:
                  break;
              }
            } else if (box.damageLevel) {
              switch (box.damageLevel.toUpperCase()) {
                case 'NO DAMAGE':
                case 'NORMAL':
                  borderStyle = 'border-2 border-solid border-text-sec';
                  bgColor = 'bg-text-sec/10';
                  labelBg = 'bg-text-sec';
                  break;
                case 'LOW':
                  borderStyle = 'border-2 border-solid border-[#D97706]';
                  bgColor = 'bg-[#D97706]/10';
                  labelBg = 'bg-[#D97706]';
                  break;
                case 'HIGH':
                  borderStyle = 'border-2 border-solid border-[#DC2626]';
                  bgColor = 'bg-[#DC2626]/10';
                  labelBg = 'bg-[#DC2626]';
                  break;
                default:
                  break;
              }
            }

            const scoreTag =
              isTrainedDetector && typeof box.score === 'number' && Number.isFinite(box.score)
                ? ` ${Math.round(box.score * 100)}%`
                : '';

            return (
              <div
                key={idx}
                className={`absolute pointer-events-none ${borderStyle} ${bgColor}`}
                style={{ top, left, height, width }}
              >
                <div
                  className={`absolute -top-5 left-0 ${labelBg} text-white text-[10px] font-bold px-1.5 py-0.2 whitespace-nowrap rounded-t leading-tight`}
                >
                  {box.label || `#${idx + 1}${scoreTag}`}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default InteractiveImageViewer;
