// "不服！我要反馈！" — pure helpers for the post-review feedback loop.
// Raw player feedback is internal-only: the public state only gets a status view
// (who is waiting / submitted / skipped). Free text is capped at 600 characters.
export const MAX_FEEDBACK_TEXT_CHARS = 600;
export const MAX_FEEDBACK_ROUNDS = 3;
export const FEEDBACK_SIDES = Object.freeze(["radiant", "dire"]);
const SIDE_LABELS = Object.freeze({ radiant: "近卫", dire: "天灾" });

/**
 * Parse a feedback text field without throwing.
 * Returns { ok: true, value: string|null } or { ok: false, code, message }.
 * null/undefined/blank are valid "skip" values at this layer; callers decide when a skip is allowed.
 */
export function parseFeedbackText(value) {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, code: "INVALID_FEEDBACK", message: "反馈必须是文本" };
  const cleaned = value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (Array.from(cleaned).length > MAX_FEEDBACK_TEXT_CHARS) {
    return { ok: false, code: "FEEDBACK_TOO_LONG", message: `反馈最多 ${MAX_FEEDBACK_TEXT_CHARS} 字` };
  }
  return { ok: true, value: cleaned || null };
}

export function emptyFeedbackResponses() {
  return {
    radiant: { done: false, text: null },
    dire: { done: false, text: null },
  };
}

export function normalizeFeedbackResponses(raw) {
  const result = {};
  for (const side of FEEDBACK_SIDES) {
    const item = raw && typeof raw === "object" ? raw[side] : null;
    const done = item?.done === true;
    result[side] = {
      done,
      text: done && typeof item.text === "string" && item.text.trim() ? item.text : null,
    };
  }
  return result;
}

/** "waiting" | "submitted" | "skipped" — safe to expose to both clients. */
export function feedbackResponseStatus(responses, side) {
  const item = responses?.[side];
  if (!item || item.done !== true) return "waiting";
  return typeof item.text === "string" && item.text.trim() ? "submitted" : "skipped";
}

export function feedbackRequiredSides(state) {
  if (state?.mode === "friend") return [...FEEDBACK_SIDES];
  return state?.playerSide ? [state.playerSide] : [];
}

export function isFeedbackComplete(state, feedback) {
  const required = feedbackRequiredSides(state);
  if (!feedback || required.length === 0) return false;
  const responses = normalizeFeedbackResponses(feedback.responses);
  return required.every((side) => feedbackResponseStatus(responses, side) !== "waiting");
}

/** Only the non-empty submissions, labelled with the player's side; skipped sides are omitted. */
export function collectFeedbackNotes(state, feedback) {
  const required = feedbackRequiredSides(state);
  const responses = normalizeFeedbackResponses(feedback?.responses);
  const notes = [];
  for (const side of required) {
    const item = responses[side];
    if (item.done && item.text) {
      notes.push({
        side: state.mode === "friend" ? `${SIDE_LABELS[side]}玩家` : `玩家（${SIDE_LABELS[side] || "本人"}）`,
        text: item.text,
      });
    }
  }
  return notes;
}

/** Public, text-free view of the active feedback round. */
export function publicFeedbackView(state) {
  const feedback = state?.feedback;
  if (!feedback || !Number.isFinite(feedback.round)) return null;
  const responses = normalizeFeedbackResponses(feedback.responses);
  return {
    round: feedback.round,
    status: isFeedbackComplete(state, feedback) ? "complete" : "collecting",
    requiredSides: feedbackRequiredSides(state),
    responses: {
      radiant: feedbackResponseStatus(responses, "radiant"),
      dire: feedbackResponseStatus(responses, "dire"),
    },
  };
}
