/**
 * Thermal analysis orchestrator integrating:
 *  - Mode A (Preferred): External Python PyTorch YOLOv8 detector (DETECTOR_SERVICE_URL)
 *      + LLM constrained strictly to 2-3 sentence JSON-grounded description.
 *  - Mode B (Fallback when Python service is unavailable): N-run LLM self-consistency
 *      with median, min/max, stdDev, agreement score, honest uncertainty escalation,
 *      and zero invented detector probabilities.
 */

const fs = require('fs');
const path = require('path');
const { GoogleGenAI, Type } = require('@google/genai');
const geminiThermalService = require('./geminiThermalService');
const {
  DETERMINISTIC_SEED,
  parseJsonResponse,
  normalizeStringList
} = require('./groqFallbackService');
const {
  computeThermalPriority,
  validateDescriptionNumbers,
  buildDeterministicThermalSummary
} = require('../utils/priorityRules');
const { summarizeRuns } = require('../utils/consistencyStats');

const DETECTOR_TIMEOUT_MS = Number.parseInt(process.env.DETECTOR_TIMEOUT_MS || '90000', 10);
const GROQ_TEXT_URL = 'https://api.groq.com/openai/v1/chat/completions';

function getConsistencyRunCount() {
  const parsed = Number.parseInt(process.env.CONSISTENCY_RUNS || '3', 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 3;
  return Math.min(parsed, 7);
}

/**
 * Call external Python FastAPI YOLOv8 detector service when DETECTOR_SERVICE_URL is configured.
 */
async function callPythonDetector(imagePath) {
  const baseUrl = (process.env.DETECTOR_SERVICE_URL || '').trim().replace(/\/$/, '');
  if (!baseUrl) {
    return null;
  }

  const fileBuffer = await fs.promises.readFile(imagePath);
  const ext = path.extname(imagePath || '').toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';

  const formData = new FormData();
  const blob = new Blob([fileBuffer], { type: mime });
  formData.append('image', blob, path.basename(imagePath));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DETECTOR_TIMEOUT_MS);

  try {
    const response = await fetch(`${baseUrl}/detect/people?tiled=true&tta=true`, {
      method: 'POST',
      body: formData,
      signal: controller.signal
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(`Detector HTTP ${response.status}: ${errText || 'request failed'}`);
    }

    const payload = await response.json();
    if (!payload || !payload.people || !Array.isArray(payload.people.boxes)) {
      throw new Error('Detector returned invalid people/boxes schema.');
    }
    return payload;
  } finally {
    clearTimeout(timer);
  }
}

function normalizeBoxTier(tier) {
  const val = String(tier || '').trim().toLowerCase();
  if (val === 'confirmed') return 'clear';
  if (val === 'possible') return 'unclear';
  if (val === 'clear' || val === 'unclear' || val === 'manual') return val;
  return 'unclear';
}

/**
 * Ask Gemini/Groq (temperature 0) strictly for a 2-3 sentence description + recommendations
 * based ONLY on the verified detector JSON. Never passes raw guessing freedom.
 */
async function summarizeDetectorOutputWithLlm(detectorJson) {
  const prompt = [
    'Write 2 to 3 concise sentences summarizing this disaster thermal detection JSON for emergency responders, plus up to 4 operational recommendations.',
    'STRICT RULES:',
    '1. ONLY cite numbers that explicitly appear in the JSON below (clear, unclear, estimated_min, estimated_max). Never invent any other number, count, percentage, or temperature.',
    '2. Refer to counts as "clearly visible" and "unclear / partly visible" matching clear and unclear. Do NOT change the detector counts or add confidence numbers.',
    '3. If radiometric is false, explicitly state that temperature is not measurable from this colour-mapped image.',
    '',
    `DETECTOR JSON: ${JSON.stringify(detectorJson)}`
  ].join('\n');

  const summarySchema = {
    type: Type.OBJECT,
    properties: {
      description: { type: Type.STRING },
      recommendations: { type: Type.ARRAY, items: { type: Type.STRING } }
    },
    required: ['description', 'recommendations']
  };

  if (process.env.GEMINI_API_KEY) {
    try {
      const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
      const res = await ai.models.generateContent({
        model,
        contents: [prompt],
        config: {
          temperature: 0,
          topP: 1,
          seed: DETERMINISTIC_SEED,
          responseMimeType: 'application/json',
          responseSchema: summarySchema
        }
      });
      const parsed = parseJsonResponse(res.text);
      return {
        description: parsed?.description || '',
        recommendations: normalizeStringList(parsed?.recommendations, 4),
        model,
        provider: 'gemini'
      };
    } catch (err) {
      console.warn('Gemini summary fallback to Groq/template:', err.message);
    }
  }

  if (process.env.GROQ_API_KEY) {
    try {
      const groqModel = process.env.GROQ_TEXT_MODEL || process.env.GROQ_VISION_MODEL || 'qwen/qwen3.8-27b';
      const response = await fetch(GROQ_TEXT_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: groqModel,
          temperature: 0,
          top_p: 1,
          max_tokens: 512,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: 'Respond strictly with JSON {"description": string, "recommendations": string[]}.' },
            { role: 'user', content: prompt }
          ]
        })
      });
      if (response.ok) {
        const data = await response.json();
        const content = data?.choices?.[0]?.message?.content;
        const parsed = parseJsonResponse(content);
        return {
          description: parsed?.description || '',
          recommendations: normalizeStringList(parsed?.recommendations, 4),
          model: groqModel,
          provider: 'groq'
        };
      }
    } catch (err) {
      console.warn('Groq narrative summary fallback to deterministic template:', err.message);
    }
  }

  return null;
}

