import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema.js";

export type Db = ReturnType<typeof createDb>;

export function createDb(connectionString?: string) {
  const url =
    connectionString ??
    process.env.DATABASE_URL ??
    "postgres://ai:ai@localhost:5432/ai_employee";
  const client = postgres(url, { max: 10 });
  return drizzle(client, { schema });
}

export { schema };
