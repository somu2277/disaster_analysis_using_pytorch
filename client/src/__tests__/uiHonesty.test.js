import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  VISIBILITY_DEFINITIONS,
  formatPeopleHeadline,
  getEffectiveThermalSummary,
  getTemperatureDisplay,
  getUncertaintyWarning,
  formatBoxConfidence,
  getDetectorSourceLabel
} from '../utils/thermalDisplay.js';

test('UI headline renders Clearly visible, Unclear / partly visible, and Estimated total range — never a single number without unclear count', () => {
  const summary = getEffectiveThermalSummary({
    peopleSummary: {
      clear: 4,
      unclear: 9,
      estimated_min: 4,
      estimated_max: 13,
      uncertainty: 'HIGH',
      detector: 'yolov8s-1234abcd',
      boxes: []
    },
    detectorMode: 'trained_detector',
    isEstimatedByLlm: false
  });

  const headline = formatPeopleHeadline(summary);
  assert.equal(headline, 'Clearly visible: 4   |   Unclear / partly visible: 9   |   Estimated total: 4 to 13');
  assert.match(headline, /Clearly visible:\s*4/);
  assert.match(headline, /Unclear \/ partly visible:\s*9/);
  assert.match(headline, /Estimated total:\s*4 to 13/);

  // Null/empty and legacy peopleDetected-only records also include the unclear count (never a bare single count)
  assert.match(formatPeopleHeadline(null), /Unclear \/ partly visible:\s*0/);
  const legacyHeadline = formatPeopleHeadline(getEffectiveThermalSummary({ peopleDetected: 6 }));
  assert.match(legacyHeadline, /Clearly visible:\s*0/);
  assert.match(legacyHeadline, /Unclear \/ partly visible:\s*6/);
  assert.match(legacyHeadline, /Estimated total:\s*0 to 6/);

  assert.equal(
    getUncertaintyWarning(summary.uncertainty, summary.unclear),
    'Unclear detections need manual verification before dispatching rescue'
  );
  assert.equal(
    getDetectorSourceLabel({
      detectorMode: 'trained_detector',
      isBaseline: true,
      peopleSummary: { detector: 'baseline-yolov8s-1234' }
    }),
    'Detector: baseline-yolov8s-1234 (COCO baseline)'
  );
});

test('UI hides fake LLM confidence scores (shows AI estimate) and keeps temperature honest', () => {
  const llmFallbackRecord = {
    detectorMode: 'llm_vision_median_fallback',
    isEstimatedByLlm: true,
    radiometric: false,
    temperatureSummary: { available: false }
  };

  assert.equal(getTemperatureDisplay(llmFallbackRecord).text, 'Not measurable from this image');
  assert.equal(formatBoxConfidence({ score: 0.95, tier: 'clear' }, llmFallbackRecord), 'AI estimate');
  assert.equal(formatBoxConfidence({ score: 0.72, tier: 'clear' }, { detectorMode: 'trained_detector' }), '72%');
  assert.equal(getDetectorSourceLabel(llmFallbackRecord), 'Estimated by AI vision model, may vary (llm-median-fallback)');
});

test('RecentAnalysisTable never falls back to single "X people detected" text without unclear count', () => {
  const recentTableSource = fs.readFileSync(
    new URL('../components/shared/RecentAnalysisTable.jsx', import.meta.url),
    'utf8'
  );
  assert.equal(recentTableSource.includes('people detected'), false);
  assert.match(recentTableSource, /formatPeopleHeadline/);
});

test('Human-reviewed counts supersede automated AI counts while preserving clear and unclear totals', () => {
  const reviewedRecord = {
    peopleSummary: { clear: 4, unclear: 9, estimated_min: 4, estimated_max: 13, uncertainty: 'HIGH', boxes: [] },
    humanReview: { reviewed: true, clear: 11, unclear: 2, estimated_min: 11, estimated_max: 13, boxes: [] }
  };

  const summary = getEffectiveThermalSummary(reviewedRecord);
  assert.equal(summary.humanReviewed, true);
  assert.equal(
    formatPeopleHeadline(summary),
    'Clearly visible: 11   |   Unclear / partly visible: 2   |   Estimated total: 11 to 13'
  );
  assert.match(VISIBILITY_DEFINITIONS.clear.summary, /CLEAR_THRESHOLD/);
  assert.match(VISIBILITY_DEFINITIONS.unclear.summary, /UNCLEAR_THRESHOLD/);
});
