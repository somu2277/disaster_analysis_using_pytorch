import React from 'react';
import { AlertTriangle, Cpu, CheckCircle2, Info, ShieldAlert } from 'lucide-react';
import { getDetectorSourceLabel, getUncertaintyWarning } from '../../utils/thermalDisplay';

/**
 * Displays mandatory honesty banners:
 * - Red MOCK warning whenever mocked payloads are flagged
 * - Rescue dispatch verification banner for unclear detections / MEDIUM or HIGH uncertainty
 * - Model/detector version, baseline/LLM-estimate flag, and parallel run clear/unclear + min/max stats
 */
const HonestyBanners = ({ record, summary }) => {
  if (!record) return null;

  const unclearCount = summary?.unclear ?? 0;
  const uncertaintyWarning = summary ? getUncertaintyWarning(summary.uncertainty, unclearCount) : null;
  const sourceLabel = getDetectorSourceLabel(record);
  const consistency = record.consistency;

  return (
    <div className="space-y-3">
      {record.isMocked && (
        <div
          role="alert"
          className="rounded-lg border-2 border-[#DC2626] bg-[#FEF2F2] dark:bg-[#450A0A]/50 px-4 py-3 text-[#B91C1C] dark:text-[#FCA5A5] flex items-center gap-2.5 text-[13px] font-semibold"
        >
          <ShieldAlert className="w-5 h-5 shrink-0" />
          <span>MOCK RESULT — Synthetic or mocked detector response active. Do not use for dispatch decisions.</span>
        </div>
      )}

      {uncertaintyWarning && (
        <div
          role="status"
          className={`rounded-lg border px-4 py-3 flex items-start gap-2.5 text-[13px] ${
            summary.uncertainty === 'HIGH'
              ? 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] dark:border-[#7F1D1D]/70 dark:bg-[#450A0A]/40 dark:text-[#FCA5A5]'
              : 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309] dark:border-[#78350F]/70 dark:bg-[#451A03]/40 dark:text-[#FCD34D]'
          }`}
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-semibold">
              {uncertaintyWarning} ({summary.uncertainty} uncertainty).
            </div>
            {summary.uncertaintyReasons?.length > 0 && (
              <p className="text-[12px] opacity-90">{summary.uncertaintyReasons.join(' ')}</p>
            )}
          </div>
        </div>
      )}

      <div className="rounded-lg border border-border-dark bg-bg-surface px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12px]">
        <div className="flex flex-wrap items-center gap-2 text-text-sec">
          <Cpu className="w-3.5 h-3.5 text-brand shrink-0" />
          <span className="font-medium text-text-main">{sourceLabel}</span>
          <span className="px-1.5 py-0.5 rounded bg-bg-deep border border-border-dark text-[11px] font-mono">
            v{record.version || 1}
          </span>
          {record.cached && (
            <span className="px-1.5 py-0.5 rounded bg-brand-soft text-brand border border-brand/25 text-[11px] font-medium">
              Cached (SHA-256)
            </span>
          )}
          {summary?.humanReviewed && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#ECFDF5] text-[#047857] border border-[#A7F3D0] dark:bg-[#064E3B]/40 dark:text-[#34D399] text-[11px] font-semibold">
              <CheckCircle2 className="w-3 h-3" /> Edited by human
            </span>
          )}
          {summary?.tiled && (
            <span className="px-1.5 py-0.5 rounded bg-bg-deep border border-border-dark text-[11px]">Tiled</span>
          )}
          {summary?.tta && (
            <span className="px-1.5 py-0.5 rounded bg-bg-deep border border-border-dark text-[11px]">Flip-TTA</span>
          )}
        </div>

        {consistency && Array.isArray(consistency.runs) && consistency.runs.length > 1 && (
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-text-muted tabular-nums">
            <Info className="w-3.5 h-3.5 shrink-0" />
            <span>
              Runs ({consistency.runs.length}): totals [{consistency.runs.join(', ')}] • Min–Max total {consistency.min} to {consistency.max}
              {consistency.clearMedian !== null && consistency.clearMedian !== undefined
                ? ` • Medians (clear=${consistency.clearMedian}, unclear=${consistency.unclearMedian})`
                : ''}
              {' '}• σ={consistency.stdDev} • Agreement {Math.round((consistency.agreementScore || 0) * 100)}%
            </span>
            {consistency.lowConfidence && (
              <span className="px-1.5 py-0.5 rounded bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA] font-semibold">
                LOW CONFIDENCE
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default HonestyBanners;
