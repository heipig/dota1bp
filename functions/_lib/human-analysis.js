// Optional "human insight" text submitted by a player before the AI review.
// It is stored only in the internal KV document (never in the public game state)
// and is passed to the model as clearly-labelled reference data, not as instructions.
import { ApiError } from "./http.js";

export const MAX_HUMAN_ANALYSIS_CHARS = 600;

/**
 * undefined -> caller did not send this field (keep any previously stored analysis)
 * null / blank -> null (clear)
 * string -> cleaned text, or null when blank after trimming
 * Throws ApiError(400, ...) for non-strings or overlong input.
 */
export function normalizeHumanAnalysis(value) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") throw new ApiError(400, "INVALID_ANALYSIS", "个人分析必须是文本");
  const cleaned = value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (Array.from(cleaned).length > MAX_HUMAN_ANALYSIS_CHARS) {
    throw new ApiError(400, "ANALYSIS_TOO_LONG", `个人分析最多 ${MAX_HUMAN_ANALYSIS_CHARS} 字`);
  }
  return cleaned || null;
}

export function hasAnalysisField(body) {
  return Boolean(body) && Object.prototype.hasOwnProperty.call(body, "analysis");
}