/**
 * Compare trained-detector and LLM-fallback counts when both are evaluated on the same image.
 * Always keeps the detector result and logs any disagreement cleanly.
 */
function reconcileDetectorAndLlmResults(detectorResult, llmResult, logger = console) {
  if (!detectorResult || !llmResult) {
    return detectorResult;
  }

  const detClear = Number(detectorResult.peopleSummary?.clear ?? detectorResult.clear ?? 0);
  const detUnclear = Number(detectorResult.peopleSummary?.unclear ?? detectorResult.unclear ?? 0);
  const detTotal = detClear + detUnclear;

  const llmClear = Number(llmResult.peopleSummary?.clear ?? llmResult.clearCount ?? 0);
  const llmUnclear = Number(llmResult.peopleSummary?.unclear ?? llmResult.unclearCount ?? 0);
  const llmTotal = llmClear + llmUnclear;

  const diff = {
    clear: detClear - llmClear,
    unclear: detUnclear - llmUnclear,
    total: detTotal - llmTotal
  };
  const agreed = diff.clear === 0 && diff.unclear === 0 && diff.total === 0;

  if (!agreed && logger && typeof logger.warn === 'function') {
    logger.warn(
      `[Detector vs LLM Disagreement] Keeping detector result: detector(clear=${detClear}, unclear=${detUnclear}, total=${detTotal}) vs llm(clear=${llmClear}, unclear=${llmUnclear}, total=${llmTotal}) | diff(clear=${diff.clear}, unclear=${diff.unclear}, total=${diff.total})`
    );
  }

  return {
    ...detectorResult,
    pathComparison: {
      compared: true,
      agreed,
      winner: 'detector',
      detectorCounts: { clear: detClear, unclear: detUnclear, total: detTotal },
      llmCounts: { clear: llmClear, unclear: llmUnclear, total: llmTotal },
      diff,
      logged: !agreed
    }
  };
}

/**
 * Run validated thermal analysis (Mode A: trained Python detector -> Mode B: N-run LLM median fallback).
 */
