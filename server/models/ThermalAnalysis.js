const mongoose = require('mongoose');
const { generateAnalysisId } = require('../utils/analysisSerializer');

const PersonSchema = new mongoose.Schema(
  {
    id: { type: Number, required: true },
    temperature: { type: Number, default: null },
    temperatureAvailable: { type: Boolean, default: false },
    status: {
      type: String,
      enum: ['normal', 'elevated', 'attention', 'unknown', 'detected', 'possible', 'manual'],
      default: 'unknown'
    },
    confidence: { type: Number, default: null },
    scoreIsDetectorProbability: { type: Boolean, default: false },
    visibility: { type: String, enum: ['clear', 'unclear', null], default: null },
    reason: { type: String, default: '' },
    tier: { type: String, enum: ['clear', 'unclear', 'manual', 'confirmed', 'possible', null], default: null },
    bbox: { type: [Number], default: undefined },
    bboxNorm: { type: [Number], default: undefined },
    bodyRegion: { type: String, required: true },
    explanation: { type: String, required: true }
  },
  { _id: false }
);

const DetectionBoxSchema = new mongoose.Schema(
  {
    bbox: { type: [Number], default: [] },
    bbox_norm: { type: [Number], default: [] },
    score: { type: Number, default: null },
    tier: { type: String, enum: ['clear', 'unclear', 'manual', 'confirmed', 'possible'], required: true },
    tier_reason: { type: String, default: '' },
    area_ratio: { type: Number, default: null },
    height_ratio: { type: Number, default: null },
    max_neighbour_iou: { type: Number, default: null }
  },
  { _id: false }
);

const ThermalAnalysisSchema = new mongoose.Schema(
  {
    analysisId: {
      type: String,
      unique: true,
      sparse: true,
      index: true,
      default: () => generateAnalysisId('THM')
    },
    analysisType: { type: String, default: 'thermal' },
    version: { type: Number, default: 1 },
    imagePath: { type: String, required: true },
    processedImagePath: { type: String, default: null },
    peopleDetected: { type: Number, required: true, default: 0 },
    people: [PersonSchema],
    overallStatus: { type: String, default: 'normal' },
    riskLevel: {
      type: String,
      enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL', 'UNKNOWN'],
      default: 'MEDIUM'
    },
    confidenceScore: { type: Number, default: null },
    aiExplanation: { type: String },
    recommendations: { type: [String], default: [] },
    detectorMode: {
      type: String,
      enum: ['trained_detector', 'llm_vision_median_fallback'],
      default: 'llm_vision_median_fallback'
    },
    isBaseline: { type: Boolean, default: false },
    isEstimatedByLlm: { type: Boolean, default: true },
    isMocked: { type: Boolean, default: false },
    radiometric: { type: Boolean, default: false },
    peopleSummary: {
      clear: { type: Number, default: 0 },
      unclear: { type: Number, default: 0 },
      confirmed: { type: Number, default: 0 },
      possible: { type: Number, default: 0 },
      estimated_min: { type: Number, default: 0 },
      estimated_max: { type: Number, default: 0 },
      runsTotalMin: { type: Number, default: null },
      runsTotalMax: { type: Number, default: null },
      boxes: [DetectionBoxSchema],
      uncertainty: { type: String, enum: ['LOW', 'MEDIUM', 'HIGH'], default: 'MEDIUM' },
      uncertaintyReasons: { type: [String], default: [] },
      detector: { type: String, default: 'llm-median-fallback' },
      tta: { type: Boolean, default: false },
      tiled: { type: Boolean, default: false },
      clahe: { type: Boolean, default: false },
      imageWidth: { type: Number, default: null },
      imageHeight: { type: Number, default: null }
    },
    consistency: {
      runs: { type: [Number], default: [] },
      clearRuns: { type: [Number], default: [] },
      unclearRuns: { type: [Number], default: [] },
      clearMedian: { type: Number, default: null },
      unclearMedian: { type: Number, default: null },
      median: { type: Number, default: null },
      min: { type: Number, default: null },
      max: { type: Number, default: null },
      stdDev: { type: Number, default: null },
      agreementScore: { type: Number, default: null },
      lowConfidence: { type: Boolean, default: false },
      apiCallsUsed: { type: Number, default: 1 }
    },
    pathComparison: {
      compared: { type: Boolean, default: false },
      agreed: { type: Boolean, default: true },
      winner: { type: String, default: 'detector' },
      detectorCounts: {
        clear: { type: Number, default: null },
        unclear: { type: Number, default: null },
        total: { type: Number, default: null }
      },
      llmCounts: {
        clear: { type: Number, default: null },
        unclear: { type: Number, default: null },
        total: { type: Number, default: null }
      },
      diff: {
        clear: { type: Number, default: 0 },
        unclear: { type: Number, default: 0 },
        total: { type: Number, default: 0 }
      },
      logged: { type: Boolean, default: false }
    },
    descriptionValidation: {
      validatedByTemplate: { type: Boolean, default: false },
      rejectedUnexpectedNumbers: { type: [String], default: [] }
    },
    humanReview: {
      reviewed: { type: Boolean, default: false },
      reviewedAt: { type: Date, default: null },
      clear: { type: Number, default: null },
      unclear: { type: Number, default: null },
      confirmed: { type: Number, default: null },
      possible: { type: Number, default: null },
      estimated_min: { type: Number, default: null },
      estimated_max: { type: Number, default: null },
      boxes: [DetectionBoxSchema],
      notes: { type: String, default: '' }
    },
    status: {
      type: String,
      enum: ['COMPLETED', 'FAILED'],
      default: 'COMPLETED'
    },
    requestHash: { type: String, index: true },
    idempotencyKey: { type: String, index: true, sparse: true },
    metadata: {
      provider: { type: String },
      model: { type: String },
      processingTimeMs: { type: Number },
      cacheVersion: { type: String },
      originalFilename: { type: String },
      fileSizeBytes: { type: Number },
      mimeType: { type: String }
    }
  },
  {
    timestamps: true
  }
);

ThermalAnalysisSchema.index({ createdAt: -1 });

module.exports = mongoose.model('ThermalAnalysis', ThermalAnalysisSchema);
