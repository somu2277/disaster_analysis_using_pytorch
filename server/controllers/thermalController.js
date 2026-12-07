const ThermalAnalysis = require('../models/ThermalAnalysis');
const { analyzeThermalPipeline } = require('../services/thermalDetectorService');
const { DETERMINISTIC_CACHE_VERSION } = require('../services/groqFallbackService');
const { computeThermalPriority } = require('../utils/priorityRules');
const { serializeThermalRecord } = require('../utils/analysisSerializer');
const { findRecordByIdOrAnalysisId, computeFilesHash, cleanupFiles } = require('../utils/analysisLookup');
const { saveFilesToDb, deleteStoredImages } = require('../utils/imageStorage');
const { createAnalysisJob, updateAnalysisJob, getAnalysisJob } = require('../utils/analysisJobs');

/**
 * Shared pipeline execution + MongoDB image/record persistence used by both sync and async job flows.
 */
async function executeAndPersistThermalAnalysis({ file, uploadedPath, requestHash, idempotencyKey, nextVersion }) {
  let persistedFilenames = [];
  try {
    const prediction = await analyzeThermalPipeline(uploadedPath);
    persistedFilenames = await saveFilesToDb([file]);
    const relativeImagePath = `uploads/${file.filename}`;

    const analysis = new ThermalAnalysis({
      version: nextVersion,
      imagePath: relativeImagePath,
      peopleDetected: prediction.peopleDetected,
      people: prediction.people,
      overallStatus: prediction.overallStatus,
      riskLevel: prediction.riskLevel,
      confidenceScore: prediction.confidenceScore,
      aiExplanation: prediction.aiExplanation,
      recommendations: prediction.recommendations,
      detectorMode: prediction.detectorMode,
      isBaseline: prediction.isBaseline,
      isEstimatedByLlm: prediction.isEstimatedByLlm,
      isMocked: prediction.isMocked,
      radiometric: prediction.radiometric,
      peopleSummary: prediction.peopleSummary,
      consistency: prediction.consistency,
      pathComparison: prediction.pathComparison,
      descriptionValidation: prediction.descriptionValidation,
      status: 'COMPLETED',
      requestHash,
      idempotencyKey,
      metadata: {
        provider: prediction._meta?.provider,
        model: prediction._meta?.model,
        processingTimeMs: prediction._meta?.processingTimeMs,
        cacheVersion: DETERMINISTIC_CACHE_VERSION,
        originalFilename: file.originalname,
        fileSizeBytes: file.size,
        mimeType: file.mimetype
      }
    });

    const saved = await analysis.save();
    return serializeThermalRecord(saved, { cached: false });
  } catch (error) {
    await deleteStoredImages(persistedFilenames);
    cleanupFiles([uploadedPath]);
    throw error;
  }
}

exports.analyzeThermalImage = async (req, res, next) => {
  const uploadedPath = req.file ? req.file.path : null;

  try {
    if (!req.file) {
      return res.status(400).json({ message: 'Please upload a thermal image.' });
    }

    const forceReanalyze =
      String(req.query.forceReanalyze || req.body?.forceReanalyze || '').toLowerCase() === 'true';
    const isAsyncMode =
      String(req.query.async || req.body?.async || '').toLowerCase() === 'true';

    const idempotencyKey = (req.get('Idempotency-Key') || '').trim() || undefined;
    if (idempotencyKey && !forceReanalyze) {
      const existingByKey = await ThermalAnalysis.findOne({ idempotencyKey });
      if (existingByKey) {
        cleanupFiles([uploadedPath]);
        return res.status(200).json(serializeThermalRecord(existingByKey, { cached: true }));
      }
    }

    const requestHash = computeFilesHash([uploadedPath], `thermal|${DETERMINISTIC_CACHE_VERSION}`);

    // B1 / B8: Return cached prediction unless user clicked explicit "Re-analyze"
    if (!forceReanalyze) {
      const cachedMatch = await ThermalAnalysis.findOne({
        requestHash,
        status: 'COMPLETED'
      }).sort({ version: -1, createdAt: -1 });

      if (cachedMatch) {
        cleanupFiles([uploadedPath]);
        return res.status(200).json(serializeThermalRecord(cachedMatch, { cached: true }));
      }
    }

    const existingVersions = await ThermalAnalysis.countDocuments({ requestHash });
    const nextVersion = existingVersions + 1;

    // Async job-id + polling mode when request may exceed proxy ~20s window
    if (isAsyncMode) {
      const job = createAnalysisJob('thermal');
      updateAnalysisJob(job.jobId, { stage: 'analyzing' });

      executeAndPersistThermalAnalysis({
        file: req.file,
        uploadedPath,
        requestHash,
        idempotencyKey,
        nextVersion
      })
        .then((record) => {
          updateAnalysisJob(job.jobId, {
            status: 'completed',
            stage: 'completed',
            result: record
          });
        })
        .catch((err) => {
          console.error(`Async thermal job ${job.jobId} failed:`, err.message);
          updateAnalysisJob(job.jobId, {
            status: 'failed',
            stage: 'failed',
            error: err.message || 'Thermal analysis failed.'
          });
        });

      return res.status(202).json({
        async: true,
        jobId: job.jobId,
        status: job.status,
        pollUrl: `/api/thermal/jobs/${job.jobId}`
      });
    }

    const record = await executeAndPersistThermalAnalysis({
      file: req.file,
      uploadedPath,
      requestHash,
      idempotencyKey,
      nextVersion
    });
    return res.status(201).json(record);
  } catch (error) {
    cleanupFiles([uploadedPath]);
    return next(error);
  }
};

