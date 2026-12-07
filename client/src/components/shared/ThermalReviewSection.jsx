import React, { useState } from 'react';
import { ArrowLeftRight, Edit3, RotateCcw, Save, Trash2, Loader2 } from 'lucide-react';
import InteractiveImageViewer from './InteractiveImageViewer';
import VisibilityTooltip from './VisibilityTooltip';
import StatusBadge from '../ui/StatusBadge';
import { saveThermalReview } from '../../services/thermalApi';
import {
  formatBoxConfidence,
  getTemperatureDisplay,
  normalizeVisibilityTier
} from '../../utils/thermalDisplay';
import { extractApiErrorMessage } from '../../services/apiClient';

function formatTierReason(box) {
  if (box?.tier === 'manual') return 'Added during human review';
  const raw = box?.tier_reason || box?.reason || '';
  if (!raw) {
    return box?.tier === 'clear' || box?.tier === 'confirmed'
      ? 'Full body shape above clear threshold'
      : 'Low score, small size, cut off, or overlapping';
  }
  return raw.replace(/_/g, ' ');
}

function normalizeBoxes(list) {
  return (Array.isArray(list) ? list : []).map((box) => ({
    ...box,
    tier: normalizeVisibilityTier(box?.tier || box?.visibility)
  }));
}

/**
 * Annotated thermal image viewer + Human Review Mode editor + visibility-grouped table.
 * Preserves automated AI clear/unclear counts while storing human-verified corrections alongside them.
 */
