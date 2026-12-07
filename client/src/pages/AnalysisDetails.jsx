import React, { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Download,
  Printer,
  Image as ImageIcon,
  ScanEye,
  X,
  Info,
  CheckCircle2,
  Thermometer,
  Users,
  ShieldAlert,
  Loader2,
  Building
} from 'lucide-react';
import { getHistoryRecordDetail, downloadHistoryReportPdf } from '../services/historyApi';
import { extractApiErrorMessage, resolveAssetUrl } from '../services/apiClient';

import StatusBadge from '../components/ui/StatusBadge';
import SafeImage from '../components/shared/SafeImage';
import ImageComparison from '../components/shared/ImageComparison';
import InteractiveImageViewer from '../components/shared/InteractiveImageViewer';
import HonestyBanners from '../components/shared/HonestyBanners';
import ThermalReviewSection from '../components/shared/ThermalReviewSection';
import VisibilityTooltip from '../components/shared/VisibilityTooltip';
import { BuildingDamageRateChart, SeverityDistributionChart } from '../components/shared/DisasterCharts';
import { ErrorState } from '../components/ui/StateComponents';
import {
  formatPeopleHeadline,
  getEffectiveThermalSummary,
  getTemperatureDisplay,
  getDetectorSourceLabel
} from '../utils/thermalDisplay';

const formatDateTime = (dateString) => {
  if (!dateString) return 'Unavailable';
  const dt = new Date(dateString);
  if (Number.isNaN(dt.getTime())) return 'Unavailable';
  return dt.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
};

const DetailsSkeleton = () => (
  <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Loading analysis report">
    <div className="h-10 w-64 bg-bg-surface rounded" />
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="h-24 bg-bg-charcoal border border-border-dark rounded-lg" />
      ))}
    </div>
    <div className="h-72 bg-bg-charcoal border border-border-dark rounded-lg" />
    <div className="h-44 bg-bg-charcoal border border-border-dark rounded-lg" />
  </div>
);

