const { GoogleGenAI, Type } = require('@google/genai');
const {
  DETERMINISTIC_SEED,
  toGeminiPart,
  parseJsonResponse,
  toNonNegativeInt,
  toNonEmptyString,
  normalizeStringList,
  runWithGeminiFallback
} = require('./groqFallbackService');

const VALID_PERSON_STATUSES = new Set(['normal', 'elevated', 'attention', 'unknown']);
const VALID_VISIBILITIES = new Set(['clear', 'unclear']);
const VALID_RISK_LEVELS = new Set(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL', 'UNKNOWN']);

const THERMAL_PROMPT = `Analyze this thermal image for disaster intelligence.
Your task:
1. Determine if humans are present. Scan systematically from foreground/left to right and across the background.
2. Count a person as clear only if their full body shape is distinguishable. Count every other possible person as unclear. Do not skip small or overlapping people.
3. Return exact integer counts:
   - clearCount: number of people in the "people" list with visibility "clear"
   - unclearCount: number of people in the "people" list with visibility "unclear"
4. In the "people" array, list EVERY counted individual (both "clear" and "unclear") with:
   - id (1-based integer)
   - visibility ("clear" or "unclear")
   - reason (short visual reason why the person is clear or unclear, e.g. "full foreground silhouette", "small distant figure", "partially cut off at edge", or "overlaps neighbouring person")
   - bodyRegion (visible region, e.g. "full body", "upper torso/head", "blurred distant figure")
   - status: normal, elevated, attention, or unknown
   - temperatureAvailable and temperature: ONLY if explicit radiometric temperature measurements/scale exist in the image. On colorized screenshots set temperatureAvailable to false and temperature to null.
5. Your clearCount MUST equal the exact count of "clear" entries in people, and unclearCount MUST equal the exact count of "unclear" entries in people.
6. Provide an overallStatus, riskLevel (LOW, MEDIUM, HIGH, CRITICAL, or UNKNOWN), a concise aiExplanation, and up to 4 operational recommendations grounded in the visual findings.`;

const thermalSchema = {
  type: Type.OBJECT,
  properties: {
    clearCount: { type: Type.INTEGER },
    unclearCount: { type: Type.INTEGER },
    people: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.INTEGER },
          visibility: { type: Type.STRING, enum: ['clear', 'unclear'] },
          reason: { type: Type.STRING },
          temperature: { type: Type.NUMBER, nullable: true },
          temperatureAvailable: { type: Type.BOOLEAN },
          status: { type: Type.STRING, enum: ['normal', 'elevated', 'attention', 'unknown'] },
          bodyRegion: { type: Type.STRING }
        },
        required: ['id', 'visibility', 'reason', 'temperatureAvailable', 'status', 'bodyRegion']
      }
    },
    overallStatus: { type: Type.STRING },
    riskLevel: { type: Type.STRING, enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL', 'UNKNOWN'] },
    aiExplanation: { type: Type.STRING },
    recommendations: {
      type: Type.ARRAY,
      items: { type: Type.STRING }
    }
  },
  required: ['clearCount', 'unclearCount', 'people', 'overallStatus', 'riskLevel', 'aiExplanation', 'recommendations']
};

const thermalGroqJsonSchema = {
  type: 'object',
  properties: {
    clearCount: { type: 'integer' },
    unclearCount: { type: 'integer' },
    people: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          visibility: { type: 'string', enum: ['clear', 'unclear'] },
          reason: { type: 'string' },
          temperature: { type: ['number', 'null'] },
          temperatureAvailable: { type: 'boolean' },
          status: { type: 'string', enum: ['normal', 'elevated', 'attention', 'unknown'] },
          bodyRegion: { type: 'string' }
        },
        required: [
          'id',
          'visibility',
          'reason',
          'temperature',
          'temperatureAvailable',
          'status',
          'bodyRegion'
        ],
        additionalProperties: false
      }
    },
    overallStatus: { type: 'string' },
    riskLevel: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL', 'UNKNOWN'] },
    aiExplanation: { type: 'string' },
    recommendations: {
      type: 'array',
      items: { type: 'string' }
    }
  },
  required: ['clearCount', 'unclearCount', 'people', 'overallStatus', 'riskLevel', 'aiExplanation', 'recommendations'],
  additionalProperties: false
};

/**
 * Derive fallback risk level from person statuses when model omits riskLevel.
 */
function inferThermalRisk(people, overallStatus) {
  if (people.some((p) => p.status === 'attention')) return 'HIGH';
  if (people.some((p) => p.status === 'elevated')) return 'MEDIUM';
  const normalized = (overallStatus || '').trim().toLowerCase();
  if (normalized === 'attention' || normalized === 'critical') return 'HIGH';
  if (normalized === 'elevated') return 'MEDIUM';
  if (normalized === 'unknown') return 'UNKNOWN';
  return 'LOW';
}

/**
 * Normalize and strictly validate AI thermal fallback output.
 * Rejects any output where clearCount/unclearCount do not match the person list breakdown.
 */