const ThermalReviewSection = ({ record, imageSrc, onRecordUpdated }) => {
  const initialBoxes = normalizeBoxes(
    record?.humanReview?.reviewed
      ? record.humanReview.boxes
      : record?.peopleSummary?.boxes
  );
  const initialNotes = record?.humanReview?.notes || '';
  const recordKey = [
    record?.analysisId || record?._id || '',
    record?.updatedAt || '',
    record?.humanReview?.reviewed ? '1' : '0',
    record?.humanReview?.reviewedAt || '',
    initialNotes,
    initialBoxes.length
  ].join('|');

  const [editor, setEditor] = useState(() => ({
    key: recordKey,
    reviewMode: false,
    draftBoxes: initialBoxes,
    notes: initialNotes,
    saveError: null
  }));
  const [saving, setSaving] = useState(false);

  if (!record) return null;

  const isCurrentRecord = editor.key === recordKey;
  const reviewMode = isCurrentRecord ? editor.reviewMode : false;
  const draftBoxes = isCurrentRecord ? editor.draftBoxes : initialBoxes;
  const notes = isCurrentRecord ? editor.notes : initialNotes;
  const saveError = isCurrentRecord ? editor.saveError : null;

  const isTrainedDetector = record.detectorMode === 'trained_detector';
  const tempDisplay = getTemperatureDisplay(record);
  const activeBoxes = reviewMode ? draftBoxes : initialBoxes;

  const indexedBoxes = activeBoxes.map((box, origIdx) => {
    const tier = normalizeVisibilityTier(box.tier || box.visibility);
    return {
      box: { ...box, tier },
      origIdx,
      number: origIdx + 1,
      tier
    };
  });

  const clearEntries = indexedBoxes.filter((item) => item.tier === 'clear' || item.tier === 'manual');
  const unclearEntries = indexedBoxes.filter((item) => item.tier === 'unclear');

  const clearCount = clearEntries.length;
  const unclearCount = unclearEntries.length;

  const handleAddBox = (newBox) => {
    setEditor((prev) => {
      const baseBoxes = prev.key === recordKey ? prev.draftBoxes : initialBoxes;
      const baseNotes = prev.key === recordKey ? prev.notes : initialNotes;
      return {
        key: recordKey,
        reviewMode: true,
        draftBoxes: [...baseBoxes, newBox],
        notes: baseNotes,
        saveError: prev.key === recordKey ? prev.saveError : null
      };
    });
  };

  const handleSetBoxTier = (index, targetTier) => {
    setEditor((prev) => {
      const baseBoxes = prev.key === recordKey ? prev.draftBoxes : initialBoxes;
      const baseNotes = prev.key === recordKey ? prev.notes : initialNotes;
      return {
        key: recordKey,
        reviewMode: true,
        draftBoxes: baseBoxes.map((box, i) => (i === index ? { ...box, tier: targetTier } : box)),
        notes: baseNotes,
        saveError: prev.key === recordKey ? prev.saveError : null
      };
    });
  };

  const handleDeleteBox = (index) => {
    setEditor((prev) => {
      const baseBoxes = prev.key === recordKey ? prev.draftBoxes : initialBoxes;
      const baseNotes = prev.key === recordKey ? prev.notes : initialNotes;
      return {
        key: recordKey,
        reviewMode: true,
        draftBoxes: baseBoxes.filter((_, i) => i !== index),
        notes: baseNotes,
        saveError: prev.key === recordKey ? prev.saveError : null
      };
    });
  };

  const handleResetToAi = () => {
    setEditor((prev) => ({
      key: recordKey,
      reviewMode: true,
      draftBoxes: normalizeBoxes(record?.peopleSummary?.boxes),
      notes: prev.key === recordKey ? prev.notes : initialNotes,
      saveError: null
    }));
  };

  const handleSaveReview = async () => {
    const targetId = record.analysisId || record._id;
    if (!targetId) return;
    setSaving(true);
    setEditor((prev) => ({
      key: recordKey,
      reviewMode: prev.key === recordKey ? prev.reviewMode : true,
      draftBoxes: prev.key === recordKey ? prev.draftBoxes : initialBoxes,
      notes: prev.key === recordKey ? prev.notes : initialNotes,
      saveError: null
    }));

    try {
      const { data } = await saveThermalReview(targetId, { boxes: draftBoxes, notes });
      const updated = data?.record || data;
      if (updated && onRecordUpdated) {
        onRecordUpdated(updated);
      }
      setEditor((prev) => ({
        ...prev,
        reviewMode: false,
        saveError: null
      }));
    } catch (err) {
      const errMsg = extractApiErrorMessage(err, 'Failed to save human review.');
      setEditor((prev) => ({
        ...prev,
        saveError: errMsg
      }));
    } finally {
      setSaving(false);
    }
  };

  const hasBoxes = activeBoxes.length > 0;
  const fallbackRows = Array.isArray(record.people) ? record.people : [];
  const indexedFallback = fallbackRows.map((person, idx) => ({
    person,
    number: person.id || idx + 1,
    visibility: normalizeVisibilityTier(person.visibility || person.tier)
  }));
  const clearFallback = indexedFallback.filter((item) => item.visibility === 'clear' || item.visibility === 'manual');
  const unclearFallback = indexedFallback.filter((item) => item.visibility === 'unclear');

  const aiClearOrig = record.peopleSummary?.clear ?? record.peopleSummary?.confirmed ?? 0;
  const aiUnclearOrig = record.peopleSummary?.unclear ?? record.peopleSummary?.possible ?? 0;
  const aiMinOrig = record.peopleSummary?.estimated_min ?? aiClearOrig;
  const aiMaxOrig = record.peopleSummary?.estimated_max ?? aiClearOrig + aiUnclearOrig;

  const colSpan = reviewMode ? 6 : 5;

  const renderBoxGroup = (groupTitle, entries, badgeTone) => (
    <>
      <tr className="bg-bg-surface/80 border-y border-border-dark">
        <td colSpan={colSpan} className="px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-text-main">
          <span className={`inline-block w-2 h-2 rounded-full mr-2 ${badgeTone}`} />
          {groupTitle} ({entries.length})
        </td>
      </tr>
      {entries.length === 0 ? (
        <tr>
          <td colSpan={colSpan} className="px-4 py-3 text-[12px] text-text-muted italic">
            No detections in this visibility group.
          </td>
        </tr>
      ) : (
        entries.map(({ box, origIdx, number, tier }) => (
          <tr key={origIdx} className="hover:bg-bg-surface/40">
            <td className="px-4 py-2.5 font-mono font-semibold text-text-main">#{number}</td>
            <td className="px-4 py-2.5">
              <StatusBadge status={tier === 'clear' ? 'Clear' : tier === 'unclear' ? 'Unclear' : 'Manual'} />
            </td>
            <td className="px-4 py-2.5 text-text-main tabular-nums">
              {formatBoxConfidence(box, record)}
            </td>
            <td className="px-4 py-2.5 text-text-sec">{formatTierReason(box)}</td>
            <td className="px-4 py-2.5 text-text-muted">{tempDisplay.text}</td>
            {reviewMode && (
              <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-2">
                {tier === 'unclear' ? (
                  <button
                    type="button"
                    onClick={() => handleSetBoxTier(origIdx, 'clear')}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#ECFDF5] text-[#047857] border border-[#A7F3D0] text-[11px] font-medium hover:opacity-90"
                  >
                    <ArrowLeftRight className="w-3 h-3" /> Move to Clear
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleSetBoxTier(origIdx, 'unclear')}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#FFFBEB] text-[#B45309] border border-[#FDE68A] text-[11px] font-medium hover:opacity-90"
                  >
                    <ArrowLeftRight className="w-3 h-3" /> Move to Unclear
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleDeleteBox(origIdx)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA] text-[11px] font-medium hover:opacity-90"
                >
                  <Trash2 className="w-3 h-3" /> Delete
                </button>
              </td>
            )}
          </tr>
        ))
      )}
    </>
  );

  const renderFallbackGroup = (groupTitle, entries, badgeTone) => (
    <>
      <tr className="bg-bg-surface/80 border-y border-border-dark">
        <td colSpan={5} className="px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-text-main">
          <span className={`inline-block w-2 h-2 rounded-full mr-2 ${badgeTone}`} />
          {groupTitle} ({entries.length})
        </td>
      </tr>
      {entries.length === 0 ? (
        <tr>
          <td colSpan={5} className="px-4 py-3 text-[12px] text-text-muted italic">
            No entries in this visibility group.
          </td>
        </tr>
      ) : (
        entries.map(({ person, number }) => (
          <tr key={`${groupTitle}-${number}`}>
            <td className="px-4 py-2.5 font-mono text-text-main">#{number}</td>
            <td className="px-4 py-2.5 text-text-sec capitalize">{person.bodyRegion || 'silhouette'}</td>
            <td className="px-4 py-2.5 text-text-sec">{person.reason || person.explanation || 'AI vision estimate'}</td>
            <td className="px-4 py-2.5 text-text-muted">AI estimate</td>
            <td className="px-4 py-2.5 text-text-muted">{tempDisplay.text}</td>
          </tr>
        ))
      )}
    </>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-[12px] font-semibold text-text-main uppercase tracking-wider inline-flex items-center gap-1.5">
            Annotated Detection Viewer &amp; Human Review
            <VisibilityTooltip />
          </h3>
          {record.humanReview?.reviewed && (
            <p className="text-[11px] text-text-muted mt-1 tabular-nums">
              Original: Clearly visible: {aiClearOrig} | Unclear / partly visible: {aiUnclearOrig} (est. {aiMinOrig} to {aiMaxOrig}) → Human edited: Clearly visible:{' '}
              {record.humanReview.clear ?? record.humanReview.confirmed ?? 0} | Unclear / partly visible:{' '}
              {record.humanReview.unclear ?? record.humanReview.possible ?? 0} (est. {record.humanReview.estimated_min} to {record.humanReview.estimated_max})
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          {!reviewMode ? (
            <button
              type="button"
              onClick={() =>
                setEditor({
                  key: recordKey,
                  reviewMode: true,
                  draftBoxes: initialBoxes,
                  notes: initialNotes,
                  saveError: null
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-border-dark bg-bg-charcoal hover:bg-bg-surface text-[12px] font-medium text-text-main transition-colors"
            >
              <Edit3 className="w-3.5 h-3.5 text-brand" /> Review Mode
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={handleResetToAi}
                disabled={saving}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-border-dark bg-bg-charcoal hover:bg-bg-surface text-[12px] text-text-sec transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Reset AI Boxes
              </button>
              <button
                type="button"
                onClick={() =>
                  setEditor({
                    key: recordKey,
                    reviewMode: false,
                    draftBoxes: initialBoxes,
                    notes: initialNotes,
                    saveError: null
                  })
                }
                disabled={saving}
                className="px-2.5 py-1.5 rounded-md border border-border-dark bg-bg-charcoal text-[12px] text-text-sec hover:text-text-main"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveReview}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-brand hover:bg-brand-hover text-white text-[12px] font-semibold transition-colors disabled:opacity-60"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                Save Review (Clear: {clearCount} | Unclear: {unclearCount} | Total: {clearCount} to {clearCount + unclearCount})
              </button>
            </>
          )}
        </div>
      </div>

      {saveError && (
        <div className="rounded-md border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] px-3 py-2 text-[12px]">
          {saveError}
        </div>
      )}

      <InteractiveImageViewer
        src={imageSrc}
        alt="Thermal detection annotated view"
        boxes={activeBoxes}
        imageWidth={record.peopleSummary?.imageWidth}
        imageHeight={record.peopleSummary?.imageHeight}
        isTrainedDetector={isTrainedDetector}
        reviewMode={reviewMode}
        onAddBox={handleAddBox}
        showLegend
      />

      {reviewMode && (
        <div className="bg-bg-surface border border-border-dark rounded-md p-3 space-y-2 print:hidden">
          <label className="block text-[11px] font-semibold text-text-sec uppercase tracking-wider">
            Reviewer Notes (optional)
          </label>
          <input
            type="text"
            value={notes}
            onChange={(e) => {
              const nextNotes = e.target.value;
              setEditor((prev) => ({
                key: recordKey,
                reviewMode: true,
                draftBoxes: prev.key === recordKey ? prev.draftBoxes : initialBoxes,
                notes: nextNotes,
                saveError: prev.key === recordKey ? prev.saveError : null
              }));
            }}
            placeholder="e.g., Reclassified 2 overlapping background pedestrians to Unclear"
            className="w-full px-3 py-1.5 rounded bg-bg-charcoal border border-border-dark text-[12px] text-text-main focus:outline-none focus:border-brand"
          />
        </div>
      )}

      {/* Visibility-Grouped Detection Table */}
      <div className="bg-bg-charcoal border border-border-dark rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-border-dark bg-bg-surface flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-text-main uppercase tracking-wider">
            {hasBoxes
              ? `Bounding Box Detections (${activeBoxes.length})`
              : `AI Vision Breakdown (${fallbackRows.length})`}
          </span>
          <span className="text-[11px] text-text-muted">Temperature: {tempDisplay.text}</span>
        </div>

        {hasBoxes ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border-dark bg-bg-surface/50 text-[11px] text-text-sec uppercase tracking-wider">
                  <th className="px-4 py-2.5 font-semibold">Box #</th>
                  <th className="px-4 py-2.5 font-semibold">Visibility</th>
                  <th className="px-4 py-2.5 font-semibold">Score</th>
                  <th className="px-4 py-2.5 font-semibold">Reason</th>
                  <th className="px-4 py-2.5 font-semibold">Temperature</th>
                  {reviewMode && <th className="px-4 py-2.5 font-semibold text-right">Review Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border-dark text-[12px]">
                {renderBoxGroup('Clearly visible', clearEntries, 'bg-[#DC2626]')}
                {renderBoxGroup('Unclear / partly visible', unclearEntries, 'bg-[#D97706]')}
              </tbody>
            </table>
          </div>
        ) : fallbackRows.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border-dark bg-bg-surface/50 text-[11px] text-text-sec uppercase tracking-wider">
                  <th className="px-4 py-2.5 font-semibold">#</th>
                  <th className="px-4 py-2.5 font-semibold">Body Region</th>
                  <th className="px-4 py-2.5 font-semibold">Reason</th>
                  <th className="px-4 py-2.5 font-semibold">Score</th>
                  <th className="px-4 py-2.5 font-semibold">Temperature</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-dark text-[12px]">
                {renderFallbackGroup('Clearly visible', clearFallback, 'bg-[#DC2626]')}
                {renderFallbackGroup('Unclear / partly visible', unclearFallback, 'bg-[#D97706]')}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-5 text-center text-[12px] text-text-muted">
            No boxes recorded. {reviewMode ? 'Click anywhere on the image above to mark missed people.' : 'Enable Review Mode to annotate manually.'}
          </div>
        )}
      </div>
    </div>
  );
};

export default ThermalReviewSection;
