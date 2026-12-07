const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { computeFilesHash } = require('../utils/analysisLookup');
const { summarizeRuns } = require('../utils/consistencyStats');
const {
  computeThermalPriority,
  validateDescriptionNumbers,
  buildDeterministicThermalSummary,
  normalizeAndValidateDamage,
  validateDamageConsistency
} = require('../utils/priorityRules');
const ThermalAnalysis = require('../models/ThermalAnalysis');
const thermalController = require('../controllers/thermalController');
const { getConsistencyRunCount, analyzeThermalPipeline } = require('../services/thermalDetectorService');
const { normalizeThermalResult } = require('../services/geminiThermalService');
const { clampNumber } = require('../services/groqFallbackService');
const { createAnalysisJob, updateAnalysisJob, getAnalysisJob } = require('../utils/analysisJobs');

/**
 * Exact replica of legacy damage normalizer before Phase B5 fix for reproduction testing (Item 4).
 */
function legacyNormalizeDamageBug(source) {
  const overallDamageRate = clampNumber(source.overallDamageRate, 0, 100, 0);
  const severityLevel = String(source.severityLevel || 'NO DAMAGE').toUpperCase();
  const damageClassification = String(source.damageClassification || 'NO VISIBLE DAMAGE');
  return {
    totalBuildings: source.totalBuildings,
    damagedBuildings: source.damagedBuildings,
    overallDamageRate,
    severityLevel,
    damageClassification,
    buildings: [{ damageRate: clampNumber(source.overallDamageRate, 0, 100, 0) }]
  };
}