exports.getThermalJobStatus = async (req, res) => {
  const job = getAnalysisJob(req.params.jobId);
  if (!job) {
    return res.status(404).json({ message: 'Analysis job not found or expired.' });
  }
  return res.json(job);
};

exports.submitHumanReview = async (req, res, next) => {
  try {
    const { invalidId, record } = await findRecordByIdOrAnalysisId(ThermalAnalysis, req.params.id);
    if (invalidId) {
      return res.status(400).json({ message: 'Invalid thermal analysis ID format.' });
    }
    if (!record) {
      return res.status(404).json({ message: 'Thermal analysis not found.' });
    }

    const rawBoxes = Array.isArray(req.body?.boxes) ? req.body.boxes : [];
    const cleanedBoxes = rawBoxes
      .filter((b) => b && Array.isArray(b.bbox) && b.bbox.length === 4)
      .map((b) => {
        const rawTier = String(b.tier || '').trim().toLowerCase();
        const tier =
          rawTier === 'confirmed'
            ? 'clear'
            : rawTier === 'possible'
              ? 'unclear'
              : ['clear', 'unclear', 'manual'].includes(rawTier)
                ? rawTier
                : 'manual';
        return {
          bbox: b.bbox.map((v) => Number(v) || 0),
          bbox_norm: Array.isArray(b.bbox_norm) && b.bbox_norm.length === 4 ? b.bbox_norm.map((v) => Number(v) || 0) : [],
          score: typeof b.score === 'number' && Number.isFinite(b.score) ? b.score : null,
          tier,
          tier_reason: typeof b.tier_reason === 'string' ? b.tier_reason : '',
          area_ratio: typeof b.area_ratio === 'number' ? b.area_ratio : null,
          height_ratio: typeof b.height_ratio === 'number' ? b.height_ratio : null,
          max_neighbour_iou: typeof b.max_neighbour_iou === 'number' ? b.max_neighbour_iou : null
        };
      });

    const clear = cleanedBoxes.filter((b) => b.tier === 'clear' || b.tier === 'manual').length;
    const unclear = cleanedBoxes.filter((b) => b.tier === 'unclear').length;
    const estimatedMin = clear;
    const estimatedMax = clear + unclear;

    record.humanReview = {
      reviewed: true,
      reviewedAt: new Date(),
      clear,
      unclear,
      confirmed: clear,
      possible: unclear,
      estimated_min: estimatedMin,
      estimated_max: estimatedMax,
      boxes: cleanedBoxes,
      notes: typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 500) : ''
    };

    record.peopleDetected = estimatedMax;
    record.riskLevel = computeThermalPriority({
      clear,
      unclear,
      estimatedMin,
      estimatedMax,
      uncertainty: unclear >= 4 ? 'HIGH' : unclear >= 1 ? 'MEDIUM' : 'LOW'
    });

    const saved = await record.save();
    return res.json({
      success: true,
      record: serializeThermalRecord(saved)
    });
  } catch (error) {
    return next(error);
  }
};

exports.getLatest = async (req, res, next) => {
  try {
    const latest = await ThermalAnalysis.findOne({ status: { $ne: 'FAILED' } }).sort({ createdAt: -1 });
    return res.json({
      success: true,
      record: serializeThermalRecord(latest)
    });
  } catch (error) {
    return next(error);
  }
};

exports.getHistory = async (req, res, next) => {
  try {
    const history = await ThermalAnalysis.find().sort({ createdAt: -1 });
    return res.json(history.map((doc) => serializeThermalRecord(doc)));
  } catch (error) {
    return next(error);
  }
};

exports.getThermalAnalysisById = async (req, res, next) => {
  try {
    const { invalidId, record } = await findRecordByIdOrAnalysisId(ThermalAnalysis, req.params.id);
    if (invalidId) {
      return res.status(400).json({ message: 'Invalid thermal analysis ID format.' });
    }
    if (!record) {
      return res.status(404).json({ message: 'Thermal analysis not found.' });
    }
    return res.json(serializeThermalRecord(record));
  } catch (error) {
    return next(error);
  }
};
