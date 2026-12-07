const fs = require('fs');
const path = require('path');

const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_VISION_MODEL = process.env.GROQ_VISION_MODEL || 'qwen/qwen3.8-27b';
const GROQ_TIMEOUT_MS = 45000;
const GROQ_MAX_BASE64_BYTES = 4 * 1024 * 1024;
const DETERMINISTIC_SEED = 42;
const DETERMINISTIC_CACHE_VERSION = 'v4-clear-unclear';

const MIME_TYPES = {
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg'
};

/**
 * Resolve an image MIME type from a file path extension.
 */
function getMimeType(filePath) {
  const ext = path.extname(filePath || '').toLowerCase();
  return MIME_TYPES[ext] || 'image/jpeg';
}

/**
 * Read a local image file and return base64 data along with its MIME type.
 */
function readImageBase64(filePath) {
  const data = fs.readFileSync(filePath).toString('base64');
  const mimeType = getMimeType(filePath);
  return { data, mimeType };
}

/**
 * Format a local image file as a Gemini inlineData part.
 */
function toGeminiPart(filePath) {
  const { data, mimeType } = readImageBase64(filePath);
  return {
    inlineData: { data, mimeType }
  };
}

/**
 * Format a local image file as a base64 data URL part for Groq Vision.
 */
function toGroqImagePart(filePath) {
  const { data, mimeType } = readImageBase64(filePath);
  return {
    type: 'image_url',
    image_url: {
      url: `data:${mimeType};base64,${data}`
    }
  };
}

/**
 * Parse a JSON response string, stripping optional reasoning blocks or markdown fences.
 */
function parseJsonResponse(rawText) {
  if (typeof rawText !== 'string') {
    return rawText;
  }

  const cleaned = rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  return JSON.parse(cleaned);
}

/**
 * Parse a finite number, returning null for null/undefined/empty/non-finite inputs.
 */
function parseFiniteNumber(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/**
 * Clamp a numeric value within [min, max], returning fallback if missing or non-finite.
 */
function clampNumber(value, min, max, fallback) {
  const num = parseFiniteNumber(value);
  if (num === null) {
    return fallback;
  }
  return Math.min(Math.max(num, min), max);
}

/**
 * Normalize confidence scores into [0, 1], scaling percentage values (> 1) down.
 */
function normalizeConfidence(value, fallback = 0.5) {
  const num = parseFiniteNumber(value);
  if (num === null) {
    return fallback;
  }
  const scaled = num > 1 ? num / 100 : num;
  return Math.min(Math.max(scaled, 0), 1);
}

/**
 * Coerce a numeric value to a non-negative integer.
 */
function toNonNegativeInt(value, fallback = 0) {
  const num = parseFiniteNumber(value);
  if (num === null) {
    return fallback;
  }
  return Math.max(0, Math.trunc(num));
}

/**
 * Ensure a string value is non-empty for Mongoose required string fields.
 */
function toNonEmptyString(value, fallback) {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }
  return fallback;
}

/**
 * Normalize an array of non-empty recommendation strings.
 */
function normalizeStringList(items, limit = 6) {
  if (!Array.isArray(items)) {
    return [];
  }
  return items
    .map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
    .filter((entry) => entry.length > 0)
    .slice(0, limit);
}

/**
 * Build an error annotated with whether a fallback format retry should proceed.
 */
function buildGroqError(message, retriable = false) {
  const err = new Error(message);
  err.retriable = retriable;
  return err;
}

/**
 * Invoke Groq's OpenAI-compatible Chat Completions endpoint with multimodal images.
 */
