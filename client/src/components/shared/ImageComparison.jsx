import React, { useState } from 'react';
import { Columns, Layers, ZoomIn, ImageOff } from 'lucide-react';

const FallbackPanel = ({ label }) => (
  <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-text-muted bg-bg-deep px-4 text-center">
    <ImageOff className="w-6 h-6 opacity-60" />
    <span className="text-[12px]">{label} unavailable on server</span>
  </div>
);

const ImageComparison = ({ beforeImage, afterImage, compact = false }) => {
  const [mode, setMode] = useState('slider'); // 'slider' | 'side'
  const [sliderPosition, setSliderPosition] = useState(50);
  const [failedBeforeUrl, setFailedBeforeUrl] = useState(null);
  const [failedAfterUrl, setFailedAfterUrl] = useState(null);

  const beforeError = failedBeforeUrl === beforeImage;
  const afterError = failedAfterUrl === afterImage;

  const heightClass = compact
    ? 'h-[240px] sm:h-[280px]'
    : 'h-[280px] sm:h-[380px] md:h-[480px]';

  const handleSliderChange = (e) => {
    setSliderPosition(Number(e.target.value));
  };

  return (
    <div className="flex flex-col space-y-3">
      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-bg-charcoal border border-border-dark p-1.5 rounded-lg print:hidden">
        <div className="flex gap-1">
          <button
            type="button"
            onClick={() => setMode('slider')}
            className={`px-3 py-1.5 rounded text-[12px] font-medium flex items-center gap-1.5 transition-colors ${
              mode === 'slider' ? 'bg-brand-soft text-brand' : 'text-text-sec hover:text-text-main hover:bg-bg-surface/50'
            }`}
          >
            <Layers className="w-3.5 h-3.5" /> Overlay Slider
          </button>
          <button
            type="button"
            onClick={() => setMode('side')}
            className={`px-3 py-1.5 rounded text-[12px] font-medium flex items-center gap-1.5 transition-colors ${
              mode === 'side' ? 'bg-brand-soft text-brand' : 'text-text-sec hover:text-text-main hover:bg-bg-surface/50'
            }`}
          >
            <Columns className="w-3.5 h-3.5" /> Side by Side
          </button>
        </div>
        <div className="px-3 text-[12px] text-text-muted flex items-center gap-1.5">
          <ZoomIn className="w-3.5 h-3.5" /> {mode === 'slider' ? 'Drag to compare' : 'Aligned view'}
        </div>
      </div>

      {/* Viewer */}
      <div className="bg-bg-deep border border-border-dark rounded-lg overflow-hidden">
        {mode === 'slider' ? (
          <div className={`relative w-full ${heightClass} select-none group`}>
            {afterError || !afterImage ? (
              <FallbackPanel label="After-disaster image" />
            ) : (
              <img
                src={afterImage}
                alt="After disaster"
                className="absolute inset-0 w-full h-full object-cover"
                onError={() => setFailedAfterUrl(afterImage)}
              />
            )}

            <div
              className="absolute inset-0"
              style={{ clipPath: `inset(0 ${100 - sliderPosition}% 0 0)` }}
            >
              {beforeError || !beforeImage ? (
                <FallbackPanel label="Before-disaster image" />
              ) : (
                <img
                  src={beforeImage}
                  alt="Before disaster"
                  className="w-full h-full object-cover"
                  onError={() => setFailedBeforeUrl(beforeImage)}
                />
              )}
            </div>

            <div
              className="absolute inset-y-0 w-0.5 bg-brand cursor-ew-resize z-10 pointer-events-none"
              style={{ left: `calc(${sliderPosition}% - 1px)` }}
            >
              <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-8 bg-brand rounded-full shadow-lg flex items-center justify-center">
                <div className="w-3.5 h-3.5 flex justify-between">
                  <div className="w-0.5 h-full bg-white"></div>
                  <div className="w-0.5 h-full bg-white"></div>
                </div>
              </div>
            </div>

            <input
              type="range"
              min="0"
              max="100"
              value={sliderPosition}
              onChange={handleSliderChange}
              aria-label="Before and after comparison slider"
              className="absolute inset-0 w-full h-full opacity-0 cursor-ew-resize z-20"
            />

            <div className="absolute top-3 left-3 bg-bg-charcoal/90 backdrop-blur-sm text-text-main text-[11px] font-semibold px-2.5 py-1 rounded border border-border-dark select-none pointer-events-none tracking-wider">
              BEFORE
            </div>
            <div className="absolute top-3 right-3 bg-bg-charcoal/90 backdrop-blur-sm text-brand font-semibold text-[11px] px-2.5 py-1 rounded border border-border-dark select-none pointer-events-none tracking-wider">
              AFTER
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-px bg-border-dark">
            <div className={`relative bg-bg-deep ${heightClass}`}>
              {beforeError || !beforeImage ? (
                <FallbackPanel label="Before-disaster image" />
              ) : (
                <img
                  src={beforeImage}
                  alt="Before disaster"
                  className="w-full h-full object-cover"
                  onError={() => setFailedBeforeUrl(beforeImage)}
                />
              )}
              <div className="absolute top-3 left-3 bg-bg-charcoal/90 backdrop-blur-sm text-text-main text-[11px] font-semibold px-2.5 py-1 rounded border border-border-dark tracking-wider">
                BEFORE
              </div>
            </div>
            <div className={`relative bg-bg-deep ${heightClass}`}>
              {afterError || !afterImage ? (
                <FallbackPanel label="After-disaster image" />
              ) : (
                <img
                  src={afterImage}
                  alt="After disaster"
                  className="w-full h-full object-cover"
                  onError={() => setFailedAfterUrl(afterImage)}
                />
              )}
              <div className="absolute top-3 right-3 bg-bg-charcoal/90 backdrop-blur-sm text-brand font-semibold text-[11px] px-2.5 py-1 rounded border border-border-dark tracking-wider">
                AFTER
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default ImageComparison;
