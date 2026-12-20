// Redeem-code format + hashing shared by the API and scripts/generate-codes.mjs.
// Cards look like DP-XXXX-XXXX-XXXX. Only the SHA-256 hash of the 12-char core is stored in KV.
export const REDEEM_PREFIX = "DP";
export const REDEEM_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const REDEEM_GROUPS = 3;
export const REDEEM_GROUP_LEN = 4;
export const REDEEM_CORE_LEN = REDEEM_GROUPS * REDEEM_GROUP_LEN;

export function normalizeRedeemCode(input) {
  const compact = String(input ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const core = compact.length === REDEEM_CORE_LEN + 2 && compact.startsWith(REDEEM_PREFIX)
    ? compact.slice(2)
    : compact;
  return new RegExp(`^[A-Z0-9]{${REDEEM_CORE_LEN}}$`).test(core) ? core : null;
}

export function formatRedeemCode(core) {
  const normalized = normalizeRedeemCode(core);
  if (!normalized) throw new Error("Invalid redeem code core");
  const groups = [];
  for (let i = 0; i < normalized.length; i += REDEEM_GROUP_LEN) groups.push(normalized.slice(i, i + REDEEM_GROUP_LEN));
  return `${REDEEM_PREFIX}-${groups.join("-")}`;
}

export async function hashRedeemCore(core) {
  const normalized = normalizeRedeemCode(core);
  if (!normalized) throw new Error("Invalid redeem code core");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`dota-bp:redeem:v1:${normalized}`));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
