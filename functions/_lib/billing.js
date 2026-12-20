// Free mode by default. Flip BILLING_MODE=paid to enforce the prepared credit hooks:
//   • AI game start: charge PRICE_AI_GAME (default 1) credits (includes all AI moves + review).
//   • Friend room BP stays free; its AI review charges the room owner PRICE_ROOM_REVIEW (default 1).
// This is intentionally a small credit ledger, not a payment system. Redeem codes are issued
// out-of-band by scripts/generate-codes.mjs and stored as SHA-256 hashes in KV.
import { ApiError } from "./http.js";
import { KEY, getJson, putJson, intEnv } from "./store.js";

export function billingMode(env) {
  return String(env?.BILLING_MODE || "free").toLowerCase() === "paid" ? "paid" : "free";
}

export function pricing(env) {
  return {
    aiGame: intEnv(env, "PRICE_AI_GAME", 1, { min: 0, max: 10_000 }),
    roomReview: intEnv(env, "PRICE_ROOM_REVIEW", 1, { min: 0, max: 10_000 }),
    signupCredits: intEnv(env, "FREE_SIGNUP_CREDITS", 2, { min: 0, max: 10_000 }),
  };
}

export function publicQuota(env, quota) {
  const mode = billingMode(env);
  return {
    mode,
    credits: quota?.credits ?? 0,
    totalSpent: quota?.totalSpent ?? 0,
    totalRedeemed: quota?.totalRedeemed ?? 0,
    pricing: pricing(env),
  };
}

export function emptyQuota(now, credits = 0) {
  return { credits, totalSpent: 0, totalRedeemed: 0, createdAt: now, updatedAt: now };
}

export async function ensureQuota(env, uid, { now = Date.now() } = {}) {
  const key = KEY.quota(uid);
  let quota = await getJson(env, key);
  if (!quota || typeof quota !== "object" || !Number.isFinite(quota.credits)) {
    quota = emptyQuota(now, billingMode(env) === "paid" ? pricing(env).signupCredits : 0);
    await putJson(env, key, quota);
  }
  return quota;
}

/** Deducts credits only in paid mode. Free mode never blocks and never touches the ledger. */
export async function chargeQuota(env, uid, amount, reason, { now = Date.now() } = {}) {
  if (billingMode(env) !== "paid" || amount <= 0) return { charged: 0, quota: null };
  if (!uid) throw new ApiError(401, "DEVICE_SESSION_REQUIRED", "请刷新页面后重试");
  const quota = await ensureQuota(env, uid, { now });
  if (quota.credits < amount) {
    throw new ApiError(402, "PAYMENT_REQUIRED", "免费额度已用完，请兑换卡密后继续", {
      billing: { mode: "paid", required: amount, credits: quota.credits, pricing: pricing(env) },
    });
  }
  const next = {
    ...quota,
    credits: quota.credits - amount,
    totalSpent: (quota.totalSpent || 0) + amount,
    updatedAt: now,
    lastReason: reason,
  };
  await putJson(env, KEY.quota(uid), next);
  return { charged: amount, quota: next };
}

export async function addQuotaCredits(env, uid, amount, { now = Date.now(), source = "redeem" } = {}) {
  if (!Number.isFinite(amount) || amount <= 0) throw new ApiError(500, "BAD_CREDITS", "卡密面额无效");
  const quota = await ensureQuota(env, uid, { now });
  const next = {
    ...quota,
    credits: quota.credits + amount,
    totalRedeemed: (quota.totalRedeemed || 0) + amount,
    updatedAt: now,
    lastReason: source,
  };
  await putJson(env, KEY.quota(uid), next);
  return next;
}
