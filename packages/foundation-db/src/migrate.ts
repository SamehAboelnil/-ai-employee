import { config } from "dotenv";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../..");
config({ path: path.join(repoRoot, ".env") });

async function main() {
  const url =
    process.env.DATABASE_URL ?? "postgres://ai:ai@localhost:5432/ai_employee";
  const sql = postgres(url, { max: 1 });

  await sql`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `;

  const migrationsDir = path.join(__dirname, "migrations");
  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  for (const file of files) {
    const id = file;
    const rows = await sql<{ count: string }[]>`
      SELECT count(*)::text AS count FROM schema_migrations WHERE id = ${id}
    `;
    if (Number(rows[0]?.count ?? 0) > 0) {
      console.log(`skip ${id}`);
      continue;
    }
    const body = readFileSync(path.join(migrationsDir, file), "utf8");
    console.log(`apply ${id}`);
    await sql.begin(async (tx) => {
      await tx.unsafe(body);
      await tx`INSERT INTO schema_migrations (id) VALUES (${id})`;
    });
  }

  await sql.end();
  console.log("migrations complete");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