const ImageModal = ({ modalData, onClose }) => {
  useEffect(() => {
    if (!modalData) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [modalData, onClose]);

  if (!modalData) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 print:hidden"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={modalData.title}
        className="bg-bg-charcoal border border-border-dark rounded-lg max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-border-dark bg-bg-surface flex items-center justify-between gap-4">
          <h3 className="text-[14px] font-semibold text-text-main">{modalData.title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close image modal"
            className="p-1.5 rounded text-text-muted hover:text-text-main hover:bg-bg-charcoal transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 overflow-auto flex-1 flex items-center justify-center bg-bg-deep">
          {modalData.boxes ? (
            <div className="w-full">
              <InteractiveImageViewer
                src={resolveAssetUrl(modalData.src)}
                alt={modalData.title}
                boxes={modalData.boxes}
                imageWidth={modalData.imageWidth}
                imageHeight={modalData.imageHeight}
                isTrainedDetector={Boolean(modalData.isTrainedDetector)}
                showLegend={Boolean(modalData.showLegend)}
              />
            </div>
          ) : (
            <SafeImage
              src={modalData.src}
              alt={modalData.title}
              containerClassName="w-full min-h-[300px] border-0"
              className="max-h-[72vh] w-auto object-contain"
              fallbackText="Image file is unavailable on the server."
            />
          )}
        </div>
      </div>
    </div>
  );
};

const AnalysisDetails = () => {
  const { type = 'auto', id } = useParams();
  const location = useLocation();
  const backSearch = location.state?.backSearch || '';

  const [refreshTick, setRefreshTick] = useState(0);
  const requestKey = `${type}|${id || ''}|${refreshTick}`;
  const [detailState, setDetailState] = useState({
    key: null,
    record: null,
    error: null
  });
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [downloadError, setDownloadError] = useState(null);
  const [modalData, setModalData] = useState(null);

  const handleRetry = () => {
    setRefreshTick((c) => c + 1);
  };

  useEffect(() => {
    if (!id) return undefined;
    const controller = new AbortController();

    getHistoryRecordDetail(type, id, controller.signal)
      .then(({ data }) => {
        if (!controller.signal.aborted) {
          setDetailState({
            key: requestKey,
            record: data?.record || data || null,
            error: null
          });
        }
      })
      .catch((err) => {
        const msg = extractApiErrorMessage(err, 'Failed to load analysis report.');
        if (msg && !controller.signal.aborted) {
          setDetailState({
            key: requestKey,
            record: null,
            error: msg
          });
        }
      });

    return () => {
      controller.abort();
    };
  }, [type, id, requestKey]);

  const loading = Boolean(id) && detailState.key !== requestKey;
  const record = id && detailState.key === requestKey ? detailState.record : null;
  const error = !id ? 'Analysis ID is missing.' : detailState.key === requestKey ? detailState.error : null;

  const handleDownloadPdf = async () => {
    if (!record) return;
    setDownloadingPdf(true);
    setDownloadError(null);
    try {
      const recordType = record.analysisType || (record.peopleDetected !== undefined ? 'thermal' : 'damage');
      await downloadHistoryReportPdf(recordType, record.analysisId || record._id);
    } catch (err) {
      setDownloadError(extractApiErrorMessage(err, 'Could not download PDF report. Please try again.'));
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const isThermal = record ? record.analysisType === 'thermal' || record.peopleDetected !== undefined : type === 'thermal';
  const thermalSummary = isThermal ? getEffectiveThermalSummary(record) : null;
  const tempDisplay = isThermal ? getTemperatureDisplay(record) : null;
  const hasThermalBoxes = isThermal && (thermalSummary?.activeBoxes?.length || 0) > 0;
  const hasBuildingBoxes =
    !isThermal && Array.isArray(record?.buildings) && record.buildings.some((b) => Boolean(b.boundingBox));
  const processedImageSource = record?.processedImagePath || (hasBuildingBoxes ? record.afterImagePath : hasThermalBoxes ? record.imagePath : null);

  return (
    <div className="space-y-6 animate-in fade-in duration-300 pb-12">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-dark pb-4 print:hidden">
        <Link
          to={`/history${backSearch}`}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-md border border-border-dark bg-bg-charcoal hover:bg-bg-surface text-[13px] font-medium text-text-main transition-colors"
        >
          <ArrowLeft className="w-4 h-4" /> Back to History
        </Link>

        {record && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setModalData({
                  title: isThermal ? 'Original Thermal Image' : 'Original Post-Disaster Image',
                  src: isThermal ? record.imagePath : record.afterImagePath || record.beforeImagePath
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-border-dark bg-bg-charcoal hover:bg-bg-surface text-[12px] font-medium text-text-main transition-colors"
            >
              <ImageIcon className="w-3.5 h-3.5 text-brand" /> View Original Image
            </button>

            <button
              type="button"
              disabled={!processedImageSource}
              onClick={() =>
                setModalData({
                  title: hasBuildingBoxes
                    ? 'AI Building Detection Overlay'
                    : hasThermalBoxes
                      ? 'Thermal Person Detection Overlay'
                      : 'Processed Image',
                  src: processedImageSource,
                  imageWidth: thermalSummary?.aiSummary?.imageWidth,
                  imageHeight: thermalSummary?.aiSummary?.imageHeight,
                  isTrainedDetector: record?.detectorMode === 'trained_detector',
                  showLegend: hasThermalBoxes,
                  boxes: hasBuildingBoxes
                    ? record.buildings.map((b) => ({
                        ...b,
                        label: `B${b.buildingId} (${b.damageLevel})`
                      }))
                    : hasThermalBoxes
                      ? thermalSummary.activeBoxes
                      : undefined
                })
              }
              title={processedImageSource ? 'View processed/annotated image' : 'No processed image available for this scan'}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-border-dark bg-bg-charcoal hover:bg-bg-surface text-[12px] font-medium text-text-main transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <ScanEye className="w-3.5 h-3.5 text-brand" /> View Processed Image
            </button>

            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-border-dark bg-bg-charcoal hover:bg-bg-surface text-[12px] font-medium text-text-main transition-colors"
            >
              <Printer className="w-3.5 h-3.5" /> Print Report
            </button>

            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={downloadingPdf}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-brand hover:bg-brand-hover text-[12px] font-semibold text-white transition-colors disabled:opacity-60"
            >
              {downloadingPdf ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> Generating PDF...
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5" /> Download Report as PDF
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {downloadError && (
        <div className="print:hidden">
          <ErrorState message={downloadError} onRetry={handleDownloadPdf} />
        </div>
      )}

      {loading ? (
        <DetailsSkeleton />
      ) : error ? (
        <ErrorState message={error} onRetry={handleRetry} />
      ) : !record ? (
        <ErrorState message="Analysis record not found." onRetry={handleRetry} />
      ) : (
        <div className="space-y-6">
          {/* Report Header Card */}
          <div className="bg-bg-charcoal border border-border-dark rounded-lg p-5 sm:p-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded text-[11px] font-semibold border bg-brand-soft text-brand border-brand/25 uppercase tracking-wider">
                    {isThermal ? <Thermometer className="w-3.5 h-3.5" /> : <Building className="w-3.5 h-3.5" />}
                    {isThermal ? 'Thermal Analysis Report' : 'Building Damage Assessment Report'}
                  </span>
                  <StatusBadge status={record.status || 'COMPLETED'} />
                  <StatusBadge status={isThermal ? record.riskLevel : record.severityLevel} />
                </div>
                <h1 className="text-xl sm:text-2xl font-bold text-text-main font-mono tracking-tight">
                  {record.analysisId || record._id}
                </h1>
                <p className="text-[13px] text-text-muted">
                  Analyzed on {formatDateTime(record.createdAt)}
                </p>
              </div>
            </div>
          </div>

          <HonestyBanners record={record} summary={isThermal ? thermalSummary : null} />

          {/* THERMAL DETAILS */}
          {isThermal && (
            <>
              {/* Key Metrics */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-bg-charcoal border border-border-dark rounded-lg p-4 sm:col-span-2">
                  <div className="flex items-center gap-1.5 text-[11px] text-text-sec uppercase tracking-wider mb-1">
                    <Users className="w-3.5 h-3.5 text-brand" /> People Estimate {thermalSummary.humanReviewed ? '(Human Verified)' : ''}
                    <VisibilityTooltip />
                  </div>
                  <div className="text-[17px] sm:text-[19px] font-bold text-text-main tabular-nums">
                    {formatPeopleHeadline(thermalSummary)}
                  </div>
                  <div className="text-[11px] text-text-muted mt-1">{getDetectorSourceLabel(record)}</div>
                </div>

                <div className="bg-bg-charcoal border border-border-dark rounded-lg p-4">
                  <div className="flex items-center gap-1.5 text-[11px] text-text-sec uppercase tracking-wider mb-1">
                    <Thermometer className="w-3.5 h-3.5 text-brand" /> Temperature Info
                  </div>
                  <div className="text-[14px] font-semibold text-text-main mt-1 tabular-nums">
                    {tempDisplay.text}
                  </div>
                </div>

                <div className="bg-bg-charcoal border border-border-dark rounded-lg p-4">
                  <div className="text-[11px] text-text-sec uppercase tracking-wider mb-1">Priority &amp; Uncertainty</div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <StatusBadge status={record.riskLevel || 'MEDIUM'} />
                    <StatusBadge status={`Uncertainty: ${thermalSummary.uncertainty}`} />
                  </div>
                </div>
              </div>

              {/* Original Thermal Image & Annotated Review Section */}
              <div className="bg-bg-charcoal border border-border-dark rounded-lg p-5">
                <ThermalReviewSection
                  record={record}
                  imageSrc={resolveAssetUrl(record.imagePath)}
                  onRecordUpdated={(updated) =>
                    setDetailState({ key: requestKey, record: updated, error: null })
                  }
                />
              </div>

              {/* Complete AI Report */}
              <div className="bg-bg-charcoal border border-border-dark rounded-lg p-5 space-y-3">
                <h2 className="text-[12px] font-semibold text-text-main uppercase tracking-wider flex items-center gap-2">
                  <Info className="w-4 h-4 text-brand" /> Summary Narrative (Detector-Grounded)
                </h2>
                <p className="text-[14px] text-text-sec leading-relaxed">
                  {record.aiExplanation || 'No narrative report stored for this analysis.'}
                </p>
              </div>
            </>
          )}

          {/* BUILDING DAMAGE DETAILS */}
          {!isThermal && (
            <>
              {/* Key Metrics */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-bg-charcoal border border-border-dark rounded-lg p-4">
                  <div className="text-[11px] text-text-sec uppercase tracking-wider mb-1">Damage Classification</div>
                  <div className="text-[15px] font-bold text-text-main mt-1">{record.damageClassification}</div>
                </div>

                <div className="bg-bg-charcoal border border-border-dark rounded-lg p-4">
                  <div className="text-[11px] text-text-sec uppercase tracking-wider mb-1">Damaged Buildings</div>
                  <div className="text-[24px] font-bold text-brand tabular-nums">
                    {record.damagedBuildings} / {record.totalBuildings}
                  </div>
                </div>

                <div className="bg-bg-charcoal border border-border-dark rounded-lg p-4">
                  <div className="text-[11px] text-text-sec uppercase tracking-wider mb-1">AI Visual Damage Rate</div>
                  <div className="text-[24px] font-bold text-brand tabular-nums">
                    {Math.round(record.overallDamageRate || 0)}%
                  </div>
                </div>

                <div className="bg-bg-charcoal border border-border-dark rounded-lg p-4">
                  <div className="text-[11px] text-text-sec uppercase tracking-wider mb-1">Confidence Score</div>
                  <div className="text-[24px] font-bold text-text-main tabular-nums">
                    {record.confidenceScore !== null && record.confidenceScore !== undefined
                      ? `${Math.round(record.confidenceScore * 100)}%`
                      : 'Unavailable'}
                  </div>
                </div>
              </div>

              {/* Before / After Comparison */}
              <div className="bg-bg-charcoal border border-border-dark rounded-lg p-5 space-y-4">
                <h2 className="text-[12px] font-semibold text-text-main uppercase tracking-wider">
                  Before / After Disaster Comparison
                </h2>
                <ImageComparison
                  beforeImage={resolveAssetUrl(record.beforeImagePath)}
                  afterImage={resolveAssetUrl(record.afterImagePath)}
                />
              </div>

              {/* Original & Detection Overlay Images */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-bg-charcoal border border-border-dark rounded-lg p-5 space-y-3">
                  <h2 className="text-[12px] font-semibold text-text-main uppercase tracking-wider">
                    Original Uploaded Images
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <div className="text-[11px] text-text-muted mb-1">Before Disaster</div>
                      <SafeImage
                        src={record.beforeImagePath}
                        alt="Before disaster original"
                        containerClassName="h-44 rounded-md"
                        onClick={(resolved) => setModalData({ title: 'Original Before-Disaster Image', src: resolved })}
                      />
                    </div>
                    <div>
                      <div className="text-[11px] text-text-muted mb-1">After Disaster</div>
                      <SafeImage
                        src={record.afterImagePath}
                        alt="After disaster original"
                        containerClassName="h-44 rounded-md"
                        onClick={(resolved) => setModalData({ title: 'Original After-Disaster Image', src: resolved })}
                      />
                    </div>
                  </div>
                </div>

                <div className="bg-bg-charcoal border border-border-dark rounded-lg p-5 space-y-3">
                  <h2 className="text-[12px] font-semibold text-text-main uppercase tracking-wider">
                    Processed / Detection Overlay
                  </h2>
                  {hasBuildingBoxes ? (
                    <InteractiveImageViewer
                      src={resolveAssetUrl(record.afterImagePath)}
                      alt="Building detection overlay"
                      boxes={record.buildings.map((b) => ({
                        ...b,
                        label: `B${b.buildingId} (${b.damageLevel})`
                      }))}
                    />
                  ) : record.processedImagePath ? (
                    <SafeImage
                      src={record.processedImagePath}
                      alt="Processed detection output"
                      containerClassName="h-44 rounded-md"
                      onClick={(resolved) => setModalData({ title: 'Processed Detection Image', src: resolved })}
                    />
                  ) : (
                    <div className="h-44 border border-dashed border-border-dark bg-bg-deep rounded-md flex items-center justify-center text-center px-6 text-[13px] text-text-muted">
                      No bounding-box overlay or separate processed image stored for this record.
                    </div>
                  )}
                </div>
              </div>

              {/* AI Summary & Charts */}
              <div className="bg-bg-charcoal border border-border-dark rounded-lg p-5 space-y-3">
                <h2 className="text-[12px] font-semibold text-text-main uppercase tracking-wider flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-brand" /> AI Damage Assessment & Explanation
                </h2>
                <p className="text-[14px] text-text-sec leading-relaxed">{record.summary}</p>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-bg-charcoal border border-border-dark rounded-lg p-5">
                  <h3 className="text-[12px] font-semibold text-text-main uppercase tracking-wider mb-3">
                    Severity Distribution
                  </h3>
                  <SeverityDistributionChart
                    counts={{
                      noDamage: record.noDamage,
                      low: record.lowDamage,
                      medium: record.mediumDamage,
                      high: record.highDamage,
                      uncertain: record.uncertain
                    }}
                    height={190}
                  />
                </div>
                <div className="bg-bg-charcoal border border-border-dark rounded-lg p-5">
                  <h3 className="text-[12px] font-semibold text-text-main uppercase tracking-wider mb-3">
                    Per-Building Visual Damage Rate (%)
                  </h3>
                  <BuildingDamageRateChart buildings={record.buildings} height={190} />
                </div>
              </div>

              {/* Individual Building Assessments */}
              <div className="bg-bg-charcoal border border-border-dark rounded-lg overflow-hidden">
                <div className="px-5 py-4 border-b border-border-dark bg-bg-surface">
                  <h2 className="text-[12px] font-semibold text-text-main uppercase tracking-wider">
                    Building-by-Building Assessment
                  </h2>
                </div>
                {Array.isArray(record.buildings) && record.buildings.length > 0 ? (
                  <>
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-border-dark bg-bg-surface/60 text-text-sec text-[11px] uppercase tracking-wider">
                            <th className="px-5 py-3 font-semibold">Building</th>
                            <th className="px-5 py-3 font-semibold">Damage Level</th>
                            <th className="px-5 py-3 font-semibold">Est. Damage</th>
                            <th className="px-5 py-3 font-semibold">Confidence</th>
                            <th className="px-5 py-3 font-semibold">Reason</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border-dark">
                          {record.buildings.map((bldg) => (
                            <tr key={bldg.buildingId} className="hover:bg-bg-surface/50">
                              <td className="px-5 py-3.5 text-[13px] font-medium text-text-main whitespace-nowrap">
                                Building {bldg.buildingId < 10 ? `0${bldg.buildingId}` : bldg.buildingId}
                              </td>
                              <td className="px-5 py-3.5">
                                <StatusBadge status={bldg.damageLevel} />
                              </td>
                              <td className="px-5 py-3.5 text-[13px] text-text-main tabular-nums">
                                {Math.round(bldg.damageRate)}%
                              </td>
                              <td className="px-5 py-3.5 text-[13px] font-medium text-brand tabular-nums">
                                {Math.round((bldg.confidence || 0) * 100)}%
                              </td>
                              <td className="px-5 py-3.5 text-[13px] text-text-sec">{bldg.reason}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="md:hidden p-4 space-y-3">
                      {record.buildings.map((bldg) => (
                        <div key={bldg.buildingId} className="bg-bg-deep border border-border-dark rounded-lg p-3.5 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-[13px] font-semibold text-text-main">
                              Building {bldg.buildingId < 10 ? `0${bldg.buildingId}` : bldg.buildingId}
                            </span>
                            <StatusBadge status={bldg.damageLevel} />
                          </div>
                          <div className="grid grid-cols-2 gap-2 text-[12px]">
                            <div>
                              <span className="text-text-muted block text-[10px] uppercase">Est. Damage</span>
                              <span className="text-text-main font-medium tabular-nums">{Math.round(bldg.damageRate)}%</span>
                            </div>
                            <div>
                              <span className="text-text-muted block text-[10px] uppercase">Confidence</span>
                              <span className="text-brand font-medium tabular-nums">
                                {Math.round((bldg.confidence || 0) * 100)}%
                              </span>
                            </div>
                          </div>
                          <p className="text-[12px] text-text-sec border-t border-border-dark pt-2">{bldg.reason}</p>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="p-6 text-center text-[13px] text-text-muted">
                    No individual building records stored.
                  </div>
                )}
              </div>
            </>
          )}

          {/* Recommendations */}
          <div className="bg-bg-charcoal border border-border-dark rounded-lg p-5 space-y-3">
            <h2 className="text-[12px] font-semibold text-text-main uppercase tracking-wider flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-brand" />
              {isThermal ? 'Response Recommendations' : 'Recovery Recommendations'}
            </h2>
            {Array.isArray(record.recommendations) && record.recommendations.length > 0 ? (
              <ul className="space-y-2.5 text-[13px] text-text-sec">
                {record.recommendations.map((rec, idx) => (
                  <li key={idx} className="flex items-start gap-2.5">
                    <span className="w-5 h-5 rounded bg-brand-soft text-brand font-semibold text-[11px] flex items-center justify-center shrink-0 mt-0.5">
                      {idx + 1}
                    </span>
                    <span className="leading-relaxed">{rec}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-text-muted">
                No additional recommendations were recorded for this report.
              </p>
            )}
          </div>
        </div>
      )}

      <ImageModal modalData={modalData} onClose={() => setModalData(null)} />
    </div>
  );
};

export default AnalysisDetails;