async function analyzeThermalPipeline(imagePath, options = {}) {
  const startedAt = Date.now();
  const callDetector = options.callDetectorFn || callPythonDetector;
  const analyzeFallback = options.analyzeFallbackFn || geminiThermalService.analyzeThermal;
  const summarizeWithLlm = options.summarizeDetectorFn || summarizeDetectorOutputWithLlm;
  const logger = options.logger || console;

  let detectorPayload = null;
  let detectorError = null;

  if (options.callDetectorFn || process.env.DETECTOR_SERVICE_URL) {
    try {
      detectorPayload = await callDetector(imagePath);
    } catch (err) {
      detectorError = err.message;
      logger.warn('External Python YOLOv8 detector unavailable, using LLM-median fallback:', err.message);
    }
  }

  // MODE A: Authentic PyTorch YOLOv8 Detector
  if (detectorPayload) {
    const p = detectorPayload.people;
    const normalizedBoxes = (Array.isArray(p.boxes) ? p.boxes : []).map((box) => {
      const tier = normalizeBoxTier(box.tier || box.visibility);
      return {
        ...box,
        tier,
        visibility: tier
      };
    });

    const clear = normalizedBoxes.filter((b) => b.tier === 'clear').length;
    const unclear = normalizedBoxes.filter((b) => b.tier === 'unclear').length;
    const estMin = clear;
    const estMax = clear + unclear;
    const uncertainty = ['LOW', 'MEDIUM', 'HIGH'].includes(p.uncertainty) ? p.uncertainty : 'MEDIUM';
    const radiometric = Boolean(detectorPayload.radiometric);

    const priority = computeThermalPriority({
      clear,
      unclear,
      estimatedMin: estMin,
      estimatedMax: estMax,
      uncertainty
    });

    const summaryInput = {
      clear,
      unclear,
      confirmed: clear,
      possible: unclear,
      estimated_min: estMin,
      estimated_max: estMax,
      uncertainty,
      detector: p.detector,
      detectorMode: 'trained_detector',
      radiometric
    };

    const llmNarrative = await summarizeWithLlm(summaryInput);
    const check = llmNarrative
      ? validateDescriptionNumbers(llmNarrative.description, summaryInput)
      : { valid: false, unexpectedNumbers: ['unavailable'] };

    const safeSummary = buildDeterministicThermalSummary(summaryInput);
    const aiExplanation = check.valid ? llmNarrative.description : safeSummary;

    const peopleList = normalizedBoxes.map((box, index) => ({
      id: index + 1,
      temperature: null,
      temperatureAvailable: false,
      visibility: box.tier,
      status: box.tier === 'clear' ? 'detected' : 'possible',
      confidence: typeof box.score === 'number' ? box.score : null,
      scoreIsDetectorProbability: true,
      tier: box.tier,
      bbox: box.bbox,
      bboxNorm: box.bbox_norm,
      bodyRegion: box.tier === 'clear' ? 'full-body detection' : 'small, cut-off, or overlapping detection',
      reason: box.tier_reason || (box.tier === 'clear' ? 'clear_body_shape' : 'score_or_overlap_unclear'),
      explanation: `YOLOv8 ${box.tier} person detection (detector score ${(Number(box.score || 0) * 100).toFixed(1)}%; ${box.tier_reason || box.tier}).`
    }));

    const defaultRecs =
      unclear > 0 || uncertainty === 'HIGH' || uncertainty === 'MEDIUM'
        ? [
            'Unclear detections need manual verification before dispatching rescue.',
            'Treat estimated total upper bound (clear + unclear) as staging capacity until dashed boxes are checked.'
          ]
        : ['Confirm clear visual access paths around detected individuals.', 'Verify thermal equipment calibration if spot temperatures are needed.'];

    const detectorResult = {
      peopleDetected: estMax,
      people: peopleList,
      overallStatus: uncertainty === 'LOW' && unclear === 0 ? 'detected' : 'verify_manually',
      riskLevel: priority,
      confidenceScore: null, // Never aggregate fake single-number headline; per-box detector scores are in boxes[]
      aiExplanation,
      recommendations:
        llmNarrative?.recommendations?.length > 0 ? llmNarrative.recommendations : defaultRecs,
      radiometric,
      detectorMode: 'trained_detector',
      isBaseline: Boolean(p.is_baseline),
      isEstimatedByLlm: false,
      isMocked: Boolean(detectorPayload.is_mocked),
      peopleSummary: {
        clear,
        unclear,
        confirmed: clear,
        possible: unclear,
        estimated_min: estMin,
        estimated_max: estMax,
        runsTotalMin: estMax,
        runsTotalMax: estMax,
        boxes: normalizedBoxes,
        uncertainty,
        uncertaintyReasons: Array.isArray(p.uncertainty_reasons) ? p.uncertainty_reasons : [],
        detector: p.detector,
        tta: Boolean(p.tta),
        tiled: Boolean(p.tiled),
        clahe: Boolean(p.clahe),
        imageWidth: p.image_width || null,
        imageHeight: p.image_height || null
      },
      consistency: {
        runs: [estMax],
        clearRuns: [clear],
        unclearRuns: [unclear],
        clearMedian: clear,
        unclearMedian: unclear,
        median: estMax,
        min: estMax,
        max: estMax,
        stdDev: 0,
        agreementScore: 1,
        lowConfidence: uncertainty === 'HIGH',
        apiCallsUsed: 1 + (llmNarrative ? 1 : 0)
      },
      descriptionValidation: {
        validatedByTemplate: !check.valid,
        rejectedUnexpectedNumbers: check.valid ? [] : check.unexpectedNumbers
      },
      _meta: {
        provider: 'vision-service',
        model: p.detector || 'yolov8s',
        processingTimeMs: Date.now() - startedAt
      }
    };

    const shouldCompareWithLlm =
      Boolean(options.llmResult) ||
      Boolean(options.compareWithLlm) ||
      String(process.env.LOG_DETECTOR_LLM_DISAGREEMENT || '').toLowerCase() === 'true';

    if (shouldCompareWithLlm) {
      let llmBaseline = options.llmResult || null;
      if (!llmBaseline) {
        try {
          const singleLlmRun = await analyzeFallback(imagePath);
          llmBaseline = {
            clearCount: singleLlmRun.clearCount,
            unclearCount: singleLlmRun.unclearCount
          };
        } catch (compErr) {
          logger.warn('Detector vs LLM comparison skipped because fallback failed:', compErr.message);
        }
      }
      if (llmBaseline) {
        return reconcileDetectorAndLlmResults(detectorResult, llmBaseline, logger);
      }
    }

    return detectorResult;
  }

  // MODE B: Labelled LLM Self-Consistency Fallback (runs N=3 in PARALLEL by default)
  const runCount = getConsistencyRunCount();
  const runResults = await Promise.all(
    Array.from({ length: runCount }, () => analyzeFallback(imagePath))
  );

  const clearRaw = runResults.map((r) => Number(r.clearCount) || 0);
  const unclearRaw = runResults.map((r) => Number(r.unclearCount) || 0);
  const totalRaw = runResults.map((r) => (Number(r.clearCount) || 0) + (Number(r.unclearCount) || 0));

  const clearStats = summarizeRuns(clearRaw);
  const unclearStats = summarizeRuns(unclearRaw);
  const totalStats = summarizeRuns(totalRaw);

  // Median of clearCount and unclearCount computed separately
  const clear = Math.round(clearStats.median);
  const unclear = Math.round(unclearStats.median);
  const estMin = clear;
  const estMax = clear + unclear;

  // Choose representative run closest to (clearMedian, unclearMedian)
  let representative = runResults[0];
  let bestDist = Infinity;
  for (const r of runResults) {
    const dist =
      Math.abs((Number(r.clearCount) || 0) - clearStats.median) +
      Math.abs((Number(r.unclearCount) || 0) - unclearStats.median);
    if (dist < bestDist) {
      bestDist = dist;
      representative = r;
    }
  }

  const lowConfidence = totalStats.lowConfidence || clearStats.lowConfidence || unclearStats.lowConfidence;
  // LLM boxless counts never claim LOW uncertainty because small background figures can be missed
  const uncertainty = lowConfidence ? 'HIGH' : 'MEDIUM';
  const uncertaintyReasons = [];
  if (lowConfidence) {
    uncertaintyReasons.push(
      `Self-consistency spread is large across ${totalStats.count} runs (total min=${totalStats.min}, max=${totalStats.max}, std=${totalStats.stdDev}).`
    );
  }
  if (detectorError) {
    uncertaintyReasons.push(`Python YOLOv8 detector unavailable (${detectorError}); Estimated by AI vision model, may vary.`);
  } else {
    uncertaintyReasons.push('Estimated by AI vision model, may vary (no bounding-box object detector active).');
  }

  const hasDistress = runResults.some((r) =>
    Array.isArray(r.people) && r.people.some((p) => p.status === 'attention' || p.status === 'elevated')
  );

  const priority = computeThermalPriority({
    clear,
    unclear,
    estimatedMin: estMin,
    estimatedMax: estMax,
    uncertainty,
    hasDistress
  });

  // Never display LLM-invented probabilities or fake temperatures for non-radiometric uploads
  const sanitizedPeople = (representative.people || []).map((person, index) => {
    const visibility = normalizeBoxTier(person.visibility || person.tier);
    const reasonText = person.reason || person.explanation || 'AI vision estimate (no calibrated bounding box).';
    return {
      id: person.id || index + 1,
      visibility,
      tier: visibility,
      reason: reasonText,
      temperature: null,
      temperatureAvailable: false,
      status: person.status || 'unknown',
      confidence: null,
      scoreIsDetectorProbability: false,
      bodyRegion: person.bodyRegion || 'visible silhouette',
      explanation: reasonText
    };
  });

  const summaryInput = {
    clear,
    unclear,
    confirmed: clear,
    possible: unclear,
    estimated_min: estMin,
    estimated_max: estMax,
    uncertainty,
    detector: 'llm-median-fallback',
    detectorMode: 'llm_vision_median_fallback',
    radiometric: false
  };

  const numberCheck = validateDescriptionNumbers(representative.aiExplanation, summaryInput);
  const safeFallbackSummary = buildDeterministicThermalSummary(summaryInput);
  const aiExplanation = numberCheck.valid ? representative.aiExplanation : safeFallbackSummary;

  return {
    peopleDetected: estMax,
    people: sanitizedPeople,
    overallStatus: uncertainty === 'HIGH' ? 'low_confidence_verify' : 'estimated_verify',
    riskLevel: priority,
    confidenceScore: null, // Explicitly withhold LLM-invented probabilities
    aiExplanation,
    recommendations: representative.recommendations?.length
      ? representative.recommendations
      : ['Unclear detections need manual verification before dispatching rescue.'],
    radiometric: false,
    detectorMode: 'llm_vision_median_fallback',
    isBaseline: false,
    isEstimatedByLlm: true,
    isMocked: false,
    peopleSummary: {
      clear,
      unclear,
      confirmed: clear,
      possible: unclear,
      estimated_min: estMin,
      estimated_max: estMax,
      runsTotalMin: totalStats.min,
      runsTotalMax: totalStats.max,
      boxes: [],
      uncertainty,
      uncertaintyReasons,
      detector: 'llm-median-fallback',
      tta: false,
      tiled: false,
      clahe: false,
      imageWidth: null,
      imageHeight: null
    },
    consistency: {
      runs: totalStats.runs,
      clearRuns: clearStats.runs,
      unclearRuns: unclearStats.runs,
      clearMedian: clearStats.median,
      unclearMedian: unclearStats.median,
      median: totalStats.median,
      min: totalStats.min,
      max: totalStats.max,
      stdDev: totalStats.stdDev,
      agreementScore: totalStats.agreementScore,
      lowConfidence,
      apiCallsUsed: totalStats.count
    },
    descriptionValidation: {
      validatedByTemplate: !numberCheck.valid,
      rejectedUnexpectedNumbers: numberCheck.valid ? [] : numberCheck.unexpectedNumbers
    },
    _meta: {
      provider: representative._meta?.provider || 'gemini',
      model: `${representative._meta?.model || 'gemini'} (N=${totalStats.count} median fallback)`,
      processingTimeMs: Date.now() - startedAt
    }
  };
}

module.exports = {
  getConsistencyRunCount,
  analyzeThermalPipeline,
  callPythonDetector,
  summarizeDetectorOutputWithLlm,
  reconcileDetectorAndLlmResults,
  normalizeBoxTier
};
