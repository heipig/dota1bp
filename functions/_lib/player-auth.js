// Player-seat authentication helpers. Only SHA-256 hashes of seat tokens are stored in KV.
import { SIDES } from "./bp-engine.js";
import { hashPlayerToken, timingSafeEqual } from "./security.js";

export async function sideForPlayerToken(state, token) {
  if (!token) return null;
  const candidate = await hashPlayerToken(token);
  for (const side of SIDES) {
    const stored = state.seats?.[side]?.tokenHash;
    if (stored && timingSafeEqual(String(stored), candidate)) return side;
  }
  return null;
}

export async function makeSeat(token, now) {
  return { tokenHash: await hashPlayerToken(token), joinedAt: now };
}

export function createSeats() {
  return {
    radiant: { tokenHash: null, joinedAt: null },
    dire: { tokenHash: null, joinedAt: null },
  };
}

export function otherSide(side) {
  return side === "radiant" ? "dire" : "radiant";
}
