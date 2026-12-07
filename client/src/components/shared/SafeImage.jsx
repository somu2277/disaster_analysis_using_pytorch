import React, { useState } from 'react';
import { ImageOff } from 'lucide-react';
import { resolveAssetUrl } from '../../services/apiClient';

/**
 * Render an uploaded analysis image with a clean fallback when unavailable on disk.
 */
const SafeImage = ({
  src,
  alt,
  className = 'w-full h-full object-cover',
  containerClassName = '',
  fallbackText = 'Image unavailable on server',
  onClick
}) => {
  const [failedSrc, setFailedSrc] = useState(null);
  const resolvedSrc = resolveAssetUrl(src);
  const failed = failedSrc === resolvedSrc;

  if (!resolvedSrc || failed) {
    return (
      <div
        className={`border border-dashed border-border-dark bg-bg-deep flex flex-col items-center justify-center gap-1.5 text-text-muted px-3 text-center ${containerClassName}`}
      >
        <ImageOff className="w-5 h-5 opacity-60 shrink-0" />
        <span className="text-[11px] leading-snug">{fallbackText}</span>
      </div>
    );
  }

  return (
    <div
      className={`overflow-hidden border border-border-dark bg-bg-deep flex items-center justify-center ${
        onClick ? 'cursor-zoom-in' : ''
      } ${containerClassName}`}
      onClick={onClick ? () => onClick(resolvedSrc) : undefined}
    >
      <img
        src={resolvedSrc}
        alt={alt}
        className={className}
        loading="lazy"
        onError={() => setFailedSrc(resolvedSrc)}
      />
    </div>
  );
};

export default SafeImage;
