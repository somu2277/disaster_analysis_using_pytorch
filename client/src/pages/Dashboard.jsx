import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  Building,
  RefreshCw,
  ArrowRight,
  Thermometer,
  Users,
  Clock,
  CheckCircle2,
  FileText
} from 'lucide-react';
import { getDashboardLatest } from '../services/dashboardApi';
import { extractApiErrorMessage, resolveAssetUrl } from '../services/apiClient';

import PageHeader from '../components/ui/PageHeader';
import KpiCard from '../components/ui/KpiCard';
import StatusBadge from '../components/ui/StatusBadge';
import SafeImage from '../components/shared/SafeImage';
import ImageComparison from '../components/shared/ImageComparison';
import VisibilityTooltip from '../components/shared/VisibilityTooltip';
import { EmptyState, ErrorState } from '../components/ui/StateComponents';
import {
  formatPeopleHeadline,
  getEffectiveThermalSummary,
  getTemperatureDisplay,
  getDetectorSourceLabel
} from '../utils/thermalDisplay';

const formatDateTime = (dateString) => {
  if (!dateString) return 'None recorded';
  const dt = new Date(dateString);
  if (Number.isNaN(dt.getTime())) return 'Unavailable';
  return dt.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
};

const Dashboard = () => {
  const [refreshTick, setRefreshTick] = useState(0);
  const [dataState, setDataState] = useState({
    tick: -1,
    payload: null,
    error: null,
    lastRefreshedAt: null
  });
  const navigate = useNavigate();

  const handleRefresh = () => {
    setRefreshTick((c) => c + 1);
  };

  useEffect(() => {
    const controller = new AbortController();

    getDashboardLatest(controller.signal)
      .then(({ data }) => {
        if (!controller.signal.aborted) {
          setDataState({
            tick: refreshTick,
            payload: data,
            error: null,
            lastRefreshedAt: new Date()
          });
        }
      })
      .catch((err) => {
        const msg = extractApiErrorMessage(err, 'Failed to load current analysis overview.');
        if (msg && !controller.signal.aborted) {
          setDataState((prev) => ({
            ...prev,
            tick: refreshTick,
            error: msg
          }));
        }
      });

    return () => {
      controller.abort();
    };
  }, [refreshTick]);

  const loading = dataState.tick !== refreshTick;
  const payload = dataState.payload;
  const error = dataState.tick === refreshTick ? dataState.error : null;
  const lastRefreshedAt = dataState.lastRefreshedAt;

  const latestThermal = payload?.latestThermal || null;
  const latestDamage = payload?.latestDamage || null;
  const overview = payload?.overview || null;
  const thermalSummary = getEffectiveThermalSummary(latestThermal);
  const thermalTemp = getTemperatureDisplay(latestThermal);

  const rightHeaderContent = (
    <div className="flex items-center gap-3 text-[12px] text-text-muted">
      <div className="flex flex-col items-start md:items-end">
        <span>Last synced</span>
        <span className="text-text-main font-medium tabular-nums">
          {lastRefreshedAt ? formatDateTime(lastRefreshedAt) : 'Syncing...'}
        </span>
      </div>
      <button
        type="button"
        onClick={handleRefresh}
        disabled={loading}
        className="p-2 bg-bg-charcoal border border-border-dark hover:bg-bg-surface rounded-md transition-colors text-text-sec hover:text-text-main disabled:opacity-50"
        title="Refresh Latest Analyses"
        aria-label="Refresh latest dashboard analyses"
      >
        <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-brand' : ''}`} />
      </button>
    </div>
  );

  return (
    <div className="space-y-6 sm:space-y-8 animate-in fade-in duration-300">
      <PageHeader
        title="Current Operations Overview"
        description="Live snapshot of the latest thermal human detection and building damage assessment."
        rightContent={rightHeaderContent}
      />

      {error ? (
        <ErrorState message={error} onRetry={handleRefresh} />
      ) : (
        <>
          {/* C. Current System Overview */}
          <section aria-label="Current System Overview" className="space-y-3">
            <h2 className="text-[12px] font-semibold text-text-sec uppercase tracking-wider">
              Current System Overview
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <KpiCard
                title="Latest Thermal Status"
                value={latestThermal ? latestThermal.riskLevel : 'No Scans'}
                subtitle={
                  latestThermal
                    ? `Clearly visible: ${thermalSummary.clear} | Unclear: ${thermalSummary.unclear} (est. ${thermalSummary.estimatedMin} to ${thermalSummary.estimatedMax}) • ${thermalSummary.uncertainty} uncertainty`
                    : 'Run a thermal analysis'
                }
                icon={Activity}
                highlight={latestThermal?.riskLevel === 'HIGH' || latestThermal?.riskLevel === 'CRITICAL'}
                isLoading={loading}
              />
              <KpiCard
                title="Latest Building Damage"
                value={latestDamage ? latestDamage.severityLevel : 'No Scans'}
                subtitle={
                  latestDamage
                    ? `${latestDamage.damagedBuildings}/${latestDamage.totalBuildings} damaged • ${Math.round(latestDamage.overallDamageRate)}%`
                    : 'Run a damage assessment'
                }
                icon={Building}
                highlight={latestDamage?.severityLevel === 'HIGH' || latestDamage?.severityLevel === 'CRITICAL'}
                isLoading={loading}
              />
              <KpiCard
                title="Completed Analyses"
                value={overview ? overview.totalAnalyses : 0}
                subtitle={`${overview?.thermalAnalyses || 0} Thermal • ${overview?.damageAnalyses || 0} Building`}
                icon={CheckCircle2}
                isLoading={loading}
              />
              <KpiCard
                title="Last Analysis"
                value={overview?.lastAnalysisAt ? 'Active' : 'Idle'}
                subtitle={
                  overview?.lastAnalysisAt
                    ? formatDateTime(overview.lastAnalysisAt)
                    : `Status: ${overview?.systemStatus || 'Operational'}`
                }
                icon={Clock}
                isLoading={loading}
              />
            </div>
          </section>

          {/* Current Module Snapshots (Latest Only) */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            {/* A. Latest Thermal Analysis */}
            <section className="bg-bg-charcoal border border-border-dark rounded-lg flex flex-col overflow-hidden">
              <div className="px-5 py-4 border-b border-border-dark bg-bg-surface flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-md bg-brand-soft border border-brand/20 flex items-center justify-center text-brand">
                    <Activity className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-[13px] font-semibold text-text-main uppercase tracking-wider">
                      Latest Thermal Analysis
                    </h2>
                    <p className="text-[11px] text-text-muted">
                      {latestThermal ? `ID: ${latestThermal.analysisId}` : 'Most recent thermal scan'}
                    </p>
                  </div>
                </div>
                <Link
                  to="/thermal-detection"
                  className="px-3 py-1.5 rounded text-[12px] font-semibold bg-brand hover:bg-brand-hover text-white transition-colors"
                >
                  New Thermal Scan
                </Link>
              </div>

              {loading ? (
                <div className="p-5 space-y-4 animate-pulse">
                  <div className="h-52 bg-bg-surface rounded-lg" />
                  <div className="grid grid-cols-3 gap-3">
                    <div className="h-14 bg-bg-surface rounded" />
                    <div className="h-14 bg-bg-surface rounded" />
                    <div className="h-14 bg-bg-surface rounded" />
                  </div>
                  <div className="h-16 bg-bg-surface rounded" />
                </div>
              ) : !latestThermal ? (
                <div className="p-5 flex-1 flex items-center justify-center">
                  <EmptyState
                    title="No thermal analysis yet"
                    description="Upload a thermal image in the Thermal Detection module to view live detections here."
                    action={
                      <button
                        type="button"
                        onClick={() => navigate('/thermal-detection')}
                        className="px-4 py-2 bg-brand hover:bg-brand-hover text-white text-[13px] font-medium rounded-md transition-colors"
                      >
                        Run Thermal Detection
                      </button>
                    }
                  />
                </div>
              ) : (
                <div className="p-5 flex-1 flex flex-col justify-between space-y-5">
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                      <span className="text-text-muted">
                        Analyzed:{' '}
                        <span className="text-text-main font-medium">{formatDateTime(latestThermal.createdAt)}</span>
                      </span>
                      <StatusBadge status={latestThermal.riskLevel || latestThermal.overallStatus} />
                    </div>

                    <SafeImage
                      src={latestThermal.imagePath}
                      alt={`Thermal scan ${latestThermal.analysisId}`}
                      containerClassName="h-56 w-full rounded-lg"
                      className="max-h-56 w-auto object-contain"
                      fallbackText="Original thermal image unavailable on server"
                    />

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="bg-bg-deep border border-border-dark rounded-md p-3">
                        <div className="flex items-center gap-1.5 text-[11px] text-text-muted uppercase tracking-wider mb-1">
                          <Users className="w-3.5 h-3.5 text-brand" /> People Estimate
                          <VisibilityTooltip />
                        </div>
                        <div className="text-[13px] font-bold text-text-main tabular-nums leading-snug">
                          {formatPeopleHeadline(thermalSummary)}
                        </div>
                      </div>

                      <div className="bg-bg-deep border border-border-dark rounded-md p-3">
                        <div className="flex items-center gap-1.5 text-[11px] text-text-muted uppercase tracking-wider mb-1">
                          <Thermometer className="w-3.5 h-3.5 text-brand" /> Temperature
                        </div>
                        <div className="text-[13px] font-semibold text-text-main tabular-nums mt-1">
                          {thermalTemp.text}
                        </div>
                      </div>

                      <div className="bg-bg-deep border border-border-dark rounded-md p-3">
                        <div className="text-[11px] text-text-muted uppercase tracking-wider mb-1">Source &amp; Uncertainty</div>
                        <div className="text-[12px] font-semibold text-text-main">
                          {thermalSummary.uncertainty} ({getDetectorSourceLabel(latestThermal)})
                        </div>
                      </div>
                    </div>

                    <div className="bg-bg-surface border border-border-dark rounded-md p-3.5">
                      <div className="text-[11px] font-semibold text-text-muted uppercase tracking-wider mb-1">
                        AI Summary
                      </div>
                      <p className="text-[13px] text-text-sec leading-relaxed line-clamp-3">
                        {latestThermal.aiExplanation || 'Thermal analysis completed.'}
                      </p>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-border-dark flex items-center justify-between gap-3">
                    <Link
                      to="/history?type=thermal"
                      className="text-[12px] font-medium text-text-muted hover:text-text-main transition-colors"
                    >
                      All Thermal Archives
                    </Link>
                    <Link
                      to={`/history/thermal/${encodeURIComponent(latestThermal.analysisId || latestThermal._id)}`}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-bg-surface hover:bg-brand-soft border border-border-dark hover:border-brand/30 text-[13px] font-semibold text-brand transition-colors"
                    >
                      <FileText className="w-4 h-4" /> View Full Report <ArrowRight className="w-4 h-4" />
                    </Link>
                  </div>
                </div>
              )}
            </section>

            {/* B. Latest Building Damage Analysis */}
            <section className="bg-bg-charcoal border border-border-dark rounded-lg flex flex-col overflow-hidden">
              <div className="px-5 py-4 border-b border-border-dark bg-bg-surface flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-md bg-brand-soft border border-brand/20 flex items-center justify-center text-brand">
                    <Building className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-[13px] font-semibold text-text-main uppercase tracking-wider">
                      Latest Building Damage Analysis
                    </h2>
                    <p className="text-[11px] text-text-muted">
                      {latestDamage ? `ID: ${latestDamage.analysisId}` : 'Most recent structural assessment'}
                    </p>
                  </div>
                </div>
                <Link
                  to="/building-damage"
                  className="px-3 py-1.5 rounded text-[12px] font-semibold bg-brand hover:bg-brand-hover text-white transition-colors"
                >
                  New Damage Scan
                </Link>
              </div>

              {loading ? (
                <div className="p-5 space-y-4 animate-pulse">
                  <div className="h-56 bg-bg-surface rounded-lg" />
                  <div className="grid grid-cols-3 gap-3">
                    <div className="h-14 bg-bg-surface rounded" />
                    <div className="h-14 bg-bg-surface rounded" />
                    <div className="h-14 bg-bg-surface rounded" />
                  </div>
                  <div className="h-16 bg-bg-surface rounded" />
                </div>
              ) : !latestDamage ? (
                <div className="p-5 flex-1 flex items-center justify-center">
                  <EmptyState
                    title="No building damage assessment yet"
                    description="Upload before and after disaster imagery in Building Damage Assessment to see the latest results here."
                    action={
                      <button
                        type="button"
                        onClick={() => navigate('/building-damage')}
                        className="px-4 py-2 bg-brand hover:bg-brand-hover text-white text-[13px] font-medium rounded-md transition-colors"
                      >
                        Run Damage Assessment
                      </button>
                    }
                  />
                </div>
              ) : (
                <div className="p-5 flex-1 flex flex-col justify-between space-y-5">
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                      <span className="text-text-muted">
                        Analyzed:{' '}
                        <span className="text-text-main font-medium">{formatDateTime(latestDamage.createdAt)}</span>
                      </span>
                      <div className="flex items-center gap-2">
                        <StatusBadge status={latestDamage.severityLevel} />
                      </div>
                    </div>

                    <ImageComparison
                      beforeImage={resolveAssetUrl(latestDamage.beforeImagePath)}
                      afterImage={resolveAssetUrl(latestDamage.afterImagePath)}
                      compact
                    />

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="bg-bg-deep border border-border-dark rounded-md p-3">
                        <div className="text-[11px] text-text-muted uppercase tracking-wider mb-1">Classification</div>
                        <div className="text-[13px] font-semibold text-text-main leading-snug">
                          {latestDamage.damageClassification}
                        </div>
                      </div>

                      <div className="bg-bg-deep border border-border-dark rounded-md p-3">
                        <div className="text-[11px] text-text-muted uppercase tracking-wider mb-1">
                          Damaged / Visual Rate
                        </div>
                        <div className="text-[18px] font-bold text-brand tabular-nums">
                          {latestDamage.damagedBuildings}/{latestDamage.totalBuildings}{' '}
                          <span className="text-[12px] font-medium text-text-sec">
                            ({Math.round(latestDamage.overallDamageRate)}%)
                          </span>
                        </div>
                      </div>

                      <div className="bg-bg-deep border border-border-dark rounded-md p-3">
                        <div className="text-[11px] text-text-muted uppercase tracking-wider mb-1">Confidence</div>
                        <div className="text-[18px] font-bold text-brand tabular-nums">
                          {latestDamage.confidenceScore !== null && latestDamage.confidenceScore !== undefined
                            ? `${Math.round(latestDamage.confidenceScore * 100)}%`
                            : 'N/A'}
                        </div>
                      </div>
                    </div>

                    <div className="bg-bg-surface border border-border-dark rounded-md p-3.5">
                      <div className="text-[11px] font-semibold text-text-muted uppercase tracking-wider mb-1">
                        AI Summary
                      </div>
                      <p className="text-[13px] text-text-sec leading-relaxed line-clamp-3">
                        {latestDamage.summary}
                      </p>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-border-dark flex items-center justify-between gap-3">
                    <Link
                      to="/history?type=damage"
                      className="text-[12px] font-medium text-text-muted hover:text-text-main transition-colors"
                    >
                      All Damage Archives
                    </Link>
                    <Link
                      to={`/history/damage/${encodeURIComponent(latestDamage.analysisId || latestDamage._id)}`}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-bg-surface hover:bg-brand-soft border border-border-dark hover:border-brand/30 text-[13px] font-semibold text-brand transition-colors"
                    >
                      <FileText className="w-4 h-4" /> View Full Report <ArrowRight className="w-4 h-4" />
                    </Link>
                  </div>
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
};

export default Dashboard;
