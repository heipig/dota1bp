// Coordinates the end-of-draft LLM review with a KV-backed lease so two polling clients do not
// keep invoking the model. KV is eventually consistent; the lease is best-effort, not a mutex.
import { generateFeedbackReview, generateReview } from "./ai-coach.js";
import { GameError } from "./bp-engine.js";
import { intEnv } from "./store.js";
import { isFeedbackComplete } from "./review-feedback.js";

export function reviewLeaseMs(env) {
  return intEnv(env, "REVIEW_LEASE_MS", 90_000, { min: 30_000, max: 300_000 });
}

export function isReviewInFlight(state, now = Date.now(), env = {}) {
  return (
    state.reviewStatus === "pending" &&
    Number.isFinite(state.reviewStartedAt) &&
    now - state.reviewStartedAt < reviewLeaseMs(env)
  );
}

function friendlyReviewError(error) {
  const code = error?.code || "";
  if (code === "LLM_NOT_CONFIGURED") return "AI 复盘服务尚未配置，请联系站长";
  if (code === "LLM_TIMEOUT") return "AI 教练思考超时了，请稍后重试";
  if (code === "LLM_BAD_JSON" || code === "LLM_BAD_SHAPE") return "AI 复盘格式没有通过校验，请重试";
  if (code === "LLM_HTTP" && (error?.status === 401 || error?.status === 403)) return "AI 服务认证失败，请检查服务端配置";
  if (code === "LLM_HTTP" && error?.status === 429) return "AI 服务当前繁忙，请稍后重试";
  return "AI 复盘暂时生成失败，请稍后重试";
}

/**
 * Persist pending → call the model → persist ready/error.
 * Returns the newest state. Never throws for model failures; the failure is stored for the UI.
 */
export async function runReview({ env, state, now = Date.now(), save }) {
  if (!state || state.status !== "finished") {
    throw new GameError("NOT_FINISHED", "BP 尚未结束，暂时不能复盘", 409);
  }
  const feedback = state.feedback && isFeedbackComplete(state, state.feedback) ? state.feedback : null;
  if (state.feedback && !feedback) {
    throw new GameError("FEEDBACK_INCOMPLETE", "需要等待双方都提交或跳过反馈后，才能重新分析", 409);
  }
  // A ready review is cached for normal requests; a completed feedback round is the one exception
  // (the old review is still public while a friend-room feedback round is being collected).
  if (state.reviewStatus === "ready" && state.review && !feedback) return state;
  if (isReviewInFlight(state, now, env)) return state;

  const pending = {
    ...state,
    reviewStatus: "pending",
    reviewError: null,
    reviewStartedAt: now,
    updatedAt: now,
    version: state.version + 1,
  };
  await save(pending);

  try {
    const review = feedback
      ? await generateFeedbackReview(env, state, feedback)
      : await generateReview(env, state);
    const finishedAt = Date.now();
    const ready = {
      ...pending,
      reviewStatus: "ready",
      review,
      reviewError: null,
      reviewStartedAt: null,
      feedback: null,
      feedbackRound: feedback ? feedback.round : (state.feedbackRound || 0),
      updatedAt: finishedAt,
      version: pending.version + 1,
    };
    await save(ready);
    return ready;
  } catch (error) {
    console.warn(`[review] generation failed: ${error?.code || "ERR"} ${String(error?.message || error).slice(0, 240)}`);
    const failedAt = Date.now();
    const failed = {
      ...pending,
      reviewStatus: "error",
      reviewError: friendlyReviewError(error),
      reviewStartedAt: null,
      updatedAt: failedAt,
      version: pending.version + 1,
    };
    await save(failed);
    return failed;
  }
}
