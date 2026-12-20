// Generate one-time redemption cards and a KV bulk-import file.
// Usage:
//   node scripts/generate-codes.mjs --count 20 --credits 10 --batch launch-2026
//   node scripts/generate-codes.mjs --count 5 --credits 3 --days 30
// Then import the generated JSON into production KV with wrangler (see printed command).
// Plaintext codes are written to scripts/out/*.txt (gitignored) — deliver them securely.
import { randomInt } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  REDEEM_ALPHABET,
  REDEEM_CORE_LEN,
  formatRedeemCode,
  hashRedeemCore,
} from "../functions/_lib/redeem-code.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

const { values } = parseArgs({
  options: {
    count: { type: "string", default: "10" },
    credits: { type: "string", default: "10" },
    days: { type: "string" },
    batch: { type: "string" },
    out: { type: "string", default: path.join("scripts", "out") },
    help: { type: "boolean", short: "h", default: false },
  },
});
if (values.help) {
  console.log("node scripts/generate-codes.mjs --count 10 --credits 10 [--days 30] [--batch name] [--out dir]");
  process.exit(0);
}

const count = Number.parseInt(values.count, 10);
const credits = Number.parseInt(values.credits, 10);
const days = values.days === undefined ? null : Number.parseInt(values.days, 10);
if (!Number.isInteger(count) || count < 1 || count > 10_000) throw new Error("--count 必须是 1..10000 的整数");
if (!Number.isInteger(credits) || credits < 1 || credits > 1_000_000) throw new Error("--credits 必须是正整数");
if (days !== null && (!Number.isFinite(days) || days < 1)) throw new Error("--days 必须是正整数");

const now = Date.now();
const stamp = new Date(now).toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
const batch = (values.batch || `batch-${stamp}`).replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 60);
const outDir = path.isAbsolute(values.out) ? values.out : path.join(root, values.out);
await mkdir(outDir, { recursive: true });

const seen = new Set();
const cards = [];
for (let i = 0; i < count; i += 1) {
  let core;
  do {
    core = Array.from({ length: REDEEM_CORE_LEN }, () => REDEEM_ALPHABET[randomInt(REDEEM_ALPHABET.length)]).join("");
  } while (seen.has(core));
  seen.add(core);
  const code = formatRedeemCode(core);
  const hash = await hashRedeemCore(core);
  const record = {
    credits,
    batch,
    createdAt: now,
    expiresAt: days === null ? null : now + days * 86_400_000,
    usedBy: null,
    usedAt: null,
  };
  cards.push({ code, hash, kvKey: `redeem:${hash}`, kvValue: JSON.stringify(record) });
}

const bulk = cards.map((card) => ({ key: card.kvKey, value: card.kvValue }));
const bulkFile = path.join(outDir, `cards-${batch}.json`);
const codesFile = path.join(outDir, `cards-${batch}.txt`);
await writeFile(bulkFile, JSON.stringify(bulk, null, 2), "utf8");
await writeFile(
  codesFile,
  [
    `遗产征召 · 卡密批次 ${batch}`,
    `生成时间：${new Date(now).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false })}`,
    `面额：每张 ${credits} 次 AI 对局额度${days === null ? "（不过期）" : `（${days} 天内有效）`}`,
    `数量：${count} 张。一次性使用，仅存哈希；本文件是唯一明文，请安全发送并妥善销毁。`,
    "",
    ...cards.map((card) => card.code),
    "",
  ].join("\n"),
  "utf8",
);

console.log(`Generated ${count} cards (${credits} credits each, batch ${batch}).`);
console.log(`KV bulk file: ${path.relative(root, bulkFile)}`);
console.log(`Plaintext codes: ${path.relative(root, codesFile)}`);
console.log("\nImport into the production KV namespace with:");
console.log(`  npx wrangler kv bulk put "${path.relative(root, bulkFile)}" --namespace-id=<YOUR_PRODUCTION_KV_NAMESPACE_ID> --remote`);
console.log("For local dev only, omit --remote. Never commit scripts/out/ or the .txt file.");
