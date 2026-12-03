import { config } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");

/** Load repo-root `.env` then local overrides — safe defaults from `.env.example`. */
config({ path: path.join(repoRoot, ".env") });
config({ path: path.join(repoRoot, "apps/api/.env"), override: true });
