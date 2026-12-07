# People Count Output & Visibility Definitions

All thermal human-detection responses report two separate counts and a total range:

- **`Clearly visible: N`**
- **`Unclear / partly visible: M`**
- **`Estimated total: N to N+M`**

No view displays a single unannotated count without also reporting the unclear count.

---

## Definitions

- **Clearly visible**: A whole or mostly whole person, large enough to see the body shape, with detector score `>= CLEAR_THRESHOLD` (chosen on a validation set, not guessed), and not heavily overlapped with another detection.
- **Unclear / partly visible**: Detector score between `UNCLEAR_THRESHOLD` and `CLEAR_THRESHOLD`, or small relative to the image frame (`< 0.8%` image area or `< 8%` height), cut off, blurred, or overlapping with a neighbouring person (`IoU >= 0.25`). **A human must verify these detections before dispatching rescue.**
- **Below `UNCLEAR_THRESHOLD`**: Detections scoring strictly below `UNCLEAR_THRESHOLD` are discarded and not counted.

---

## How Numbers Are Produced

### 1. Trained / Baseline Detector Path (`DETECTOR_SERVICE_URL` set)
Implemented in `vision-service/detector.py`:
1. Filter out detections with `score < UNCLEAR_THRESHOLD`.
2. For each kept bounding box, inspect:
   - calibrated detector probability `score` against `CLEAR_THRESHOLD`,
   - relative bounding-box size (`area_ratio` and `height_ratio`),
   - maximum pairwise IoU overlap (`max_neighbour_iou`) with neighbouring boxes.
3. Any kept box that falls below `CLEAR_THRESHOLD`, is too small relative to image size, or overlaps a neighbour (`IoU >= 0.25`) is assigned `tier = "unclear"`; all others are assigned `tier = "clear"`.
4. `clear` and `unclear` are exact counts of boxes in each tier (`clear + unclear == boxes.length`, `estimated_min = clear`, `estimated_max = clear + unclear`). Nothing is counted or overridden by the LLM; the LLM only writes the textual narrative grounded in those integers.

### 2. LLM Self-Consistency Fallback Path (`DETECTOR_SERVICE_URL` unset or unreachable)
Implemented in `server/services/geminiThermalService.js` and `server/services/thermalDetectorService.js`:
- Schema strictly requires integer `clearCount`, integer `unclearCount`, and a per-person `people[]` array with `"visibility": "clear" | "unclear"` and a short `reason`.
- Strict validation **rejects** any response whose `clearCount` / `unclearCount` do not exactly match the counts of `"clear"` and `"unclear"` entries in `people[]`.
- Prompt instructs: *"Count a person as clear only if their full body shape is distinguishable. Count every other possible person as unclear. Do not skip small or overlapping people."*
- Runs `3` parallel calls (`CONSISTENCY_RUNS=3` default), computes the median of `clearCount` and the median of `unclearCount` separately, reports `min` and `max` of the total across runs, withholds invented confidence percentages, and labels the output **"Estimated by AI vision model, may vary"**.

### 3. Detector vs. LLM Disagreement Handling
When both paths are evaluated on an image (`reconcileDetectorAndLlmResults`), the system **always returns the detector result** and logs the exact count difference (`diff.clear`, `diff.unclear`, `diff.total`) via `logger.warn(...)` and `pathComparison`.

---

## Triage Priority Rule

`computeThermalPriority` (`server/utils/priorityRules.js`) always uses:
- Lower bound = `clear`
- Upper bound = `clear + unclear`

Priority never classifies as `LOW` when the upper bound (`clear + unclear`) is large (`>= 2` triggers at least `MEDIUM`, `>= 5` triggers `HIGH`, `>= 12` triggers `CRITICAL`) or when uncertainty is `HIGH`.
