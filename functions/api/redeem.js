// /api/redeem — anonymous device session + one-time card redemption.
// Free mode is the default; redeem still works so the paid-mode switch can be enabled later.
import { guarded, ok, readJson, requireMethod, ApiError, stringField } from "../_lib/http.js";
import {
  deviceTokenFromRequest,
  verifyDeviceToken,
  signDeviceToken,
  newDeviceUid,
  getDeviceUid,
  clientIp,
} from "../_lib/security.js";
import { addQuotaCredits, billingMode, ensureQuota, publicQuota } from "../_lib/billing.js";
import { bumpRateLimit, intEnv, KEY, getJson, putJson } from "../_lib/store.js";
import { hashRedeemCore, normalizeRedeemCode, formatRedeemCode } from "../_lib/redeem-code.js";

export const onRequest = guarded(async ({ request, env }) => {
  requireMethod(request, "POST");
  const body = await readJson(request);
  const action = body.action;

  if (action === "session") {
    const supplied = deviceTokenFromRequest(request);
    const payload = supplied ? await verifyDeviceToken(env, supplied) : null;
    let uid = payload?.uid || null;
    let deviceToken = supplied;
    if (!uid) {
      uid = newDeviceUid();
      deviceToken = await signDeviceToken(env, uid);
    }
    const quota = await ensureQuota(env, uid);
    return ok({ deviceToken, quota: publicQuota(env, quota), billingMode: billingMode(env) });
  }

  if (action === "redeem") {
    const uid = await getDeviceUid(env, request);
    if (!uid) throw new ApiError(401, "DEVICE_SESSION_REQUIRED", "设备会话已失效，请刷新页面后重试");
    const codeInput = stringField(body, "code", { max: 64 });

    const ip = clientIp(request);
    const limit = intEnv(env, "REDEEM_RATE_LIMIT", 8, { min: 1, max: 100 });
    const rate = await bumpRateLimit(env, `redeem:${ip}`, { limit, windowSeconds: 60 });
    if (!rate.allowed) throw new ApiError(429, "RATE_LIMITED", "尝试过于频繁，请一分钟后再试");

    const core = normalizeRedeemCode(codeInput);
    if (!core) throw new ApiError(400, "INVALID_CODE", "卡密格式不正确，应为 DP-XXXX-XXXX-XXXX");
    const hash = await hashRedeemCore(core);
    const key = KEY.redeem(hash);
    const card = await getJson(env, key);
    if (!card) throw new ApiError(404, "INVALID_CODE", "卡密无效或已失效");

    const now = Date.now();
    if (Number.isFinite(card.expiresAt) && card.expiresAt > 0 && card.expiresAt < now) {
      throw new ApiError(410, "CODE_EXPIRED", "这张卡密已经过期");
    }
    if (card.usedBy || card.revoked) throw new ApiError(409, "CODE_USED", "这张卡密已经被使用过了");
    if (!Number.isFinite(card.credits) || card.credits <= 0) throw new ApiError(400, "INVALID_CODE", "卡密无效或已失效");

    // Best-effort one-time use: mark used first, then credit the device. KV is not transactional;
    // roll back the mark if crediting fails so the player can retry.
    await putJson(env, key, { ...card, usedBy: uid, usedAt: now });
    let quota;
    try {
      quota = await addQuotaCredits(env, uid, card.credits, { now, source: `redeem:${hash.slice(0, 8)}` });
    } catch (error) {
      try {
        await putJson(env, key, card);
      } catch {
        console.error("[redeem] failed to roll back card after credit failure");
      }
      throw error;
    }
    return ok({
      quota: publicQuota(env, quota),
      added: card.credits,
      code: formatRedeemCode(core),
      billingMode: billingMode(env),
    });
  }

  throw new ApiError(400, "UNKNOWN_ACTION", "未知操作");
});
