// One-off / repeatable asset sync: downloads the 6.83d hero portraits used by the UI.
// Usage: node scripts/sync-avatars.mjs [--force]
// Source: https://83dota.com/database/heroes/ (fan archive; replace assets before commercial use).
import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HEROES } from "../public/heroes.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const outDir = path.join(root, "public", "assets", "heroes");
const force = process.argv.includes("--force");
const CONCURRENCY = 6;

const exists = async (file) => access(file).then(() => true).catch(() => false);
await mkdir(outDir, { recursive: true });

const queue = [...HEROES];
let ok = 0;
let skipped = 0;
const failures = [];

async function worker() {
  while (queue.length) {
    const hero = queue.shift();
    const target = path.join(outDir, `${hero.id}.jpg`);
    if (!force && (await exists(target))) {
      skipped += 1;
      continue;
    }
    const url = `https://83dota.com/assets/heroes/${hero.portraitId}/1.jpg`;
    try {
      let lastError;
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          const res = await fetch(url, { signal: AbortSignal.timeout(25000) });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const bytes = Buffer.from(await res.arrayBuffer());
          if (bytes.length < 1000 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
            throw new Error(`not a JPEG (${bytes.length} bytes)`);
          }
          await writeFile(target, bytes);
          ok += 1;
          lastError = null;
          break;
        } catch (error) {
          lastError = error;
          await new Promise((resolve) => setTimeout(resolve, 350 * attempt));
        }
      }
      if (lastError) throw lastError;
    } catch (error) {
      failures.push({ id: hero.id, url, error: String(error?.message || error) });
    }
  }
}

await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

// Make sure every hero has a readable local asset before finishing.
const missing = [];
for (const hero of HEROES) {
  const target = path.join(outDir, `${hero.id}.jpg`);
  if (!(await exists(target))) missing.push(hero.id);
}
const totalBytes = (
  await Promise.all(
    HEROES.map(async (hero) => {
      try {
        return (await readFile(path.join(outDir, `${hero.id}.jpg`))).length;
      } catch {
        return 0;
      }
    }),
  )
).reduce((a, b) => a + b, 0);

console.log(JSON.stringify({ downloaded: ok, skipped, totalHeroes: HEROES.length, totalBytes, missing, failures }, null, 2));
if (failures.length || missing.length) process.exitCode = 1;
