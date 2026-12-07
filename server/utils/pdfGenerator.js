/**
 * Escape PDF literal string characters and strip unsupported non-ASCII glyphs.
 */
function sanitizePdfText(text) {
  return String(text || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/°/g, ' deg ')
    .replace(/[•·]/g, '-')
    .replace(/[–—]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

/**
 * Wrap a line of text into fixed-width segments for PDF rendering.
 */
function wrapLine(text, maxChars = 88) {
  const clean = String(text || '').trim();
  if (!clean) return [''];
  const words = clean.split(/\s+/);
  const lines = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Format a serialized analysis record into styled report lines.
 */
function buildReportLines(record) {
  const lines = [];
  const addHeading = (title) => {
    lines.push({ text: '', size: 10 });
    lines.push({ text: title.toUpperCase(), size: 11, bold: true });
    lines.push({ text: '--------------------------------------------------------------------------------', size: 9 });
  };
  const addField = (label, value) => {
    const wrapped = wrapLine(`${label}: ${value}`, 88);
    wrapped.forEach((line) => lines.push({ text: line, size: 10 }));
  };
  const addParagraph = (text) => {
    wrapLine(text, 88).forEach((line) => lines.push({ text: line, size: 10 }));
  };

  const isThermal = record.analysisType === 'thermal' || record._type === 'thermal';
  const created = record.createdAt ? new Date(record.createdAt).toUTCString() : 'Unavailable';

  lines.push({ text: 'AI DISASTER INTELLIGENCE - ANALYSIS REPORT', size: 15, bold: true });
  lines.push({ text: isThermal ? 'Module: Thermal People & Temperature Detection' : 'Module: Building Disaster Damage Assessment', size: 11 });
  lines.push({ text: '================================================================================', size: 9 });

  addField('Analysis ID', record.analysisId || record._id);
  addField('Status', record.status || 'COMPLETED');
  addField('Date & Time', created);

  if (isThermal) {
    const pSummary = record.peopleSummary || {};
    const clear = pSummary.clear ?? pSummary.confirmed ?? 0;
    const unclear = pSummary.unclear ?? pSummary.possible ?? 0;
    const estMin = pSummary.estimated_min ?? clear;
    const estMax = pSummary.estimated_max ?? clear + unclear;
    addHeading('Thermal Detection Summary');
    addField(
      'People Estimate',
      `Clearly visible: ${clear} | Unclear / partly visible: ${unclear} | Estimated total: ${estMin} to ${estMax}`
    );
    addField('Uncertainty', pSummary.uncertainty || 'MEDIUM');
    addField('Priority Level', record.riskLevel || 'UNKNOWN');
    addField(
      'Detector Source',
      `${pSummary.detector || 'llm-median-fallback'} (${record.detectorMode === 'trained_detector' ? 'Trained object detector' : 'Estimated by AI vision model, may vary'})`
    );
    if (record.consistency && Array.isArray(record.consistency.runs) && record.consistency.runs.length > 1) {
      addField(
        'Multi-Run Total Range',
        `Min ${record.consistency.min} to Max ${record.consistency.max} across ${record.consistency.runs.length} parallel runs`
      );
    }
    if (record.humanReview?.reviewed) {
      const revClear = record.humanReview.clear ?? record.humanReview.confirmed ?? 0;
      const revUnclear = record.humanReview.unclear ?? record.humanReview.possible ?? 0;
      addField(
        'Human Review (Edited)',
        `Clearly visible: ${revClear} | Unclear / partly visible: ${revUnclear} | Estimated total: ${record.humanReview.estimated_min ?? revClear} to ${record.humanReview.estimated_max ?? revClear + revUnclear}`
      );
    }
    addField(
      'Confidence Score',
      record.detectorMode === 'trained_detector' && record.confidenceScore !== null && record.confidenceScore !== undefined
        ? `${Math.round(record.confidenceScore * 100)}% (mean detector score)`
        : 'Withheld (box scores shown when trained detector is active)'
    );
    if (record.radiometric && record.temperatureSummary?.available) {
      addField(
        'Temperature Range',
        `${record.temperatureSummary.min} C to ${record.temperatureSummary.max} C (${record.temperatureSummary.readingsCount} reading(s))`
      );
    } else {
      addField('Temperature Information', 'Not measurable from this image (non-radiometric colour-mapped upload)');
    }

    addHeading('AI Report Summary');
    addParagraph(record.aiExplanation || 'No summary stored.');

    if (Array.isArray(record.people) && record.people.length > 0) {
      addHeading('Detected Individuals');
      record.people.forEach((person) => {
        const tempStr = record.radiometric && person.temperatureAvailable ? `${person.temperature} C` : 'Not measurable';
        const confStr = person.scoreIsDetectorProbability && typeof person.confidence === 'number'
          ? `${Math.round(person.confidence * 100)}%`
          : 'AI estimate';
        addField(
          `Person ${person.id}`,
          `Visibility=${person.visibility || person.tier || person.status}, Temp=${tempStr}, Score=${confStr}`
        );
        if (person.reason || person.explanation) {
          addParagraph(`  Reason: ${person.reason || person.explanation}`);
        }
      });
    }
  } else {
    addHeading('Building Damage Summary');
    addField('Damage Classification', record.damageClassification || 'N/A');
    addField('Severity Level', record.severityLevel || 'N/A');
    addField('Total Buildings', record.totalBuildings ?? 0);
    addField('Damaged Buildings', record.damagedBuildings ?? 0);
    addField('Estimated Visual Damage Rate', `${Math.round(record.overallDamageRate || 0)}%`);
    addField(
      'Confidence Score',
      record.confidenceScore !== null && record.confidenceScore !== undefined
        ? `${Math.round(record.confidenceScore * 100)}%`
        : 'Unavailable'
    );
    addField(
      'Severity Breakdown',
      `No Damage=${record.noDamage ?? 0}, Low=${record.lowDamage ?? 0}, Medium=${record.mediumDamage ?? 0}, High=${record.highDamage ?? 0}, Uncertain=${record.uncertain ?? 0}`
    );

    addHeading('AI Assessment Summary');
    addParagraph(record.summary || 'No summary stored.');

    if (Array.isArray(record.buildings) && record.buildings.length > 0) {
      addHeading('Individual Building Assessments');
      record.buildings.forEach((bldg) => {
        const confStr = `${Math.round((bldg.confidence || 0) * 100)}%`;
        addField(
          `Building ${bldg.buildingId}`,
          `Level=${bldg.damageLevel}, Est.Damage=${Math.round(bldg.damageRate || 0)}%, Confidence=${confStr}`
        );
        if (bldg.reason) {
          addParagraph(`  Assessment: ${bldg.reason}`);
        }
      });
    }
  }

  if (Array.isArray(record.recommendations) && record.recommendations.length > 0) {
    addHeading('Recommendations');
    record.recommendations.forEach((rec, idx) => {
      addParagraph(`${idx + 1}. ${rec}`);
    });
  }

  addHeading('Analysis Metadata');
  addField('Image Reference', record.imagePath || record.afterImagePath || 'Unavailable');
  if (record.beforeImagePath) {
    addField('Before Image Reference', record.beforeImagePath);
  }
  if (record.metadata?.provider) {
    addField('AI Provider / Model', `${record.metadata.provider} (${record.metadata.model || 'default'})`);
  }
  if (record.metadata?.processingTimeMs) {
    addField('Processing Time', `${record.metadata.processingTimeMs} ms`);
  }

  return lines;
}

/**
 * Generate a valid multi-page PDF 1.4 Buffer for a serialized analysis record.
 */
function generateAnalysisPdfBuffer(record) {
  const lines = buildReportLines(record);
  const pageHeight = 792;
  const topY = 748;
  const bottomY = 54;
  const pagesLines = [];
  let currentPage = [];
  let y = topY;

  for (const line of lines) {
    const lineHeight = line.size >= 14 ? 22 : 14;
    if (y - lineHeight < bottomY && currentPage.length > 0) {
      pagesLines.push(currentPage);
      currentPage = [];
      y = topY;
    }
    currentPage.push({ ...line, y });
    y -= lineHeight;
  }
  if (currentPage.length > 0 || pagesLines.length === 0) {
    pagesLines.push(currentPage);
  }

  // Build PDF objects:
  // 1: Catalog, 2: Pages, 3: Regular Font, 4: Bold Font, then pairs of (Page, ContentStream)
  const objects = new Map();
  const pageObjectIds = [];

  objects.set(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  objects.set(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');

  let nextId = 5;
  pagesLines.forEach((pageContent, idx) => {
    const pageObjId = nextId++;
    const contentObjId = nextId++;
    pageObjectIds.push(pageObjId);

    const commands = ['BT'];
    pageContent.forEach((item) => {
      const fontRef = item.bold ? '/F2' : '/F1';
      commands.push(`${fontRef} ${item.size} Tf`);
      commands.push(`1 0 0 1 48 ${item.y} Tm`);
      commands.push(`(${sanitizePdfText(item.text)}) Tj`);
    });
    commands.push(`/F1 8 Tf`);
    commands.push(`1 0 0 1 48 28 Tm`);
    commands.push(`(AI Disaster Intelligence Report - Page ${idx + 1} of ${pagesLines.length}) Tj`);
    commands.push('ET');

    const streamStr = commands.join('\n');
    const streamLength = Buffer.byteLength(streamStr, 'latin1');

    objects.set(
      contentObjId,
      `<< /Length ${streamLength} >>\nstream\n${streamStr}\nendstream`
    );
    objects.set(
      pageObjId,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjId} 0 R >>`
    );
  });

  objects.set(
    2,
    `<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjectIds.length} >>`
  );
  objects.set(1, '<< /Type /Catalog /Pages 2 0 R >>');

  const maxObjId = nextId - 1;
  const chunks = ['%PDF-1.4\n'];
  const offsets = [0];
  let byteOffset = Buffer.byteLength(chunks[0], 'latin1');

  for (let id = 1; id <= maxObjId; id += 1) {
    offsets[id] = byteOffset;
    const objStr = `${id} 0 obj\n${objects.get(id)}\nendobj\n`;
    chunks.push(objStr);
    byteOffset += Buffer.byteLength(objStr, 'latin1');
  }

  const xrefStart = byteOffset;
  const xrefLines = [`xref\n0 ${maxObjId + 1}\n0000000000 65535 f \n`];
  for (let id = 1; id <= maxObjId; id += 1) {
    xrefLines.push(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${maxObjId + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(xrefLines.join(''), trailer);

  return Buffer.from(chunks.join(''), 'latin1');
}

module.exports = {
  generateAnalysisPdfBuffer
};
