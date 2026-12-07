import React from 'react';
import { Eye } from 'lucide-react';
import StatusBadge from '../ui/StatusBadge';
import { formatPeopleHeadline, getEffectiveThermalSummary } from '../../utils/thermalDisplay';

const RecentAnalysisTable = ({ data, onRowClick }) => {
  const formatDate = (dateString) => {
    const options = { day: '2-digit', month: 'short', year: 'numeric' };
    return new Date(dateString).toLocaleDateString('en-GB', options);
  };

  return (
    <div className="space-y-3">
      {/* Desktop Table */}
      <div className="hidden md:block w-full overflow-x-auto border border-border-dark rounded-lg bg-bg-charcoal">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-border-dark bg-bg-surface">
              <th className="px-5 py-3 text-[11px] font-semibold text-text-sec uppercase tracking-wider">Type</th>
              <th className="px-5 py-3 text-[11px] font-semibold text-text-sec uppercase tracking-wider">Date</th>
              <th className="px-5 py-3 text-[11px] font-semibold text-text-sec uppercase tracking-wider">Result</th>
              <th className="px-5 py-3 text-[11px] font-semibold text-text-sec uppercase tracking-wider">Status</th>
              <th className="px-5 py-3 text-[11px] font-semibold text-text-sec uppercase tracking-wider text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-dark">
            {data.map((item) => {
              const isThermal = item._type === 'thermal' || item.peopleDetected !== undefined;
              const typeLabel = isThermal ? 'Thermal' : 'Building Damage';
              const resultText = isThermal
                ? formatPeopleHeadline(getEffectiveThermalSummary(item))
                : `${item.damagedBuildings} / ${item.totalBuildings} damaged`;

              return (
                <tr
                  key={item._id}
                  className="hover:bg-brand/5 transition-colors group cursor-pointer"
                  onClick={() => {
                    if (onRowClick) onRowClick(item, isThermal ? 'thermal' : 'damage');
                  }}
                >
                  <td className="px-5 py-3">
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium border ${
                        isThermal
                          ? 'bg-brand-soft text-brand border-brand/25'
                          : 'bg-bg-surface text-text-main border-border-dark'
                      }`}
                    >
                      {typeLabel}
                    </span>
                  </td>
                  <td className="px-5 py-3 text-[13px] text-text-sec whitespace-nowrap">
                    {formatDate(item.createdAt)}
                  </td>
                  <td className="px-5 py-3 text-[13px] text-text-main font-medium">{resultText}</td>
                  <td className="px-5 py-3">
                    <StatusBadge status="COMPLETED" />
                  </td>
                  <td className="px-5 py-3 text-right">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (onRowClick) onRowClick(item, isThermal ? 'thermal' : 'damage');
                      }}
                      className="text-text-muted group-hover:text-brand transition-colors inline-flex items-center gap-1.5 ml-auto text-[13px] font-medium"
                    >
                      <Eye className="w-4 h-4" /> View
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mobile Cards */}
      <div className="md:hidden space-y-3">
        {data.map((item) => {
          const isThermal = item._type === 'thermal' || item.peopleDetected !== undefined;
          const typeLabel = isThermal ? 'Thermal' : 'Building Damage';
          const resultText = isThermal
            ? formatPeopleHeadline(getEffectiveThermalSummary(item))
            : `${item.damagedBuildings} / ${item.totalBuildings} damaged`;

          return (
            <div
              key={item._id}
              onClick={() => {
                if (onRowClick) onRowClick(item, isThermal ? 'thermal' : 'damage');
              }}
              className="bg-bg-charcoal border border-border-dark rounded-lg p-4 space-y-3 active:border-brand transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium border ${
                    isThermal
                      ? 'bg-brand-soft text-brand border-brand/25'
                      : 'bg-bg-surface text-text-main border-border-dark'
                  }`}
                >
                  {typeLabel}
                </span>
                <span className="text-[12px] text-text-muted">{formatDate(item.createdAt)}</span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <div className="text-[14px] font-medium text-text-main">{resultText}</div>
                <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-brand shrink-0">
                  <Eye className="w-3.5 h-3.5" /> View
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default RecentAnalysisTable;
