/**
 * Single-source-of-truth business rules for:
 *  - B6: Thermal emergency priority derived from estimated_max & uncertainty (never LOW on HIGH uncertainty)
 *  - B7: Numeric validation verifying LLM descriptions only cite detector-provided numbers
 *  - B5 (Damage): Cohesive normalization & contradiction prevention across building percentage, level, and classification
 */

const { clampNumber, normalizeConfidence, normalizeStringList, toNonEmptyString, toNonNegativeInt } = require('../services/groqFallbackService');

const VALID_DAMAGE_LEVELS = new Set(['NO DAMAGE', 'LOW', 'MEDIUM', 'HIGH', 'UNCERTAIN']);
const VALID_UNCERTAINTIES = new Set(['LOW', 'MEDIUM', 'HIGH']);

/**
 * Compute thermal triage priority using clear as lower bound and clear + unclear as upper bound.
 * Invariant: when upper bound is large or uncertainty === 'HIGH', priority can NEVER be 'LOW'.
 */
function computeThermalPriority({
  clear,
  unclear,
  confirmed = 0,
  possible = 0,
  estimatedMin,
  estimatedMax,
  uncertainty = 'MEDIUM',
  hasDistress = false
} = {}) {
  const resolvedClear = clear !== undefined ? clear : confirmed;
  const resolvedUnclear = unclear !== undefined ? unclear : possible;
  const safeConfirmed = Math.max(0, Number.isFinite(Number(resolvedClear)) ? Math.trunc(Number(resolvedClear)) : 0);
  const safePossible = Math.max(0, Number.isFinite(Number(resolvedUnclear)) ? Math.trunc(Number(resolvedUnclear)) : 0);
  const floorMin = Number.isFinite(Number(estimatedMin)) ? Math.max(safeConfirmed, Math.trunc(Number(estimatedMin))) : safeConfirmed;
  const upperMax = Number.isFinite(Number(estimatedMax))
    ? Math.max(floorMin, Math.trunc(Number(estimatedMax)))
    : Math.max(floorMin, safeConfirmed + safePossible);

  const normUncertainty = VALID_UNCERTAINTIES.has(String(uncertainty || '').toUpperCase())
    ? String(uncertainty).toUpperCase()
    : 'MEDIUM';

  if (upperMax >= 12 || (hasDistress && upperMax >= 6)) {
    return 'CRITICAL';
  }

  if (upperMax >= 5 || (normUncertainty === 'HIGH' && upperMax >= 3) || hasDistress) {
    return 'HIGH';
  }

  if (normUncertainty === 'HIGH' || upperMax >= 2 || (normUncertainty === 'MEDIUM' && upperMax >= 1)) {
    return 'MEDIUM';
  }

  return 'LOW';
}

/**
 * Extract numeric tokens from prose and reject text introducing ungrounded numbers.
 */
function validateDescriptionNumbers(text, detectorData = {}) {
  const cleanText = typeof text === 'string' ? text.trim() : '';
  if (!cleanText) {
    return { valid: false, unexpectedNumbers: ['empty_text'] };
  }

  const allowed = new Set();
  const numericCandidates = [
    detectorData.clear,
    detectorData.unclear,
    detectorData.confirmed,
    detectorData.possible,
    detectorData.estimated_min,
    detectorData.estimated_max,
    detectorData.radiometric ? detectorData.minTemp : null,
    detectorData.radiometric ? detectorData.maxTemp : null
  ];

  for (const val of numericCandidates) {
    if (typeof val === 'number' && Number.isFinite(val)) {
      allowed.add(String(val));
      allowed.add(String(Math.round(val)));
    }
  }

  const matches = cleanText.match(/\b\d+(?:\.\d+)?\b/g) || [];
  const unexpectedNumbers = matches.filter((token) => !allowed.has(token));

  return {
    valid: unexpectedNumbers.length === 0,
    unexpectedNumbers
  };
}

/**
 * Deterministic 2-sentence fallback summary citing strictly grounded detector JSON values.
 */
function buildDeterministicThermalSummary(detectorData = {}) {
  const clear = toNonNegativeInt(detectorData.clear ?? detectorData.confirmed, 0);
  const unclear = toNonNegativeInt(detectorData.unclear ?? detectorData.possible, 0);
  const estMin = toNonNegativeInt(detectorData.estimated_min, clear);
  const estMax = Math.max(estMin, toNonNegativeInt(detectorData.estimated_max, clear + unclear));
  const uncertainty = VALID_UNCERTAINTIES.has(String(detectorData.uncertainty || '').toUpperCase())
    ? String(detectorData.uncertainty).toUpperCase()
    : 'MEDIUM';

  const sourceLabel = detectorData.detectorMode === 'trained_detector'
    ? `Detector (${detectorData.detector || 'YOLOv8'})`
    : 'Estimated by AI vision model, may vary:';

  const countClause = `Clearly visible: ${clear}, Unclear / partly visible: ${unclear} (Estimated total: ${estMin} to ${estMax})`;

  const guidance =
    unclear > 0 || uncertainty === 'HIGH' || uncertainty === 'MEDIUM'
      ? `Uncertainty is ${uncertainty}; unclear detections need manual verification before dispatching rescue.`
      : `Uncertainty is LOW across detected targets; temperature values are not measurable from non-radiometric imagery.`;

  return `${sourceLabel} ${countClause}. ${guidance}`;
}

