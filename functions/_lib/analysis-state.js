// Pure helpers for the friend-room "both captains respond before the review" gate.
// Each side may submit free-form notes or explicitly skip; the raw text is internal-only.
export const ANALYSIS_SIDES = Object.freeze(["radiant", "dire"]);

export function emptyAnalysisBySide() {
  return {
    radiant: { done: false, text: null },
    dire: { done: false, text: null },
  };
}

/** Keep only the expected shape; legacy rooms without this field behave as "nobody answered yet". */
export function normalizeAnalysisBySide(raw) {
  const result = {};
  for (const side of ANALYSIS_SIDES) {
    const item = raw && typeof raw === "object" ? raw[side] : null;
    const done = item?.done === true;
    result[side] = {
      done,
      text: done && typeof item.text === "string" && item.text.trim() ? item.text : null,
    };
  }
  return result;
}

/** "waiting" | "submitted" | "skipped" — safe to expose to both clients (never contains the raw text). */
export function analysisSideStatus(analysisBySide, side) {
  const item = analysisBySide?.[side];
  if (!item || item.done !== true) return "waiting";
  return typeof item.text === "string" && item.text.trim() ? "submitted" : "skipped";
}

export function analysisStatusMap(analysisBySide) {
  return {
    radiant: analysisSideStatus(analysisBySide, "radiant"),
    dire: analysisSideStatus(analysisBySide, "dire"),
  };
}

export function isAnalysisComplete(analysisBySide) {
  return ANALYSIS_SIDES.every((side) => analysisSideStatus(analysisBySide, side) !== "waiting");
}
