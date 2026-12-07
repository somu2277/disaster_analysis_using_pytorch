import React, { useState } from 'react';
import { HelpCircle } from 'lucide-react';
import { VISIBILITY_DEFINITIONS } from '../../utils/thermalDisplay';

/**
 * Accessible tooltip defining "Clearly visible", "Unclear / partly visible",
 * and "Below UNCLEAR_THRESHOLD" next to thermal people counts.
 */
const VisibilityTooltip = () => {
  const [open, setOpen] = useState(false);

  return (
    <span
      className="relative inline-flex items-center align-middle"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        aria-label="Visibility tier definitions"
        aria-expanded={open}
        className="inline-flex items-center justify-center rounded-full p-0.5 text-text-muted hover:text-brand focus:outline-none focus:ring-2 focus:ring-brand/40 transition-colors"
      >
        <HelpCircle className="w-3.5 h-3.5" />
      </button>

      {open && (
        <div
          role="tooltip"
          className="absolute left-0 top-full mt-2 z-50 w-72 sm:w-80 rounded-lg border border-border-dark bg-bg-charcoal p-3 shadow-xl text-left text-[11px] leading-relaxed text-text-sec normal-case tracking-normal font-normal space-y-2"
        >
          <div>
            <span className="font-semibold text-text-main">{VISIBILITY_DEFINITIONS.clear.label}:</span>{' '}
            {VISIBILITY_DEFINITIONS.clear.summary}
          </div>
          <div>
            <span className="font-semibold text-text-main">{VISIBILITY_DEFINITIONS.unclear.label}:</span>{' '}
            {VISIBILITY_DEFINITIONS.unclear.summary}
          </div>
          <div className="pt-1 border-t border-border-dark text-text-muted">
            <span className="font-semibold">{VISIBILITY_DEFINITIONS.ignored.label}:</span>{' '}
            {VISIBILITY_DEFINITIONS.ignored.summary}
          </div>
        </div>
      )}
    </span>
  );
};

export default VisibilityTooltip;
