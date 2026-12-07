const crypto = require('crypto');
const { computeThermalPriority, deriveDamageSeverityAndClassification } = require('./priorityRules');

/**
 * Generate a readable unique analysis identifier (e.g. THM-20261206-A1B2C3).
 */
function generateAnalysisId(prefix) {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const randomPart = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${datePart}-${randomPart}`;
}

/**
 * Normalize an uploaded file path to a safe relative 'uploads/<filename>' URL path.
 */
function normalizeImagePath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') {
    return null;
  }
  const slashNormalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const uploadsIdx = slashNormalized.lastIndexOf('uploads/');
  if (uploadsIdx !== -1) {
    return slashNormalized.slice(uploadsIdx);
  }
  return slashNormalized;
}

function normalizeVisibilityTier(tier) {
  const val = String(tier || '').trim().toLowerCase();
  if (val === 'confirmed') return 'clear';
  if (val === 'possible') return 'unclear';
  if (val === 'clear' || val === 'unclear' || val === 'manual') return val;
  return 'unclear';
}

/**
 * Derive a thermal risk/priority level using estimated_max and uncertainty without ever allowing HIGH uncertainty -> LOW priority.
 */
function resolveThermalRiskLevel(doc, peopleSummary = null) {
  const people = Array.isArray(doc.people) ? doc.people : [];
  const hasDistress = people.some((p) => p.status === 'attention' || p.status === 'elevated');

  if (doc.humanReview?.reviewed) {
    const revClear = doc.humanReview.clear ?? doc.humanReview.confirmed ?? 0;
    const revUnclear = doc.humanReview.unclear ?? doc.humanReview.possible ?? 0;
    return computeThermalPriority({
      clear: revClear,
      unclear: revUnclear,
      estimatedMin: doc.humanReview.estimated_min ?? revClear,
      estimatedMax: doc.humanReview.estimated_max ?? revClear + revUnclear,
      uncertainty: revUnclear >= 4 ? 'HIGH' : revUnclear >= 1 ? 'MEDIUM' : 'LOW',
      hasDistress
    });
  }

  if (peopleSummary) {
    return computeThermalPriority({
      clear: peopleSummary.clear,
      unclear: peopleSummary.unclear,
      estimatedMin: peopleSummary.estimated_min,
      estimatedMax: peopleSummary.estimated_max,
      uncertainty: peopleSummary.uncertainty,
      hasDistress
    });
  }

  if (doc.riskLevel) {
    return doc.riskLevel;
  }
  const overall = (doc.overallStatus || '').toLowerCase();
  if (overall === 'critical' || overall === 'high' || hasDistress) return 'HIGH';
  if (overall === 'unknown') return 'UNKNOWN';
  return 'MEDIUM';
}

/**
 * Return calibrated detector confidence ONLY when genuine object-detector scores exist.
 */
function resolveThermalConfidence(doc) {
  if (doc.detectorMode !== 'trained_detector') {
    return null;
  }
  const people = Array.isArray(doc.people) ? doc.people : [];
  const scores = people
    .filter((p) => p && p.scoreIsDetectorProbability && typeof p.confidence === 'number' && Number.isFinite(p.confidence))
    .map((p) => p.confidence);

  if (scores.length === 0) {
    return null;
  }
  const avg = scores.reduce((sum, n) => sum + n, 0) / scores.length;
  return Number(avg.toFixed(3));
}

/**
 * Derive overall building damage severity from stored counts/fields.
 */
function resolveDamageSeverity(doc) {
  if (doc.severityLevel) {
    return doc.severityLevel;
  }
  if ((doc.highDamage || 0) > 0) return 'HIGH';
  if ((doc.mediumDamage || 0) > 0) return 'MEDIUM';
  if ((doc.lowDamage || 0) > 0) return 'LOW';
  if ((doc.totalBuildings || 0) === 0 && (doc.uncertain || 0) > 0) return 'UNCERTAIN';
  return 'NO DAMAGE';
}

/**
 * Derive human-readable damage classification from stored severity or counts.
 */
function resolveDamageClassification(doc) {
  if (doc.damageClassification) {
    return doc.damageClassification;
  }
  const severity = resolveDamageSeverity(doc);
  switch (severity) {
    case 'CRITICAL':
    case 'HIGH':
      return 'SEVERE STRUCTURAL DAMAGE';
    case 'MEDIUM':
      return 'MODERATE STRUCTURAL DAMAGE';
    case 'LOW':
      return 'MINOR STRUCTURAL DAMAGE';
    case 'UNCERTAIN':
      return 'UNCERTAIN ASSESSMENT';
    default:
      return 'NO VISIBLE DAMAGE';
  }
}

/**
 * Derive average confidence score across detected buildings when top-level score is absent.
 */
function resolveDamageConfidence(doc) {
  if (typeof doc.confidenceScore === 'number' && Number.isFinite(doc.confidenceScore)) {
    return doc.confidenceScore;
  }
  const buildings = Array.isArray(doc.buildings) ? doc.buildings : [];
  const scores = buildings
    .map((b) => Number(b.confidence))
    .filter((n) => Number.isFinite(n));

  if (scores.length === 0) {
    return null;
  }
  const avg = scores.reduce((sum, n) => sum + n, 0) / scores.length;
  return Number(avg.toFixed(3));
}

/**
 * Build a concise thermal temperature summary string using only genuinely radiometric readings.
 */
function summarizeThermalTemperatures(people = [], radiometric = false) {
  if (!radiometric) {
    return {
      available: false,
      measurable: false,
      message: 'Not measurable from this image',
      min: null,
      max: null,
      readingsCount: 0
    };
  }

  const temps = people
    .filter((p) => p.temperatureAvailable && typeof p.temperature === 'number' && Number.isFinite(p.temperature))
    .map((p) => p.temperature);

  if (temps.length === 0) {
    return {
      available: false,
      measurable: true,
      message: 'Not measurable from this image',
      min: null,
      max: null,
      readingsCount: 0
    };
  }

  return {
    available: true,
    measurable: true,
    message: `${Math.min(...temps)}°C – ${Math.max(...temps)}°C`,
    min: Math.min(...temps),
    max: Math.max(...temps),
    readingsCount: temps.length
  };
}

/**
 * Derive structured peopleSummary for both modern and legacy ThermalAnalysis records.
 */
function resolvePeopleSummary(doc, people) {
  const existing = doc.peopleSummary;
  if (
    existing &&
    (existing.estimated_max !== undefined || existing.clear !== undefined || existing.confirmed !== undefined)
  ) {
    const clear = existing.clear ?? existing.confirmed ?? 0;
    const unclear = existing.unclear ?? existing.possible ?? 0;
    const boxes = Array.isArray(existing.boxes)
      ? existing.boxes.map((b) => ({
          ...b,
          tier: normalizeVisibilityTier(b.tier || b.visibility)
        }))
      : [];

    return {
      clear,
      unclear,
      confirmed: clear,
      possible: unclear,
      estimated_min: existing.estimated_min ?? clear,
      estimated_max: existing.estimated_max ?? clear + unclear,
      runsTotalMin: existing.runsTotalMin ?? existing.estimated_min ?? clear,
      runsTotalMax: existing.runsTotalMax ?? existing.estimated_max ?? clear + unclear,
      boxes,
      uncertainty: existing.uncertainty || 'MEDIUM',
      uncertaintyReasons: Array.isArray(existing.uncertaintyReasons) ? existing.uncertaintyReasons : [],
      detector: existing.detector || 'llm-median-fallback',
      tta: Boolean(existing.tta),
      tiled: Boolean(existing.tiled),
      clahe: Boolean(existing.clahe),
      imageWidth: existing.imageWidth || null,
      imageHeight: existing.imageHeight || null
    };
  }

  const legacyCount = doc.peopleDetected ?? people.length ?? 0;
  return {
    clear: 0,
    unclear: legacyCount,
    confirmed: 0,
    possible: legacyCount,
    estimated_min: 0,
    estimated_max: legacyCount,
    runsTotalMin: legacyCount,
    runsTotalMax: legacyCount,
    boxes: [],
    uncertainty: 'HIGH',
    uncertaintyReasons: ['Legacy AI vision estimate without bounding-box detector; manual check advised.'],
    detector: doc.metadata?.model || 'legacy-llm-estimate',
    tta: false,
    tiled: false,
    clahe: false,
    imageWidth: null,
    imageHeight: null
  };
}

/**
 * Serialize a ThermalAnalysis Mongoose document into a uniform API record.
 */
function serializeThermalRecord(rawDoc, options = {}) {
  if (!rawDoc) return null;
  const doc = typeof rawDoc.toObject === 'function' ? rawDoc.toObject() : rawDoc;
  const cached = Boolean(options && typeof options === 'object' && options.cached);
  const people = Array.isArray(doc.people) ? doc.people : [];
  const radiometric = Boolean(doc.radiometric);
  const peopleSummary = resolvePeopleSummary(doc, people);

  const revClear = doc.humanReview?.clear ?? doc.humanReview?.confirmed ?? 0;
  const revUnclear = doc.humanReview?.unclear ?? doc.humanReview?.possible ?? 0;
  const humanReview = doc.humanReview?.reviewed
    ? {
        reviewed: true,
        reviewedAt: doc.humanReview.reviewedAt,
        clear: revClear,
        unclear: revUnclear,
        confirmed: revClear,
        possible: revUnclear,
        estimated_min: doc.humanReview.estimated_min ?? revClear,
        estimated_max: doc.humanReview.estimated_max ?? revClear + revUnclear,
        boxes: Array.isArray(doc.humanReview.boxes)
          ? doc.humanReview.boxes.map((b) => ({
              ...b,
              tier: normalizeVisibilityTier(b.tier || b.visibility)
            }))
          : [],
        notes: doc.humanReview.notes || ''
      }
    : { reviewed: false };

  // Do not pass uncalibrated LLM guesses as real detector scores
  const sanitizedPeople = people.map((p) => ({
    ...p,
    visibility: p.visibility || (p.tier ? normalizeVisibilityTier(p.tier) : 'unclear'),
    tier: p.tier ? normalizeVisibilityTier(p.tier) : p.visibility || 'unclear',
    reason: p.reason || p.explanation || '',
    confidence: p.scoreIsDetectorProbability ? p.confidence : null,
    temperatureAvailable: radiometric ? Boolean(p.temperatureAvailable) : false,
    temperature: radiometric && p.temperatureAvailable ? p.temperature : null
  }));

  return {
    _id: String(doc._id),
    analysisId: doc.analysisId || String(doc._id),
    analysisType: 'thermal',
    _type: 'thermal',
    version: doc.version || 1,
    cached,
    imagePath: normalizeImagePath(doc.imagePath),
    processedImagePath: normalizeImagePath(doc.processedImagePath),
    peopleDetected: humanReview.reviewed ? humanReview.estimated_max : peopleSummary.estimated_max,
    peopleSummary,
    humanReview,
    people: sanitizedPeople,
    temperatureSummary: summarizeThermalTemperatures(sanitizedPeople, radiometric),
    radiometric,
    detectorMode: doc.detectorMode || 'llm_vision_median_fallback',
    isBaseline: Boolean(doc.isBaseline),
    isEstimatedByLlm: doc.isEstimatedByLlm !== undefined ? Boolean(doc.isEstimatedByLlm) : true,
    isMocked: Boolean(doc.isMocked),
    consistency: doc.consistency || null,
    pathComparison: doc.pathComparison || null,
    descriptionValidation: doc.descriptionValidation || null,
    overallStatus: doc.overallStatus || 'normal',
    riskLevel: resolveThermalRiskLevel(doc, peopleSummary),
    confidenceScore: resolveThermalConfidence(doc),
    aiExplanation: doc.aiExplanation || '',
    recommendations: Array.isArray(doc.recommendations) ? doc.recommendations : [],
    status: doc.status || 'COMPLETED',
    metadata: doc.metadata || null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt || doc.createdAt
  };
}

/**
 * Serialize a DamageAnalysis Mongoose document into a uniform API record.
 */
function serializeDamageRecord(rawDoc, options = {}) {
  if (!rawDoc) return null;
  const cached = Boolean(options && typeof options === 'object' && options.cached);
  const doc = typeof rawDoc.toObject === 'function' ? rawDoc.toObject() : rawDoc;
  const buildings = Array.isArray(doc.buildings) ? doc.buildings : [];

  const maxBuildingRate = buildings.length > 0
    ? Math.max(...buildings.map((b) => Number(b.damageRate || 0)))
    : Number(doc.overallDamageRate || 0);
  const overallDamageRate = doc.overallDamageRate ?? 0;

  let severityLevel = resolveDamageSeverity(doc);
  let damageClassification = resolveDamageClassification(doc);

  // Reconcile contradictory legacy records where numeric rate is <=10% but severity said CRITICAL/HIGH/MEDIUM
  if (Math.max(overallDamageRate, maxBuildingRate) <= 10 && ['MEDIUM', 'HIGH', 'CRITICAL'].includes(String(severityLevel).toUpperCase())) {
    const derived = deriveDamageSeverityAndClassification({
      totalBuildings: doc.totalBuildings ?? buildings.length,
      damagedBuildings: doc.damagedBuildings ?? 0,
      overallDamageRate,
      maxBuildingRate,
      allUncertain: false
    });
    severityLevel = derived.severityLevel;
    damageClassification = derived.damageClassification;
  }

  const fallbackSummary =
    doc.summary ||
    (doc.totalBuildings > 0
      ? `Assessed ${doc.totalBuildings} building(s): ${doc.damagedBuildings} confirmed damaged (${Math.round(overallDamageRate)}% estimated visual damage rate).`
      : 'No buildings identified in comparison imagery.');

  return {
    _id: String(doc._id),
    analysisId: doc.analysisId || String(doc._id),
    analysisType: 'damage',
    _type: 'damage',
    version: doc.version || 1,
    cached,
    beforeImagePath: normalizeImagePath(doc.beforeImagePath),
    afterImagePath: normalizeImagePath(doc.afterImagePath),
    processedImagePath: normalizeImagePath(doc.processedImagePath),
    totalBuildings: doc.totalBuildings ?? 0,
    damagedBuildings: doc.damagedBuildings ?? 0,
    noDamage: doc.noDamage ?? 0,
    lowDamage: doc.lowDamage ?? 0,
    mediumDamage: doc.mediumDamage ?? 0,
    highDamage: doc.highDamage ?? 0,
    uncertain: doc.uncertain ?? 0,
    overallDamageRate,
    damageClassification,
    severityLevel,
    confidenceScore: resolveDamageConfidence(doc),
    isEstimatedByLlm: doc.isEstimatedByLlm !== undefined ? Boolean(doc.isEstimatedByLlm) : true,
    radiometric: Boolean(doc.radiometric),
    isMocked: Boolean(doc.isMocked),
    consistencyValidated: Boolean(doc.consistencyValidated),
    summary: fallbackSummary,
    recommendations: Array.isArray(doc.recommendations) ? doc.recommendations : [],
    buildings,
    status: doc.status || 'COMPLETED',
    metadata: doc.metadata || null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt || doc.createdAt
  };
}

module.exports = {
  generateAnalysisId,
  normalizeImagePath,
  serializeThermalRecord,
  serializeDamageRecord
};