/**
 * Map a canonical percentage rate [0..100] to per-building damageLevel.
 */
function damageLevelFromRate(rate) {
  if (rate <= 10) return 'NO DAMAGE';
  if (rate <= 30) return 'LOW';
  if (rate <= 60) return 'MEDIUM';
  return 'HIGH';
}

/**
 * Single authoritative mapping from numeric metrics to severityLevel and damageClassification.
 * Prevents contradictory states such as 1% rate paired with SEVERE STRUCTURAL DAMAGE / CRITICAL.
 */
function deriveDamageSeverityAndClassification({
  totalBuildings,
  damagedBuildings,
  overallDamageRate,
  maxBuildingRate = 0,
  allUncertain = false
}) {
  if (totalBuildings === 0 || allUncertain) {
    return {
      severityLevel: 'UNCERTAIN',
      damageClassification: 'UNCERTAIN ASSESSMENT'
    };
  }

  const effectiveRate = Math.max(overallDamageRate, maxBuildingRate);

  // If 0 damaged buildings or maximum affected rate is still in <=10% visual band, never report SEVERE/CRITICAL
  if (damagedBuildings === 0 || effectiveRate <= 10) {
    return {
      severityLevel: 'NO DAMAGE',
      damageClassification: 'NO VISIBLE DAMAGE'
    };
  }

  if (overallDamageRate <= 30 && maxBuildingRate <= 30) {
    return {
      severityLevel: 'LOW',
      damageClassification: 'MINOR STRUCTURAL DAMAGE'
    };
  }

  if (overallDamageRate <= 60 && maxBuildingRate <= 60) {
    return {
      severityLevel: 'MEDIUM',
      damageClassification: 'MODERATE STRUCTURAL DAMAGE'
    };
  }

  if (overallDamageRate >= 85 || maxBuildingRate >= 90) {
    return {
      severityLevel: 'CRITICAL',
      damageClassification: 'SEVERE STRUCTURAL DAMAGE'
    };
  }

  return {
    severityLevel: 'HIGH',
    damageClassification: 'SEVERE STRUCTURAL DAMAGE'
  };
}

/**
 * Normalize rate percentages, catching LLM 0..1 fraction outputs (e.g. 0.95 -> 95%)
 * when accompanying categorical level signals real non-trivial damage.
 */
function normalizeDamagePercent(rawRate, rawLevel) {
  const numeric = Number(rawRate);
  if (!Number.isFinite(numeric)) {
    return null;
  }
  const levelUpper = typeof rawLevel === 'string' ? rawLevel.trim().toUpperCase() : '';
  const nonTrivialLevel = levelUpper === 'LOW' || levelUpper === 'MEDIUM' || levelUpper === 'HIGH' || levelUpper === 'CRITICAL';

  // Catch fractional 0..1 outputs (e.g. 0.95 -> 95) that would otherwise round to 1%
  if (numeric > 0 && numeric <= 1 && nonTrivialLevel) {
    return clampNumber(numeric * 100, 0, 100, 0);
  }
  return clampNumber(numeric, 0, 100, 0);
}

/**
 * Normalize & enforce mathematical consistency on building damage outputs.
 */
