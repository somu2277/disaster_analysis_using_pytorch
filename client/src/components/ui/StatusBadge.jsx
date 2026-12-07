import React from 'react';

const StatusBadge = ({ status }) => {
  const getColorClasses = () => {
    const normalized = status?.toUpperCase() || '';
    if (normalized === 'UNCERTAINTY: HIGH') {
      return 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA] dark:bg-[#450A0A]/40 dark:text-[#F87171] dark:border-[#7F1D1D]/60';
    }
    if (normalized === 'UNCERTAINTY: MEDIUM') {
      return 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A] dark:bg-[#451A03]/40 dark:text-[#FBBF24] dark:border-[#78350F]/60';
    }
    if (normalized === 'UNCERTAINTY: LOW') {
      return 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0] dark:bg-[#064E3B]/40 dark:text-[#34D399] dark:border-[#065F46]/60';
    }

    switch (normalized) {
      case 'NO DAMAGE':
      case 'NO VISIBLE DAMAGE':
      case 'NORMAL':
        return 'bg-bg-surface text-text-sec border-border-dark';
      case 'COMPLETED':
      case 'MANUAL':
        return 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0] dark:bg-[#064E3B]/40 dark:text-[#34D399] dark:border-[#065F46]/60';
      case 'LOW':
      case 'MINOR STRUCTURAL DAMAGE':
      case 'POSSIBLE':
      case 'UNCLEAR':
        return 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A] dark:bg-[#451A03]/40 dark:text-[#FBBF24] dark:border-[#78350F]/60';
      case 'MEDIUM':
      case 'MODERATE STRUCTURAL DAMAGE':
      case 'ATTENTION':
      case 'ELEVATED':
        return 'bg-brand-soft text-brand-hover border-brand/30 dark:text-brand';
      case 'HIGH':
      case 'CRITICAL':
      case 'SEVERE STRUCTURAL DAMAGE':
      case 'CONFIRMED':
      case 'CLEAR':
      case 'FAILED':
        return 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA] dark:bg-[#450A0A]/40 dark:text-[#F87171] dark:border-[#7F1D1D]/60';
      case 'UNCERTAIN':
      case 'UNCERTAIN ASSESSMENT':
      case 'UNKNOWN':
      default:
        return 'bg-bg-deep text-text-muted border-border-dark';
    }
  };

  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold border uppercase tracking-wider whitespace-nowrap ${getColorClasses()}`}>
      {status}
    </span>
  );
};

export default StatusBadge;
