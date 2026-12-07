import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Search,
  Calendar,
  ArrowUpDown,
  ArrowRight,
  RotateCcw,
  Activity,
  Building,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';
import { getHistoryRecords } from '../services/historyApi';
import { extractApiErrorMessage } from '../services/apiClient';

import PageHeader from '../components/ui/PageHeader';
import StatusBadge from '../components/ui/StatusBadge';
import SafeImage from '../components/shared/SafeImage';
import { EmptyState, ErrorState } from '../components/ui/StateComponents';
import {
  formatPeopleHeadline,
  getEffectiveThermalSummary,
  getTemperatureDisplay
} from '../utils/thermalDisplay';

const formatDateOnly = (dateString) => {
  if (!dateString) return 'Unavailable';
  const dt = new Date(dateString);
  if (Number.isNaN(dt.getTime())) return 'Unavailable';
  return dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

const formatTimeOnly = (dateString) => {
  if (!dateString) return '';
  const dt = new Date(dateString);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
};

const HistorySkeletonGrid = () => (
  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5" aria-busy="true" aria-label="Loading analysis history">
    {Array.from({ length: 6 }).map((_, idx) => (
      <div
        key={idx}
        className="bg-bg-charcoal border border-border-dark rounded-lg overflow-hidden animate-pulse"
      >
        <div className="h-44 bg-bg-surface" />
        <div className="p-4 space-y-3">
          <div className="flex justify-between">
            <div className="h-4 w-28 bg-bg-surface rounded" />
            <div className="h-4 w-16 bg-bg-surface rounded" />
          </div>
          <div className="h-5 w-3/4 bg-bg-surface rounded" />
          <div className="h-4 w-1/2 bg-bg-surface rounded" />
          <div className="h-9 w-full bg-bg-surface rounded mt-2" />
        </div>
      </div>
    ))}
  </div>
);

const History = () => {
  const [searchParams, setSearchParams] = useSearchParams();

  const activeFilter = searchParams.get('type') || 'all';
  const sortOrder = searchParams.get('sort') || 'newest';
  const startDate = searchParams.get('startDate') || '';
  const endDate = searchParams.get('endDate') || '';
  const currentPage = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
  const urlSearch = searchParams.get('search') || '';

  const [searchDraft, setSearchDraft] = useState({ url: urlSearch, value: urlSearch });
  const searchInput = searchDraft.url === urlSearch ? searchDraft.value : urlSearch;
  const [refreshTick, setRefreshTick] = useState(0);

  const requestKey = `${activeFilter}|${urlSearch}|${startDate}|${endDate}|${sortOrder}|${currentPage}|${refreshTick}`;
  const [historyState, setHistoryState] = useState({
    key: null,
    records: [],
    counts: { all: 0, thermal: 0, damage: 0 },
    pagination: { total: 0, page: 1, totalPages: 1 },
    error: null
  });

  // Debounce search text into URL query parameters
  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchInput === urlSearch) return;
      const next = new URLSearchParams(searchParams);
      if (searchInput.trim()) {
        next.set('search', searchInput.trim());
      } else {
        next.delete('search');
      }
      next.set('page', '1');
      setSearchParams(next, { replace: true });
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput, urlSearch, searchParams, setSearchParams]);

  const updateParam = (key, value) => {
    const next = new URLSearchParams(searchParams);
    if (value) {
      next.set(key, value);
    } else {
      next.delete(key);
    }
    if (key !== 'page') {
      next.set('page', '1');
    }
    setSearchParams(next, { replace: true });
  };

  const clearAllFilters = () => {
    setSearchDraft({ url: '', value: '' });
    setSearchParams({}, { replace: true });
  };

  const handleRetry = () => {
    setRefreshTick((c) => c + 1);
  };

  useEffect(() => {
    const controller = new AbortController();

    getHistoryRecords(
      {
        type: activeFilter,
        search: urlSearch || undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        sort: sortOrder,
        page: currentPage,
        limit: 9
      },
      controller.signal
    )
      .then(({ data }) => {
        if (!controller.signal.aborted) {
          setHistoryState({
            key: requestKey,
            records: Array.isArray(data?.records) ? data.records : [],
            counts: data?.counts || { all: 0, thermal: 0, damage: 0 },
            pagination: {
              total: data?.total ?? 0,
              page: data?.page ?? 1,
              totalPages: data?.totalPages ?? 1
            },
            error: null
          });
        }
      })
      .catch((err) => {
        const msg = extractApiErrorMessage(err, 'Failed to load analysis history records.');
        if (msg && !controller.signal.aborted) {
          setHistoryState((prev) => ({
            ...prev,
            key: requestKey,
            error: msg
          }));
        }
      });

    return () => {
      controller.abort();
    };
  }, [activeFilter, urlSearch, startDate, endDate, sortOrder, currentPage, requestKey]);

  const loading = historyState.key !== requestKey;
  const records = historyState.records;
  const counts = historyState.counts;
  const pagination = historyState.pagination;
  const error = historyState.key === requestKey ? historyState.error : null;

  const hasActiveFilters = Boolean(activeFilter !== 'all' || urlSearch || startDate || endDate || sortOrder !== 'newest');
  const currentQueryString = searchParams.toString() ? `?${searchParams.toString()}` : '';

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <PageHeader
        title="Analysis History"
        description="Review and access your previous disaster intelligence reports."
      />

      {/* Filter Toolbar */}
      <div className="bg-bg-charcoal border border-border-dark rounded-lg p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          {/* Type Tabs */}
          <div className="flex bg-bg-surface border border-border-dark rounded-md p-1 overflow-x-auto max-w-full">
            <FilterButton active={activeFilter === 'all'} onClick={() => updateParam('type', 'all')}>
              All Records ({counts.all})
            </FilterButton>
            <FilterButton active={activeFilter === 'thermal'} onClick={() => updateParam('type', 'thermal')}>
              Thermal Analysis ({counts.thermal})
            </FilterButton>
            <FilterButton active={activeFilter === 'damage'} onClick={() => updateParam('type', 'damage')}>
              Building Damage ({counts.damage})
            </FilterButton>
          </div>

          {/* Search & Sort */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <div className="relative flex-1 sm:w-64">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
              <input
                type="text"
                placeholder="Search by ID, date, or summary..."
                value={searchInput}
                onChange={(e) => setSearchDraft({ url: urlSearch, value: e.target.value })}
                aria-label="Search analysis history by ID or date"
                className="w-full bg-bg-deep border border-border-dark rounded-md py-2 pl-9 pr-3 text-[13px] text-text-main placeholder:text-text-muted focus:outline-none focus:border-brand transition-colors"
              />
            </div>

            <div className="relative flex items-center">
              <ArrowUpDown className="w-3.5 h-3.5 text-text-muted absolute left-3 pointer-events-none" />
              <select
                value={sortOrder}
                onChange={(e) => updateParam('sort', e.target.value)}
                aria-label="Sort history records"
                className="w-full sm:w-auto bg-bg-deep border border-border-dark rounded-md py-2 pl-8 pr-8 text-[13px] text-text-main focus:outline-none focus:border-brand cursor-pointer"
              >
                <option value="newest">Newest First</option>
                <option value="oldest">Oldest First</option>
              </select>
            </div>
          </div>
        </div>

        {/* Date Range Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-border-dark">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 text-[12px] text-text-sec">
              <Calendar className="w-3.5 h-3.5 text-brand" />
              <span className="font-medium">Date Range:</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                value={startDate}
                max={endDate || undefined}
                onChange={(e) => updateParam('startDate', e.target.value)}
                aria-label="Start date"
                className="bg-bg-deep border border-border-dark rounded px-2.5 py-1.5 text-[12px] text-text-main focus:outline-none focus:border-brand"
              />
              <span className="text-[12px] text-text-muted">to</span>
              <input
                type="date"
                value={endDate}
                min={startDate || undefined}
                onChange={(e) => updateParam('endDate', e.target.value)}
                aria-label="End date"
                className="bg-bg-deep border border-border-dark rounded px-2.5 py-1.5 text-[12px] text-text-main focus:outline-none focus:border-brand"
              />
            </div>
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearAllFilters}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-[12px] font-medium text-brand hover:bg-brand-soft transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset Filters
            </button>
          )}
        </div>
      </div>

      {/* Main Content States */}
      {loading ? (
        <HistorySkeletonGrid />
      ) : error ? (
        <ErrorState message={error} onRetry={handleRetry} />
      ) : records.length === 0 ? (
        <div className="bg-bg-charcoal border border-border-dark rounded-lg">
          <EmptyState
            title="No analysis records found."
            description={
              hasActiveFilters
                ? 'No saved records match your current search or filter criteria.'
                : 'Completed thermal and building damage analyses will appear here once saved.'
            }
            action={
              hasActiveFilters ? (
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="px-4 py-2 bg-brand hover:bg-brand-hover text-white text-[13px] font-medium rounded-md transition-colors"
                >
                  Clear All Filters
                </button>
              ) : null
            }
          />
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
            {records.map((item) => {
              const isThermal = item.analysisType === 'thermal' || item._type === 'thermal';
              const recordId = item.analysisId || item._id;
              const detailPath = `/history/${isThermal ? 'thermal' : 'damage'}/${encodeURIComponent(recordId)}`;
              const thumbnailPath = isThermal ? item.imagePath : item.afterImagePath || item.beforeImagePath;
              const thermalSummary = isThermal ? getEffectiveThermalSummary(item) : null;
              const tempDisplay = isThermal ? getTemperatureDisplay(item) : null;

              return (
                <article
                  key={`${item._id}-${recordId}`}
                  className="bg-bg-charcoal border border-border-dark rounded-lg overflow-hidden shadow-xs hover:border-brand/40 transition-colors flex flex-col"
                >
                  {/* Card Thumbnail */}
                  <div className="relative h-44 bg-bg-deep border-b border-border-dark">
                    <SafeImage
                      src={thumbnailPath}
                      alt={`${isThermal ? 'Thermal' : 'Building damage'} record ${recordId}`}
                      containerClassName="w-full h-full border-0"
                      className="w-full h-full object-cover"
                      fallbackText="Preview unavailable on server"
                    />
                    <div className="absolute top-3 left-3 flex items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold border backdrop-blur-sm ${
                          isThermal
                            ? 'bg-brand-soft/95 text-brand border-brand/30'
                            : 'bg-bg-charcoal/95 text-text-main border-border-dark'
                        }`}
                      >
                        {isThermal ? <Activity className="w-3 h-3" /> : <Building className="w-3 h-3 text-brand" />}
                        {isThermal ? 'Thermal' : 'Building Damage'}
                      </span>
                    </div>
                    <div className="absolute top-3 right-3">
                      <StatusBadge status={isThermal ? item.riskLevel : item.severityLevel} />
                    </div>
                  </div>

                  {/* Card Body */}
                  <div className="p-4 flex-1 flex flex-col justify-between space-y-4">
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[10px] font-semibold text-text-muted uppercase tracking-wider">
                            {isThermal ? 'Thermal Analysis ID' : 'Building Analysis ID'}
                          </div>
                          <div className="text-[13px] font-semibold text-text-main truncate font-mono mt-0.5">
                            {recordId}
                          </div>
                        </div>
                        <StatusBadge status={item.status || 'COMPLETED'} />
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-[12px] bg-bg-surface rounded-md p-2.5 border border-border-dark">
                        <div>
                          <div className="text-[10px] text-text-muted uppercase tracking-wider">Date</div>
                          <div className="font-medium text-text-main">{formatDateOnly(item.createdAt)}</div>
                        </div>
                        <div>
                          <div className="text-[10px] text-text-muted uppercase tracking-wider">Time</div>
                          <div className="font-medium text-text-main tabular-nums">{formatTimeOnly(item.createdAt)}</div>
                        </div>
                      </div>

                      {isThermal ? (
                        <div className="space-y-1.5">
                          <div className="text-[13px] font-semibold text-text-main tabular-nums">
                            {formatPeopleHeadline(thermalSummary)}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-text-muted">
                            <span>Temp: {tempDisplay.text}</span>
                            {thermalSummary.humanReviewed && (
                              <span className="px-1.5 py-0.5 rounded bg-[#ECFDF5] text-[#047857] border border-[#A7F3D0] text-[10px] font-semibold">
                                Edited by human
                              </span>
                            )}
                            {thermalSummary.uncertainty && (
                              <StatusBadge status={`Uncertainty: ${thermalSummary.uncertainty}`} />
                            )}
                          </div>
                          <p className="text-[12px] text-text-sec line-clamp-2 leading-relaxed">
                            {item.aiExplanation || 'Thermal pattern detection report stored.'}
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          <div className="text-[13px] font-semibold text-text-main">
                            {item.damageClassification}
                          </div>
                          <div className="text-[12px] text-text-sec tabular-nums">
                            {item.damagedBuildings} / {item.totalBuildings} damaged ({Math.round(item.overallDamageRate)}% AI estimate)
                          </div>
                        </div>
                      )}
                    </div>

                    <Link
                      to={detailPath}
                      state={{ backSearch: currentQueryString }}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-md bg-bg-surface hover:bg-brand hover:text-white border border-border-dark hover:border-brand text-[13px] font-semibold text-text-main transition-colors"
                    >
                      View Details <ArrowRight className="w-4 h-4" />
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Pagination Bar */}
          <div className="bg-bg-charcoal border border-border-dark rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-[12px]">
            <span className="text-text-muted">
              Showing page <strong className="text-text-main">{pagination.page}</strong> of{' '}
              <strong className="text-text-main">{pagination.totalPages}</strong> ({pagination.total} total records)
            </span>

            {pagination.totalPages > 1 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={pagination.page <= 1}
                  onClick={() => updateParam('page', String(pagination.page - 1))}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-border-dark bg-bg-surface hover:bg-border-dark/40 text-text-main disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" /> Previous
                </button>
                <button
                  type="button"
                  disabled={pagination.page >= pagination.totalPages}
                  onClick={() => updateParam('page', String(pagination.page + 1))}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-border-dark bg-bg-surface hover:bg-border-dark/40 text-text-main disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  Next <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

const FilterButton = ({ active, onClick, children }) => (
  <button
    type="button"
    onClick={onClick}
    className={`px-3.5 py-1.5 rounded text-[13px] font-medium whitespace-nowrap transition-colors ${
      active ? 'bg-brand text-white font-semibold' : 'text-text-sec hover:text-text-main'
    }`}
  >
    {children}
  </button>
);

export default History;