test('B1/B8: computeFilesHash returns identical SHA-256 for identical upload bytes and distinct hashes by type or file order', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-disaster-hash-'));
  const fileA = path.join(tmpDir, 'a.bin');
  const fileB = path.join(tmpDir, 'b.bin');
  fs.writeFileSync(fileA, Buffer.from('thermal-frame-bytes-A'));
  fs.writeFileSync(fileB, Buffer.from('damage-frame-bytes-B'));

  try {
    const h1 = computeFilesHash([fileA], 'thermal|v3-recall');
    const h2 = computeFilesHash([fileA], 'thermal|v3-recall');
    const hDiffScope = computeFilesHash([fileA], 'damage|v3-recall');
    const pairAB = computeFilesHash([fileA, fileB], 'damage|v3-recall');
    const pairBA = computeFilesHash([fileB, fileA], 'damage|v3-recall');

    assert.equal(h1, h2);
    assert.notEqual(h1, hDiffScope);
    assert.notEqual(pairAB, pairBA);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('B6: computeThermalPriority uses estimated_max and NEVER returns LOW when uncertainty is HIGH', () => {
  for (const estMax of [0, 1, 2, 3, 5, 13, 20]) {
    const priority = computeThermalPriority({
      confirmed: Math.min(1, estMax),
      possible: Math.max(0, estMax - 1),
      estimatedMin: Math.min(1, estMax),
      estimatedMax: estMax,
      uncertainty: 'HIGH'
    });
    assert.notEqual(priority, 'LOW', `HIGH uncertainty with estimated_max=${estMax} must not be LOW`);
  }

  assert.equal(
    computeThermalPriority({ confirmed: 4, possible: 9, estimatedMin: 4, estimatedMax: 13, uncertainty: 'HIGH' }),
    'CRITICAL'
  );
  assert.equal(
    computeThermalPriority({ confirmed: 1, possible: 0, estimatedMin: 1, estimatedMax: 1, uncertainty: 'LOW' }),
    'LOW'
  );
});

test('B5 Damage: normalizeAndValidateDamage fixes 0..1 fraction bugs and rejects contradictory labels', () => {
  // Simulate an LLM emitting 0.95 (0..1 scale) paired with SEVERE + CRITICAL
  const fixedFromFraction = normalizeAndValidateDamage({
    totalBuildings: 1,
    damagedBuildings: 1,
    overallDamageRate: 0.95,
    severityLevel: 'CRITICAL',
    damageClassification: 'SEVERE STRUCTURAL DAMAGE',
    buildings: [
      { buildingId: 1, damageLevel: 'HIGH', damageRate: 0.95, confidence: 0.9, reason: 'Collapsed roof.' }
    ]
  });

  assert.equal(fixedFromFraction.overallDamageRate, 95);
  assert.equal(fixedFromFraction.severityLevel, 'CRITICAL');
  assert.equal(fixedFromFraction.damageClassification, 'SEVERE STRUCTURAL DAMAGE');

  // Genuine 1% visual damage must NOT produce SEVERE STRUCTURAL DAMAGE or CRITICAL
  const lowActual = normalizeAndValidateDamage({
    totalBuildings: 1,
    damagedBuildings: 1,
    overallDamageRate: 1,
    severityLevel: 'CRITICAL',
    damageClassification: 'SEVERE STRUCTURAL DAMAGE',
    buildings: [
      { buildingId: 1, damageLevel: 'NO DAMAGE', damageRate: 1, confidence: 0.8, reason: 'Minor scuff.' }
    ]
  });

  assert.equal(lowActual.overallDamageRate, 1);
  assert.equal(lowActual.severityLevel, 'NO DAMAGE');
  assert.equal(lowActual.damageClassification, 'NO VISIBLE DAMAGE');

  assert.throws(() =>
    validateDamageConsistency({
      totalBuildings: 1,
      damagedBuildings: 1,
      overallDamageRate: 1,
      severityLevel: 'CRITICAL',
      damageClassification: 'SEVERE STRUCTURAL DAMAGE',
      buildings: [{ damageRate: 1 }]
    })
  );
});

test('B7: validateDescriptionNumbers blocks invented LLM numbers and triggers deterministic template', () => {
  const detectorJson = {
    clear: 4,
    unclear: 9,
    confirmed: 4,
    possible: 9,
    estimated_min: 4,
    estimated_max: 13,
    uncertainty: 'HIGH',
    detector: 'yolov8s-abc12345',
    detectorMode: 'trained_detector',
    radiometric: false
  };

  const hallucinated = validateDescriptionNumbers(
    'There are 3 prominent figures and temperature reached 38.4 degrees.',
    detectorJson
  );
  assert.equal(hallucinated.valid, false);
  assert.deepEqual(hallucinated.unexpectedNumbers, ['3', '38.4']);

  const grounded = validateDescriptionNumbers(
    'Scan identified 4 clearly visible and 9 unclear detections (estimated total 4 to 13). Manual verification advised.',
    detectorJson
  );
  assert.equal(grounded.valid, true);

  const safeText = buildDeterministicThermalSummary(detectorJson);
  assert.match(safeText, /Clearly visible: 4/);
  assert.match(safeText, /Unclear \/ partly visible: 9/);
  assert.match(safeText, /Estimated total: 4 to 13/);
});

test('B3: summarizeRuns calculates median, spread, stdDev, agreement, and lowConfidence flag', () => {
  const noisy = summarizeRuns([6, 6, 6, 15, 12]);
  assert.equal(noisy.median, 6);
  assert.equal(noisy.min, 6);
  assert.equal(noisy.max, 15);
  assert.equal(noisy.spread, 9);
  assert.equal(noisy.agreementScore, 0.6);
  assert.equal(noisy.lowConfidence, true);

  const stable = summarizeRuns([4, 4, 4, 4, 4]);
  assert.equal(stable.median, 4);
  assert.equal(stable.stdDev, 0);
  assert.equal(stable.lowConfidence, false);
});

test('B1/B8 Controller Cache: uploading identical file bytes returns cached=true without re-running analysis', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-disaster-ctrl-'));
  const imgFile = path.join(tmpDir, 'sample.jpg');
  fs.writeFileSync(imgFile, Buffer.from('same-thermal-image-payload'));

  const originalFindOne = ThermalAnalysis.findOne;
  let capturedStatus = null;
  let capturedBody = null;

  ThermalAnalysis.findOne = () => ({
    sort: async () => ({
      _id: '507f1f77bcf86cd799439011',
      analysisId: 'THM-20261207-CACHED1',
      version: 1,
      imagePath: 'uploads/sample.jpg',
      peopleDetected: 13,
      peopleSummary: {
        confirmed: 4,
        possible: 9,
        estimated_min: 4,
        estimated_max: 13,
        uncertainty: 'HIGH',
        boxes: [],
        detector: 'yolov8s-test'
      },
      detectorMode: 'trained_detector',
      isEstimatedByLlm: false,
      radiometric: false,
      riskLevel: 'CRITICAL',
      aiExplanation: '4 confirmed and 9 possible (4 to 13).',
      createdAt: new Date()
    })
  });

  const req = {
    file: { path: imgFile, filename: 'sample.jpg', originalname: 'sample.jpg', size: 26, mimetype: 'image/jpeg' },
    query: {},
    body: {},
    get: () => ''
  };
  const res = {
    status(code) {
      capturedStatus = code;
      return this;
    },
    json(payload) {
      capturedBody = payload;
      return this;
    }
  };

  try {
    await thermalController.analyzeThermalImage(req, res, (err) => {
      throw err;
    });
    assert.equal(capturedStatus, 200);
    assert.equal(capturedBody.cached, true);
    assert.equal(capturedBody.peopleSummary.confirmed, 4);
    assert.equal(capturedBody.peopleSummary.estimated_max, 13);
    assert.equal(capturedBody.temperatureSummary.message, 'Not measurable from this image');
  } finally {
    ThermalAnalysis.findOne = originalFindOne;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Item 4 Reproduction: "SEVERE", "CRITICAL", 1/1 damaged, rate 0.95 FAILED legacy code path and PASSES now', () => {
  const buggyInput = {
    totalBuildings: 1,
    damagedBuildings: 1,
    overallDamageRate: 0.95,
    severityLevel: 'CRITICAL',
    damageClassification: 'SEVERE STRUCTURAL DAMAGE',
    buildings: [
      { buildingId: 1, damageLevel: 'HIGH', damageRate: 0.95, confidence: 0.9, reason: 'Structural failure.' }
    ]
  };

  // Legacy path keeps 0.95 (which displays as Math.round(0.95) === 1%) -> fails consistency validator
  const legacyResult = legacyNormalizeDamageBug(buggyInput);
  assert.equal(Math.round(legacyResult.overallDamageRate), 1);
  assert.throws(() => validateDamageConsistency(legacyResult), /Contradictory damage state/);

  // Fixed single-source-of-truth path scales and validates cleanly
  const fixedResult = normalizeAndValidateDamage(buggyInput);
  assert.equal(Math.round(fixedResult.overallDamageRate), 95);
  assert.equal(fixedResult.severityLevel, 'CRITICAL');
  assert.equal(fixedResult.damageClassification, 'SEVERE STRUCTURAL DAMAGE');
  assert.equal(validateDamageConsistency(fixedResult), true);
});

test('Item 6 Spec: CONSISTENCY_RUNS defaults to 3 parallel calls and supports job-id + polling state', () => {
  const prevEnv = process.env.CONSISTENCY_RUNS;
  delete process.env.CONSISTENCY_RUNS;
  try {
    assert.equal(getConsistencyRunCount(), 3);
  } finally {
    if (prevEnv !== undefined) {
      process.env.CONSISTENCY_RUNS = prevEnv;
    }
  }

  const job = createAnalysisJob('thermal');
  assert.equal(job.status, 'processing');
  assert.match(job.jobId, /^job_/);
  updateAnalysisJob(job.jobId, { status: 'completed', stage: 'completed', result: { ok: true } });
  const fetched = getAnalysisJob(job.jobId);
  assert.equal(fetched.status, 'completed');
  assert.deepEqual(fetched.result, { ok: true });
});

test('Refined Schema: LLM fallback REJECTS output where clearCount/unclearCount do not match people list', () => {
  assert.throws(
    () =>
      normalizeThermalResult({
        clearCount: 2,
        unclearCount: 1,
        people: [
          { id: 1, visibility: 'clear', reason: 'Full foreground person', temperatureAvailable: false, status: 'normal', bodyRegion: 'full body' },
          { id: 2, visibility: 'unclear', reason: 'Blurred background shape', temperatureAvailable: false, status: 'unknown', bodyRegion: 'torso' }
        ],
        overallStatus: 'attention',
        riskLevel: 'MEDIUM',
        aiExplanation: 'Test explanation',
        recommendations: []
      }),
    /Thermal LLM schema mismatch/
  );

  assert.throws(
    () =>
      normalizeThermalResult({
        clearCount: 1,
        unclearCount: 1,
        people: [
          { id: 1, visibility: 'clear', reason: 'Clear', temperatureAvailable: false, status: 'normal', bodyRegion: 'full body' },
          { id: 2, visibility: 'clear', reason: 'Also clear', temperatureAvailable: false, status: 'normal', bodyRegion: 'full body' }
        ],
        overallStatus: 'normal',
        riskLevel: 'LOW',
        aiExplanation: 'Mismatch split',
        recommendations: []
      }),
    /Thermal LLM schema mismatch/
  );

  const valid = normalizeThermalResult({
    clearCount: 1,
    unclearCount: 2,
    people: [
      { id: 1, visibility: 'clear', reason: 'Full body visible', temperatureAvailable: false, status: 'normal', bodyRegion: 'full body' },
      { id: 2, visibility: 'unclear', reason: 'Partially occluded', temperatureAvailable: false, status: 'unknown', bodyRegion: 'head/shoulders' },
      { id: 3, visibility: 'unclear', reason: 'Small distant figure', temperatureAvailable: false, status: 'unknown', bodyRegion: 'silhouette' }
    ],
    overallStatus: 'attention',
    riskLevel: 'MEDIUM',
    aiExplanation: 'Clearly visible: 1, Unclear / partly visible: 2.',
    recommendations: ['Verify manually']
  });

  assert.equal(valid.clearCount, 1);
  assert.equal(valid.unclearCount, 2);
  assert.equal(valid.confidenceScore, null);
});

test('Refined Priority & Pipeline: uses clear + unclear upper bound, computes separate medians, and logs disagreement favoring detector', async () => {
  assert.equal(computeThermalPriority({ clear: 0, unclear: 12, uncertainty: 'LOW' }), 'CRITICAL');
  assert.equal(computeThermalPriority({ clear: 1, unclear: 4, uncertainty: 'LOW' }), 'HIGH');
  assert.equal(computeThermalPriority({ clear: 1, unclear: 0, uncertainty: 'LOW' }), 'LOW');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-disaster-pipe-'));
  const imgFile = path.join(tmpDir, 'crowd.jpg');
  fs.writeFileSync(imgFile, Buffer.from('synthetic-test-image'));

  try {
    // 1. Mode B LLM fallback computes separate medians of clearCount & unclearCount + total min/max
    const llmRuns = [
      { clearCount: 4, unclearCount: 7, people: [], overallStatus: 'attention', aiExplanation: 'Clearly visible: 4, unclear: 7', recommendations: [] },
      { clearCount: 4, unclearCount: 9, people: [], overallStatus: 'attention', aiExplanation: 'Clearly visible: 4, unclear: 9', recommendations: [] },
      { clearCount: 5, unclearCount: 6, people: [], overallStatus: 'attention', aiExplanation: 'Clearly visible: 5, unclear: 6', recommendations: [] }
    ];
    let idx = 0;
    const prevUrl = process.env.DETECTOR_SERVICE_URL;
    delete process.env.DETECTOR_SERVICE_URL;

    const fallbackRes = await analyzeThermalPipeline(imgFile, {
      analyzeFallbackFn: async () => llmRuns[idx++]
    });

    if (prevUrl !== undefined) process.env.DETECTOR_SERVICE_URL = prevUrl;

    assert.equal(fallbackRes.peopleSummary.clear, 4);
    assert.equal(fallbackRes.peopleSummary.unclear, 7);
    assert.equal(fallbackRes.peopleSummary.estimated_min, 4);
    assert.equal(fallbackRes.peopleSummary.estimated_max, 11);
    assert.equal(fallbackRes.consistency.min, 11);
    assert.equal(fallbackRes.consistency.max, 13);

    // 2. Detector vs LLM disagreement logs difference and always shows detector result
    const loggedWarnings = [];
    const detectorRes = await analyzeThermalPipeline(imgFile, {
      callDetectorFn: async () => ({
        radiometric: false,
        people: {
          clear: 4,
          unclear: 9,
          boxes: [
            ...Array.from({ length: 4 }, (_, i) => ({ bbox: [10 * i, 10, 10 * i + 8, 90], bbox_norm: [0.1, 0.1, 0.2, 0.5], score: 0.85, tier: 'clear' })),
            ...Array.from({ length: 9 }, (_, i) => ({ bbox: [10 * i, 100, 10 * i + 5, 130], bbox_norm: [0.1, 0.6, 0.15, 0.8], score: 0.22, tier: 'unclear' }))
          ],
          uncertainty: 'HIGH',
          uncertainty_reasons: ['9 unclear / partly visible detection(s)'],
          detector: 'yolov8s-test'
        }
      }),
      summarizeDetectorFn: async () => null,
      llmResult: { clearCount: 3, unclearCount: 0 },
      logger: { warn: (...args) => loggedWarnings.push(args.join(' ')) }
    });

    assert.equal(detectorRes.detectorMode, 'trained_detector');
    assert.equal(detectorRes.peopleSummary.clear, 4);
    assert.equal(detectorRes.peopleSummary.unclear, 9);
    assert.equal(detectorRes.peopleSummary.clear + detectorRes.peopleSummary.unclear, detectorRes.peopleSummary.boxes.length);
    assert.equal(detectorRes.riskLevel, 'CRITICAL');
    assert.equal(detectorRes.pathComparison.agreed, false);
    assert.equal(detectorRes.pathComparison.winner, 'detector');
    assert.equal(detectorRes.pathComparison.diff.total, 10);
    assert.ok(loggedWarnings.some((msg) => msg.includes('Detector vs LLM Disagreement')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
