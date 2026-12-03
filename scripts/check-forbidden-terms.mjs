#!/usr/bin/env node
/**
 * Ban Property/PMS/arrears/tenancy/maintenance vertical concepts
 * under foundation packages and foundation-scoped app paths.
 * Vertical packs belong in packs/<vertical>/ later — never here.
 *
 * Pure Node (no ripgrep) so CI runners work without extra apt packages.
 */
import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const SKIP_DIR = new Set([
  "node_modules",
  "dist",
  ".next",
  ".turbo",
  "coverage",
]);

const paths = [
  ...readdirSync(path.join(root, "packages"))
    .filter((name) => name.startsWith("foundation-"))
    .map((name) => path.join(root, "packages", name)),
  path.join(root, "apps/api"),
  path.join(root, "apps/worker"),
  path.join(root, "apps/portal"),
].filter((p) => existsSync(p));

const FORBIDDEN =
  /\b(property|pms|arrears|tenancy|tenant.?ledger|maintenance.?request|rent.?roll)\b/i;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIR.has(name)) continue;
    const full = path.join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|js|mjs|cjs|json|sql|md|yml|yaml)$/i.test(name)) {
      out.push(full);
    }
  }
  return out;
}

let found = false;
for (const searchPath of paths) {
  const files = walk(searchPath);
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? "";
      if (!FORBIDDEN.test(line)) continue;
      const lower = line.toLowerCase();
      // Allow Tenant/tenants as foundation billing/org isolation unit.
      if (/\btenants?\b/.test(lower) && !/\btenancy\b/.test(lower)) {
        if (
          !/\b(property|pms|arrears|tenancy|rent.?roll|maintenance.?request)\b/.test(
            lower,
          )
        ) {
          continue;
        }
      }
      found = true;
      console.error(`${file}:${i + 1}:${line}`);
    }
  }
}

if (found) {
  console.error(
    "\nFAIL: vertical domain terms are banned under foundation paths.",
  );
  process.exit(1);
}

console.log("OK: no forbidden vertical domain terms under foundation paths.");
