/**
 * Shared frontend presentation helpers enforcing UI honesty across Thermal and Damage modules.
 */

export const VISIBILITY_DEFINITIONS = {
  clear: {
    label: 'Clearly visible',
    summary:
      'A whole or mostly whole person, large enough to see the body shape, detector score >= CLEAR_THRESHOLD (chosen on a validation set, not guessed), and not heavily overlapped.'
  },
  unclear: {
    label: 'Unclear / partly visible',
    summary:
      'Detector score between UNCLEAR_THRESHOLD and CLEAR_THRESHOLD, or small, cut off, blurred, or overlapping with another person. A human should check these.'
  },
  ignored: {
    label: 'Below UNCLEAR_THRESHOLD',
    summary: 'Detections scoring below UNCLEAR_THRESHOLD are not counted.'
  }
};

export function normalizeVisibilityTier(tier) {
  const val = String(tier || '').trim().toLowerCase();
  if (val === 'confirmed') return 'clear';
  if (val === 'possible') return 'unclear';
  if (val === 'clear' || val === 'unclear' || val === 'manual') return val;
  return 'unclear';
}

export function getEffectiveThermalSummary(record) {
  if (!record) {
    return {
      clear: 0,
      unclear: 0,
      confirmed: 0,
      possible: 0,
      estimatedMin: 0,
      estimatedMax: 0,
      runsTotalMin: 0,
      runsTotalMax: 0,
      uncertainty: 'MEDIUM',
      uncertaintyReasons: [],
      detector: 'unknown',
      detectorMode: 'llm_vision_median_fallback',
      isEstimatedByLlm: true,
      isBaseline: false,
      isMocked: false,
      humanReviewed: false,
      activeBoxes: [],
      aiSummary: null
    };
  }

  const aiSummary = record.peopleSummary || {
    clear: 0,
    unclear: record.peopleDetected ?? 0,
    confirmed: 0,
    possible: record.peopleDetected ?? 0,
    estimated_min: 0,
    estimated_max: record.peopleDetected ?? 0,
    boxes: [],
    uncertainty: 'HIGH',
    uncertaintyReasons: [],
    detector: record.metadata?.model || 'llm-median-fallback'
  };

  const aiClear = aiSummary.clear ?? aiSummary.confirmed ?? 0;
  const aiUnclear = aiSummary.unclear ?? aiSummary.possible ?? 0;

  const humanReviewed = Boolean(record.humanReview?.reviewed);
  const clear = humanReviewed
    ? (record.humanReview.clear ?? record.humanReview.confirmed ?? 0)
    : aiClear;
  const unclear = humanReviewed
    ? (record.humanReview.unclear ?? record.humanReview.possible ?? 0)
    : aiUnclear;
  const estimatedMin = humanReviewed
    ? (record.humanReview.estimated_min ?? clear)
    : (aiSummary.estimated_min ?? clear);
  const estimatedMax = humanReviewed
    ? (record.humanReview.estimated_max ?? clear + unclear)
    : (aiSummary.estimated_max ?? clear + unclear);

  const rawBoxes = humanReviewed
    ? record.humanReview.boxes || []
    : aiSummary.boxes || [];

  const activeBoxes = rawBoxes.map((box) => ({
    ...box,
    tier: normalizeVisibilityTier(box.tier || box.visibility)
  }));

  return {
    clear,
    unclear,
    confirmed: clear,
    possible: unclear,
    estimatedMin,
    estimatedMax,
    runsTotalMin: aiSummary.runsTotalMin ?? estimatedMin,
    runsTotalMax: aiSummary.runsTotalMax ?? estimatedMax,
    uncertainty: aiSummary.uncertainty || 'MEDIUM',
    uncertaintyReasons: Array.isArray(aiSummary.uncertaintyReasons) ? aiSummary.uncertaintyReasons : [],
    detector: aiSummary.detector || 'llm-median-fallback',
    detectorMode: record.detectorMode || 'llm_vision_median_fallback',
    isEstimatedByLlm: record.isEstimatedByLlm !== undefined ? Boolean(record.isEstimatedByLlm) : true,
    isBaseline: Boolean(record.isBaseline),
    isMocked: Boolean(record.isMocked),
    humanReviewed,
    activeBoxes,
    aiSummary: {
      ...aiSummary,
      clear: aiClear,
      unclear: aiUnclear,
      estimated_min: aiSummary.estimated_min ?? aiClear,
      estimated_max: aiSummary.estimated_max ?? aiClear + aiUnclear
    }
  };
}

export function formatPeopleHeadline(summary) {
  if (!summary) {
    return 'Clearly visible: 0   |   Unclear / partly visible: 0   |   Estimated total: 0 to 0';
  }
  const clear = summary.clear ?? summary.confirmed ?? 0;
  const unclear = summary.unclear ?? summary.possible ?? 0;
  const minVal = summary.estimatedMin ?? clear;
  const maxVal = summary.estimatedMax ?? clear + unclear;
  return `Clearly visible: ${clear}   |   Unclear / partly visible: ${unclear}   |   Estimated total: ${minVal} to ${maxVal}`;
}

export function getTemperatureDisplay(record) {
  if (record?.radiometric && record?.temperatureSummary?.available) {
    return {
      measurable: true,
      text: `${record.temperatureSummary.min}°C – ${record.temperatureSummary.max}°C`
    };
  }
  return {
    measurable: false,
    text: 'Not measurable from this image'
  };
}

export function getUncertaintyWarning(uncertainty, unclearCount = 0) {
  const level = String(uncertainty || '').toUpperCase();
  if (unclearCount > 0 || level === 'HIGH' || level === 'MEDIUM') {
    return 'Unclear detections need manual verification before dispatching rescue';
  }
  return null;
}

export function getDetectorSourceLabel(record) {
  const detector = record?.peopleSummary?.detector || 'llm-median-fallback';
  if (record?.detectorMode === 'trained_detector') {
    const tag = record?.isBaseline ? 'COCO baseline' : 'thermal fine-tuned';
    return `Detector: ${detector} (${tag})`;
  }
  return `Estimated by AI vision model, may vary (${detector})`;
}

export function formatBoxConfidence(box, record) {
  if (box?.tier === 'manual') {
    return 'Human verified';
  }
  if (record?.detectorMode === 'trained_detector' && typeof box?.score === 'number') {
    return `${Math.round(box.score * 100)}%`;
  }
  return 'AI estimate';
}