function normalizeThermalResult(raw, meta = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Thermal LLM schema error: response must be a JSON object.');
  }

  const clearCount = raw.clearCount;
  const unclearCount = raw.unclearCount;
  if (!Number.isInteger(clearCount) || clearCount < 0) {
    throw new Error(`Thermal LLM schema error: clearCount must be a non-negative integer (got ${clearCount}).`);
  }
  if (!Number.isInteger(unclearCount) || unclearCount < 0) {
    throw new Error(`Thermal LLM schema error: unclearCount must be a non-negative integer (got ${unclearCount}).`);
  }
  if (!Array.isArray(raw.people)) {
    throw new Error('Thermal LLM schema error: people must be an array matching clearCount + unclearCount.');
  }

  let actualClear = 0;
  let actualUnclear = 0;

  const people = raw.people.map((person, index) => {
    const item = person && typeof person === 'object' ? person : null;
    if (!item) {
      throw new Error(`Thermal LLM schema error: people[${index}] must be an object.`);
    }

    const visibility = typeof item.visibility === 'string' ? item.visibility.trim().toLowerCase() : '';
    if (!VALID_VISIBILITIES.has(visibility)) {
      throw new Error(
        `Thermal LLM schema error: people[${index}].visibility must be "clear" or "unclear" (got "${item.visibility}").`
      );
    }

    if (visibility === 'clear') actualClear += 1;
    else actualUnclear += 1;

    const reason = typeof item.reason === 'string' ? item.reason.trim() : '';
    if (!reason) {
      throw new Error(`Thermal LLM schema error: people[${index}].reason must be a non-empty string.`);
    }

    const parsedTemp = Number(item.temperature);
    const hasTemp =
      Boolean(item.temperatureAvailable) &&
      item.temperature !== null &&
      item.temperature !== undefined &&
      Number.isFinite(parsedTemp);

    const rawStatus = typeof item.status === 'string' ? item.status.trim().toLowerCase() : 'unknown';
    const status = VALID_PERSON_STATUSES.has(rawStatus) ? rawStatus : 'unknown';

    return {
      id: toNonNegativeInt(item.id, index + 1) || index + 1,
      visibility,
      tier: visibility,
      reason,
      temperature: hasTemp ? parsedTemp : null,
      temperatureAvailable: hasTemp,
      status,
      confidence: null,
      scoreIsDetectorProbability: false,
      bodyRegion: toNonEmptyString(item.bodyRegion, visibility === 'clear' ? 'full body' : 'partial silhouette'),
      explanation: reason
    };
  });

  if (actualClear !== clearCount || actualUnclear !== unclearCount || people.length !== clearCount + unclearCount) {
    throw new Error(
      `Thermal LLM schema mismatch: clearCount=${clearCount} (list has ${actualClear}), unclearCount=${unclearCount} (list has ${actualUnclear}), total=${people.length}.`
    );
  }

  const overallStatus = toNonEmptyString(
    raw.overallStatus,
    people.some((p) => p.status === 'attention' || p.status === 'elevated') ? 'attention' : 'normal'
  );
  const rawRisk = typeof raw.riskLevel === 'string' ? raw.riskLevel.trim().toUpperCase() : '';
  const riskLevel = VALID_RISK_LEVELS.has(rawRisk) ? rawRisk : inferThermalRisk(people, overallStatus);

  return {
    clearCount,
    unclearCount,
    peopleDetected: clearCount + unclearCount,
    people,
    overallStatus,
    riskLevel,
    confidenceScore: null,
    aiExplanation: toNonEmptyString(raw.aiExplanation, 'Thermal image analysis completed.'),
    recommendations: normalizeStringList(raw.recommendations, 5),
    _meta: {
      provider: meta.provider || 'unknown',
      model: meta.model || 'unknown',
      processingTimeMs: meta.processingTimeMs || 0
    }
  };
}

exports.analyzeThermal = async (imagePath) => {
  return runWithGeminiFallback({
    label: 'thermal analysis',
    runGemini: async () => {
      const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
      const imagePart = toGeminiPart(imagePath);

      const response = await ai.models.generateContent({
        model,
        contents: [THERMAL_PROMPT, imagePart],
        config: {
          temperature: 0,
          topP: 1,
          seed: DETERMINISTIC_SEED,
          responseMimeType: 'application/json',
          responseSchema: thermalSchema
        }
      });

      return {
        model,
        data: parseJsonResponse(response.text)
      };
    },
    groqOptions: {
      prompt: THERMAL_PROMPT,
      images: [{ filePath: imagePath }],
      schemaName: 'thermal_analysis',
      jsonSchema: thermalGroqJsonSchema
    },
    normalize: normalizeThermalResult
  });
};

exports.normalizeThermalResult = normalizeThermalResult;
exports.THERMAL_PROMPT = THERMAL_PROMPT;
exports.thermalSchema = thermalSchema;
exports.thermalGroqJsonSchema = thermalGroqJsonSchema;