async function callGroqVision({ prompt, images, schemaName, jsonSchema }) {
  const groqApiKey = process.env.GROQ_API_KEY;
  if (!groqApiKey) {
    throw new Error('GROQ_API_KEY is not configured in environment variables.');
  }

  const userContent = [{ type: 'text', text: prompt }];
  let oversizedImage = false;

  for (const image of images) {
    if (image.label) {
      userContent.push({ type: 'text', text: image.label });
    }
    const imagePart = toGroqImagePart(image.filePath);
    if (Buffer.byteLength(imagePart.image_url.url, 'utf8') > GROQ_MAX_BASE64_BYTES) {
      oversizedImage = true;
    }
    userContent.push(imagePart);
  }

  const messages = [
    {
      role: 'system',
      content:
        'You are a precise disaster-intelligence computer vision assistant. ' +
        'Respond with a single valid JSON object matching this schema:\n' +
        JSON.stringify(jsonSchema)
    },
    {
      role: 'user',
      content: userContent
    }
  ];

  // Try strict schema decoding first; retry once with json_object if a model rejects strict constraints.
  const attempts = [
    {
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: schemaName,
          strict: true,
          schema: jsonSchema
        }
      },
      includeReasoningEffort: GROQ_VISION_MODEL.includes('qwen3')
    },
    {
      response_format: { type: 'json_object' },
      includeReasoningEffort: false
    }
  ];

  let lastError = null;

  for (let i = 0; i < attempts.length; i += 1) {
    const attempt = attempts[i];
    const body = {
      model: GROQ_VISION_MODEL,
      messages,
      temperature: 0,
      top_p: 1,
      max_tokens: 4096,
      response_format: attempt.response_format
    };

    if (attempt.includeReasoningEffort) {
      body.reasoning_effort = 'none';
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GROQ_TIMEOUT_MS);

    try {
      const response = await fetch(GROQ_API_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${groqApiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body),
        signal: controller.signal
      });

      const rawText = await response.text();
      let payload = null;
      try {
        payload = JSON.parse(rawText);
      } catch {
        payload = null;
      }

      if (!response.ok) {
        const apiMessage = payload?.error?.message || rawText || `HTTP ${response.status}`;
        const sizeNote = oversizedImage && (response.status === 400 || response.status === 413)
          ? ' (image base64 exceeds Groq 4MB limit; try a smaller/compressed image)'
          : '';
        // Only retry with json_object if strict json_schema (attempt 0) hit a 400 validation error and image size is valid.
        const canRetrySchema = response.status === 400 && i === 0 && !oversizedImage;
        throw buildGroqError(`Groq API error (${response.status}): ${apiMessage}${sizeNote}`, canRetrySchema);
      }

      const content = payload?.choices?.[0]?.message?.content;
      if (!content) {
        throw buildGroqError('Groq returned an empty completion response.', i === 0);
      }

      return parseJsonResponse(content);
    } catch (error) {
      lastError = error.name === 'AbortError'
        ? buildGroqError(`Groq API request timed out after ${GROQ_TIMEOUT_MS / 1000}s`, false)
        : error;

      const isJsonSyntaxError = error instanceof SyntaxError;
      if ((lastError.retriable || isJsonSyntaxError) && i < attempts.length - 1) {
        console.warn('Groq attempt failed, retrying with json_object:', lastError.message);
        continue;
      }

      throw lastError;
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError || new Error('Groq vision fallback failed.');
}

/**
 * Execute primary Gemini analysis and transparently fall back to Groq Vision on failure.
 */
async function runWithGeminiFallback({ runGemini, groqOptions, normalize, label }) {
  const startedAt = Date.now();
  let geminiError = null;

  if (process.env.GEMINI_API_KEY) {
    try {
      const geminiOutput = await runGemini();
      const data = geminiOutput && geminiOutput.data !== undefined ? geminiOutput.data : geminiOutput;
      const model = (geminiOutput && geminiOutput.model) || process.env.GEMINI_MODEL || 'gemini-2.5-flash';
      return normalize(data, {
        provider: 'gemini',
        model,
        processingTimeMs: Date.now() - startedAt
      });
    } catch (error) {
      geminiError = error;
      console.warn(`Gemini ${label} failed, falling back to Groq:`, error.message);
    }
  } else {
    console.warn(`GEMINI_API_KEY missing for ${label}, using Groq fallback.`);
  }

  try {
    const groqResult = await callGroqVision(groqOptions);
    return normalize(groqResult, {
      provider: 'groq',
      model: GROQ_VISION_MODEL,
      processingTimeMs: Date.now() - startedAt
    });
  } catch (groqError) {
    console.error(`Groq fallback ${label} failed:`, groqError.message);
    if (geminiError) {
      throw new Error(
        `AI ${label} failed on both Gemini (${geminiError.message}) and Groq fallback (${groqError.message}).`
      );
    }
    throw groqError;
  }
}

module.exports = {
  DETERMINISTIC_SEED,
  DETERMINISTIC_CACHE_VERSION,
  toGeminiPart,
  parseJsonResponse,
  clampNumber,
  normalizeConfidence,
  toNonNegativeInt,
  toNonEmptyString,
  normalizeStringList,
  callGroqVision,
  runWithGeminiFallback
};
