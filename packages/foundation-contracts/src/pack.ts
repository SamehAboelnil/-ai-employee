import { z } from "zod";

/**
 * PackRegistration — Foundation seam for vertical packs.
 * Vertical packs live under packs/<vertical>/, never in foundation-*.
 * Domain / SOR types stay in the pack; this registry is opaque.
 */
export const PackToolSpecSchema = z.object({
  name: z.string().min(1),
  description: z.string(),
  inputSchema: z.record(z.unknown()).optional(),
});
export type PackToolSpec = z.infer<typeof PackToolSpecSchema>;

export const PackRegistrationSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  enabled: z.boolean(),
  /** Domain tools — opaque to Foundation; packs own validation. */
  tools: z.array(PackToolSpecSchema).optional(),
  /** SOR connectors — opaque; vertical owns concrete types. */
  systemClients: z.record(z.unknown()).optional(),
});
export type PackRegistration = z.infer<typeof PackRegistrationSchema>;

/** @deprecated Prefer loadPacks(); kept for callers that expect a const empty list. */
export const EMPTY_PACKS: PackRegistration[] = [];

const registry: PackRegistration[] = [];

/**
 * Register a vertical pack. Idempotent by `id` (last write wins).
 * Foundation never imports packs; apps or pack tests call this.
 */
export function registerPack(pack: PackRegistration): PackRegistration {
  const parsed = PackRegistrationSchema.parse(pack);
  const idx = registry.findIndex((p) => p.id === parsed.id);
  if (idx >= 0) {
    registry[idx] = parsed;
  } else {
    registry.push(parsed);
  }
  return parsed;
}

export function loadPacks(): PackRegistration[] {
  return registry.slice();
}

/** Test helper — clear the in-process registry. */
export function resetPackRegistry(): void {
  registry.length = 0;
}
