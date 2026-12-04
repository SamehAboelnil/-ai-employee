import { sql } from "drizzle-orm";
import { costMeters, createDb } from "@ai-employee/foundation-db";
import {
  InMemoryCostMeter,
  PostgresCostMeter,
  type CostMeter,
  type OfficeCostSnapshot,
} from "@ai-employee/foundation-trust";
import type { PersistenceMode } from "./store-types.js";

/**
 * Memory mode keeps InMemoryCostMeter.
 * Postgres mode write-through UPSERTs into `cost_meters` (soft warn only).
 */
export async function createCostMeter(
  mode: PersistenceMode,
): Promise<CostMeter> {
  if (mode !== "postgres") {
    return new InMemoryCostMeter();
  }

  const db = createDb();
  const meter = new PostgresCostMeter({
    softWarnLlmTokens: Number(
      process.env.COST_METER_SOFT_WARN_LLM_TOKENS ?? 200_000,
    ),
    onSoftWarn: (snap) => {
      console.warn(
        `[cost-meter] soft warn office=${snap.officeId} day=${snap.day} llmTokens=${snap.llmTokens} (no hard cap)`,
      );
    },
    upsert: async (snap: OfficeCostSnapshot) => {
      await db
        .insert(costMeters)
        .values({
          officeId: snap.officeId,
          day: snap.day,
          llmTokens: snap.llmTokens,
          embedTokens: snap.embedTokens,
          messages: snap.messages,
          smsSegments: snap.smsSegments,
        })
        .onConflictDoUpdate({
          target: [costMeters.officeId, costMeters.day],
          set: {
            llmTokens: sql`EXCLUDED.llm_tokens`,
            embedTokens: sql`EXCLUDED.embed_tokens`,
            messages: sql`EXCLUDED.messages`,
            smsSegments: sql`EXCLUDED.sms_segments`,
          },
        });
    },
  });

  try {
    const rows = await db.select().from(costMeters);
    await meter.hydrateFrom(
      rows.map((r) => ({
        officeId: r.officeId,
        day:
          typeof r.day === "string"
            ? r.day
            : (r.day as Date).toISOString().slice(0, 10),
        llmTokens: r.llmTokens,
        embedTokens: r.embedTokens,
        messages: r.messages,
        smsSegments: r.smsSegments,
      })),
    );
  } catch {
    // Soft fail hydrate — empty meters are fine on first boot.
  }

  return meter;
}
