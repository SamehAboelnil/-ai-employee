import { eq, type Column } from "drizzle-orm";

/** Helper: every durable query must filter by office_id. */
export function officeScoped(officeIdColumn: Column, officeId: string) {
  return eq(officeIdColumn, officeId);
}
