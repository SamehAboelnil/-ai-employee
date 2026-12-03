#!/usr/bin/env node
/**
 * Ban Property/PMS/arrears/tenancy/maintenance vertical concepts
 * under foundation packages and foundation-scoped app paths.
 * Vertical packs belong in packs/<vertical>/ later — never here.
 */
import { execSync } from "node:child_process";
import { readdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const paths = [
  ...readdirSync(path.join(root, "packages"))
    .filter((name) => name.startsWith("foundation-"))
    .map((name) => path.join(root, "packages", name)),
  path.join(root, "apps/api"),
  path.join(root, "apps/worker"),
  path.join(root, "apps/portal"),
].filter((p) => existsSync(p));

// Case-insensitive forbidden domain terms (vertical domain).
const pattern =
  "\\b(property|pms|arrears|tenancy|tenant.?ledger|maintenance.?request|rent.?roll)\\b";

let found = false;
for (const searchPath of paths) {
  try {
    const out = execSync(
      `rg -n -i -e '${pattern}' --glob '!**/node_modules/**' --glob '!**/dist/**' --glob '!**/.next/**' --glob '!**/BAN.md' '${searchPath}' || true`,
      { encoding: "utf8", cwd: root, shell: "/bin/bash" },
    );
    const lines = out
      .split("\n")
      .filter(Boolean)
      .filter((line) => {
        const lower = line.toLowerCase();
        // Allow Tenant/tenants as foundation billing/org isolation unit.
        if (/\btenants?\b/.test(lower) && !/\btenancy\b/.test(lower)) {
          return /\b(property|pms|arrears|tenancy|rent.?roll|maintenance.?request)\b/.test(
            lower,
          );
        }
        return true;
      });
    if (lines.length) {
      found = true;
      console.error(`Forbidden domain terms under ${searchPath}:`);
      for (const line of lines) console.error(line);
    }
  } catch {
    // ignore
  }
}

if (found) {
  console.error(
    "\nFAIL: vertical domain terms are banned under foundation paths.",
  );
  process.exit(1);
}

console.log("OK: no forbidden vertical domain terms under foundation paths.");