function normalizeAndValidateDamage(raw, meta = {}) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const rawBuildings = Array.isArray(source.buildings) ? source.buildings : [];

  const buildings = rawBuildings.map((bldg, index) => {
    const item = bldg && typeof bldg === 'object' ? bldg : {};
    const rawLevel = typeof item.damageLevel === 'string' ? item.damageLevel.trim().toUpperCase() : 'UNCERTAIN';
    const scaledRate = normalizeDamagePercent(item.damageRate, rawLevel);
    const damageRate = scaledRate !== null ? Number(scaledRate.toFixed(1)) : 0;

    // Derive building damageLevel from its rate unless explicitly UNCERTAIN with zero rate
    const damageLevel =
      rawLevel === 'UNCERTAIN' && damageRate === 0
        ? 'UNCERTAIN'
        : VALID_DAMAGE_LEVELS.has(damageLevelFromRate(damageRate))
          ? damageLevelFromRate(damageRate)
          : 'UNCERTAIN';

    const normalized = {
      buildingId: toNonNegativeInt(item.buildingId, index + 1) || index + 1,
      damageLevel,
      damageRate,
      confidence: normalizeConfidence(item.confidence, 0.5),
      reason: toNonEmptyString(item.reason, 'Visual comparison completed between pre- and post-disaster imagery.')
    };

    const box = item.boundingBox;
    if (box && typeof box === 'object') {
      const ymin = Number(box.ymin);
      const xmin = Number(box.xmin);
      const ymax = Number(box.ymax);
      const xmax = Number(box.xmax);
      if ([ymin, xmin, ymax, xmax].every(Number.isFinite)) {
        normalized.boundingBox = {
          ymin: clampNumber(ymin, 0, 1, 0),
          xmin: clampNumber(xmin, 0, 1, 0),
          ymax: clampNumber(ymax, 0, 1, 0),
          xmax: clampNumber(xmax, 0, 1, 0)
        };
      }
    }

    return normalized;
  });

  const damageDistribution = {
    noDamage: buildings.filter((b) => b.damageLevel === 'NO DAMAGE').length,
    low: buildings.filter((b) => b.damageLevel === 'LOW').length,
    medium: buildings.filter((b) => b.damageLevel === 'MEDIUM').length,
    high: buildings.filter((b) => b.damageLevel === 'HIGH').length,
    uncertain: buildings.filter((b) => b.damageLevel === 'UNCERTAIN').length
  };

  let totalBuildings = buildings.length;
  let damagedBuildings = damageDistribution.low + damageDistribution.medium + damageDistribution.high;
  let overallDamageRate = 0;
  let maxBuildingRate = 0;

  if (buildings.length > 0) {
    overallDamageRate = Number(
      (buildings.reduce((sum, b) => sum + b.damageRate, 0) / buildings.length).toFixed(1)
    );
    maxBuildingRate = Math.max(...buildings.map((b) => b.damageRate));
  } else {
    // Fallback if buildings array is empty
    const rawTotal = toNonNegativeInt(source.totalBuildings, 0);
    const scaledSourceRate = normalizeDamagePercent(source.overallDamageRate, source.severityLevel);
    totalBuildings = rawTotal;
    overallDamageRate = scaledSourceRate !== null ? Number(scaledSourceRate.toFixed(1)) : 0;
    maxBuildingRate = overallDamageRate;
    damagedBuildings = overallDamageRate > 10 && rawTotal > 0 ? Math.min(rawTotal, Math.max(1, toNonNegativeInt(source.damagedBuildings, 1))) : 0;
  }

  const allUncertain = totalBuildings > 0 && damageDistribution.uncertain === totalBuildings;
  const { severityLevel, damageClassification } = deriveDamageSeverityAndClassification({
    totalBuildings,
    damagedBuildings,
    overallDamageRate,
    maxBuildingRate,
    allUncertain
  });

  const summary = toNonEmptyString(
    source.summary,
    totalBuildings > 0
      ? `AI visual estimate assessed ${totalBuildings} building(s): ${damagedBuildings} damaged (${Math.round(overallDamageRate)}% overall visual damage rate).`
      : 'No buildings detected for comparison.'
  );

  const confidenceScore =
    buildings.length > 0
      ? Number((buildings.reduce((sum, b) => sum + b.confidence, 0) / buildings.length).toFixed(3))
      : null;

  const result = {
    totalBuildings,
    damagedBuildings,
    damageDistribution,
    overallDamageRate,
    damageClassification,
    severityLevel,
    confidenceScore,
    summary,
    recommendations: normalizeStringList(source.recommendations, 5),
    buildings,
    _meta: {
      provider: meta.provider || 'unknown',
      model: meta.model || 'unknown',
      processingTimeMs: meta.processingTimeMs || 0
    }
  };

  validateDamageConsistency(result);
  return result;
}

/**
 * Verify internal mathematical consistency of normalized building damage outputs.
 */
function validateDamageConsistency(record) {
  const rate = Number(record.overallDamageRate || 0);
  const maxRate = Array.isArray(record.buildings) && record.buildings.length > 0
    ? Math.max(...record.buildings.map((b) => Number(b.damageRate || 0)))
    : rate;
  const severity = String(record.severityLevel || '').toUpperCase();
  const classification = String(record.damageClassification || '').toUpperCase();

  if (Math.max(rate, maxRate) <= 10 && (severity === 'MEDIUM' || severity === 'HIGH' || severity === 'CRITICAL')) {
    throw new Error(`Contradictory damage state: rate=${rate}% cannot carry severity=${severity}`);
  }
  if (Math.max(rate, maxRate) <= 10 && classification.includes('SEVERE')) {
    throw new Error(`Contradictory damage state: rate=${rate}% cannot carry classification=${classification}`);
  }
  if (record.damagedBuildings > record.totalBuildings) {
    throw new Error(`Contradictory counts: damaged=${record.damagedBuildings} > total=${record.totalBuildings}`);
  }
  return true;
}

module.exports = {
  computeThermalPriority,
  validateDescriptionNumbers,
  buildDeterministicThermalSummary,
  damageLevelFromRate,
  deriveDamageSeverityAndClassification,
  normalizeDamagePercent,
  normalizeAndValidateDamage,
  validateDamageConsistency
};
