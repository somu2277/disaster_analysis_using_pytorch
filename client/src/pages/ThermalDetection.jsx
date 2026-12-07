import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Activity, Users, Info, Trash2, FileText, ArrowRight, RefreshCw, Thermometer } from 'lucide-react';
import { analyzeThermal } from '../services/thermalApi';
import { createIdempotencyKey, extractApiErrorMessage, resolveAssetUrl } from '../services/apiClient';
import PageHeader from '../components/ui/PageHeader';
import UploadPanel from '../components/ui/UploadPanel';
import StatusBadge from '../components/ui/StatusBadge';
import HonestyBanners from '../components/shared/HonestyBanners';
import ThermalReviewSection from '../components/shared/ThermalReviewSection';
import VisibilityTooltip from '../components/shared/VisibilityTooltip';
import { ErrorState } from '../components/ui/StateComponents';
import {
  formatPeopleHeadline,
  getEffectiveThermalSummary,
  getTemperatureDisplay
} from '../utils/thermalDisplay';

const ThermalDetection = () => {
  const [selectedImage, setSelectedImage] = useState(null);
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);

  const handleUpload = (file) => {
    setSelectedImage(file);
    setPreview(URL.createObjectURL(file));
    setResult(null);
    setError(null);
  };

  const handleClear = () => {
    setPreview(null);
    setSelectedImage(null);
    setResult(null);
    setError(null);
  };

  const runAnalysis = async (forceReanalyze = false) => {
    if (!selectedImage || loading) return;

    setLoading(true);
    setError(null);
    const formData = new FormData();
    formData.append('image', selectedImage);
    const idempotencyKey = createIdempotencyKey();

    try {
      const { data } = await analyzeThermal(formData, idempotencyKey, { forceReanalyze });
      setResult(data);
    } catch (err) {
      setError(
        extractApiErrorMessage(err, "Analysis unavailable. We couldn't complete the AI analysis. Please try again.")
      );
    } finally {
      setLoading(false);
    }
  };

  const summary = getEffectiveThermalSummary(result);
  const tempInfo = getTemperatureDisplay(result);
  const displayImageSrc = result?.imagePath ? resolveAssetUrl(result.imagePath) : preview;

  return (
    <div className="space-y-6 animate-in fade-in duration-300 pb-12">
      <PageHeader
        title="Thermal Detection"
        description="Recall-first detection separating confirmed and possible people with transparent uncertainty."
      />

      <div className="grid lg:grid-cols-12 gap-6 lg:gap-8">
        {/* LEFT: IMAGE INPUT */}
        <div className="lg:col-span-4 space-y-5 flex flex-col">
          <h2 className="text-[12px] font-semibold text-text-main uppercase tracking-wider">Image Input</h2>

          <div className="flex-1 flex flex-col min-h-[260px]">
            <UploadPanel
              title="Thermal Scan"
              type="thermal"
              preview={preview}
              file={selectedImage}
              onUpload={handleUpload}
              onClear={handleClear}
            />
          </div>

          <div className="flex items-center gap-3">
            {preview && (
              <button
                type="button"
                onClick={handleClear}
                disabled={loading}
                className="p-3 bg-bg-charcoal border border-border-dark hover:bg-bg-surface text-text-sec hover:text-text-main rounded-md transition-colors disabled:opacity-50"
                title="Remove Image"
                aria-label="Remove thermal image"
              >
                <Trash2 className="w-5 h-5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => runAnalysis(false)}
              disabled={loading || !selectedImage}
              className="flex-1 bg-brand hover:bg-brand-hover text-white py-3 px-4 rounded-md font-semibold text-[14px] transition-colors flex justify-center items-center gap-2 disabled:opacity-50 disabled:bg-bg-surface disabled:text-text-sec disabled:border disabled:border-border-dark"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Running Recall Sweep...
                </>
              ) : (
                'Analyze Image'
              )}
            </button>
          </div>

          {result && selectedImage && (
            <button
              type="button"
              onClick={() => runAnalysis(true)}
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-md border border-border-dark bg-bg-charcoal hover:bg-bg-surface text-[13px] font-medium text-text-main flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Re-analyze (Create New Version)
            </button>
          )}

          {error && <ErrorState message={error} onRetry={() => runAnalysis(false)} />}
        </div>

        {/* RIGHT: ANALYSIS RESULT */}
        <div className="lg:col-span-8 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[12px] font-semibold text-text-main uppercase tracking-wider">Analysis Result</h2>
            {result && !loading && (
              <Link
                to={`/history/thermal/${encodeURIComponent(result.analysisId || result._id)}`}
                className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-brand hover:text-brand-hover transition-colors"
              >
                <FileText className="w-3.5 h-3.5" /> View Full Report <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            )}
          </div>

          {!result && !loading && (
            <div className="bg-bg-charcoal border border-dashed border-border-dark rounded-lg flex flex-col items-center justify-center min-h-[360px] text-text-muted">
              <Activity className="w-8 h-8 mb-3 opacity-30" />
              <p className="text-[13px]">Awaiting thermal image analysis</p>
            </div>
          )}

          {loading && (
            <div className="bg-bg-charcoal border border-border-dark rounded-lg flex flex-col items-center justify-center min-h-[360px]">
              <div className="relative w-10 h-10 mb-6">
                <div className="absolute inset-0 border-2 border-border-dark rounded-full"></div>
                <div className="absolute inset-0 border-2 border-brand rounded-full border-t-transparent animate-spin"></div>
              </div>
              <p className="text-[14px] font-medium text-text-main mb-2">Analyzing thermal imagery...</p>
              <ul className="text-[12px] text-text-sec space-y-1.5 text-center">
                <li>Checking SHA-256 cache &amp; radiometric metadata</li>
                <li>Scanning for confirmed &amp; possible human signatures</li>
                <li>Computing upper-bound priority &amp; uncertainty</li>
              </ul>
            </div>
          )}

          {result && !loading && (
            <div className="space-y-6 animate-in slide-in-from-bottom-4 duration-500">
              <HonestyBanners record={result} summary={summary} />

              <div className="bg-bg-charcoal border border-border-dark rounded-lg overflow-hidden">
                <div className="p-5 border-b border-border-dark flex flex-wrap items-center justify-between gap-4 bg-bg-surface">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded bg-brand-soft border border-brand/20 flex items-center justify-center text-brand shrink-0">
                      <Users className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="text-[11px] font-semibold text-text-sec uppercase tracking-wider inline-flex items-center gap-1.5">
                        People Estimate {summary.humanReviewed ? '(Human Verified)' : ''}
                        <VisibilityTooltip />
                      </div>
                      <div className="text-[18px] sm:text-[20px] font-bold text-text-main leading-snug mt-0.5 tabular-nums">
                        {formatPeopleHeadline(summary)}
                      </div>
                      {summary.isEstimatedByLlm && result.consistency?.runs?.length > 1 && (
                        <div className="text-[11px] text-text-muted mt-1 tabular-nums">
                          Estimated by AI vision model, may vary • Run totals min {result.consistency.min} to max {result.consistency.max} across {result.consistency.runs.length} runs
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={`Uncertainty: ${summary.uncertainty}`} />
                    <StatusBadge status={result.riskLevel} />
                  </div>
                </div>

                <div className="p-4 bg-bg-charcoal text-[14px] text-text-main flex items-start gap-3 border-b border-border-dark">
                  <Info className="w-5 h-5 text-brand shrink-0 mt-0.5" />
                  <p className="leading-relaxed">{result.aiExplanation}</p>
                </div>

                <div className="px-4 py-3 bg-bg-deep text-[12px] text-text-sec flex items-center gap-2">
                  <Thermometer className="w-4 h-4 text-brand shrink-0" />
                  <span>
                    Temperature: <strong className="text-text-main">{tempInfo.text}</strong>
                  </span>
                </div>
              </div>

              <ThermalReviewSection
                record={result}
                imageSrc={displayImageSrc}
                onRecordUpdated={(updated) => setResult(updated)}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ThermalDetection;
